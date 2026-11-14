#!/usr/bin/env bash
# Atlas Simples → Google Cloud (e2-micro grátis, EUA), tudo a partir do Mac. Dois cliques no Finder ou:
#   bash deploy/google/subir-google.command
# Pode rodar de novo: guarda o que já fez em ~/.config/atlas-google/estado e continua de onde parou.
#
# O que só VOCÊ faz (o script abre a página e espera):
#   - entrar com a conta Google no navegador (gcloud auth login);
#   - criar a conta de faturamento (cartão, termos) no console;
#   - entrar no DuckDNS e criar o subdomínio.
# O resto é automático: projeto, faturamento ligado ao projeto, alerta de orçamento, firewall 80/443,
# VM e2-micro (Ubuntu 24.04, disco padrão 30 GB), deploy key só leitura no GitHub, instalação, .env e teste.
#
# Regras do grátis (docs.cloud.google.com/free/docs/free-cloud-features, lido em 14/11/2026):
# 1 e2-micro por mês em us-west1/us-central1/us-east1, 30 GB de disco padrão, 1 GB/mês de saída.
# O vídeo NÃO passa pela VM (o /play manda o player direto ao TorBox), então a saída é pequena.
set -euo pipefail
trap 'echo; echo "ERRO na linha $LINENO de $(basename "${BASH_SOURCE[0]}"): mande print desta janela. Pode rodar de novo, ele continua."' ERR
cd "$(dirname "$0")"
VM_DIR="$(cd ../vm && pwd)"; KEEPALIVE=0  # Google não recolhe VM parada
REPO_GH="Onidalap1/atlas-simples"
ZONA=us-central1-a
ESTADO_DIR="$HOME/.config/atlas-google"; ESTADO="$ESTADO_DIR/estado"
CHAVE_SSH="$HOME/.ssh/atlas_google"
mkdir -p "$ESTADO_DIR"; chmod 700 "$ESTADO_DIR"; touch "$ESTADO"; chmod 600 "$ESTADO"

passo() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
pausa() { printf '%s\n[Enter para continuar] ' "$*"; read -r _; }
sim() { local r; printf '%s [%s] ' "$1" "${2:-s/n}"; read -r r; r="${r:-$3}"; [[ "$r" =~ ^[sS] ]]; }
le() { sed -n "s/^$1=//p" "$ESTADO" | tail -1; }
grava() { grep -v "^$1=" "$ESTADO" > "$ESTADO.tmp" || true; echo "$1=$2" >> "$ESTADO.tmp"; mv "$ESTADO.tmp" "$ESTADO"; }
vazio() { [ -z "$1" ] || [ "$1" = "null" ]; }
# O Google às vezes responde 429 ("Quota exceeded … per minute") à cota compartilhada do gcloud: espera e repete.
de_novo() { local i; for i in 1 2 3 4 5 6; do "$@" && return 0; echo "Google ocupado; tento de novo em 30 s ($i/6)…"; sleep 30; done; return 1; }

# ---------------------------------------------------------------- 1. ferramentas
passo "Ferramentas (gcloud, gh)"
command -v brew >/dev/null || { echo "Precisa do Homebrew: https://brew.sh"; exit 1; }
if ! command -v gcloud >/dev/null; then
  brew install --cask gcloud-cli 2>/dev/null || brew install --cask google-cloud-sdk
  for d in /opt/homebrew/share/google-cloud-sdk/bin /opt/homebrew/Caskroom/gcloud-cli/latest/google-cloud-sdk/bin; do
    [ -d "$d" ] && PATH="$d:$PATH"
  done
fi
command -v gcloud >/dev/null || { echo "Instalei o gcloud, mas ele não está no PATH. Feche e abra o Terminal e rode de novo."; exit 1; }
command -v gh >/dev/null || brew install gh
gh auth status >/dev/null 2>&1 || gh auth login -h github.com -p https -w

# ---------------------------------------------------------------- 2. login e faturamento
passo "Conta Google"
if ! gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null | grep -q .; then
  echo "O navegador vai abrir para você entrar com a conta Google que vai pagar (se um dia cobrar)."
  gcloud auth login --brief
fi
CONTA_FAT="$(le BILLING)"
while vazio "$CONTA_FAT"; do
  CONTA_FAT="$(gcloud billing accounts list --filter=open=true --format='value(name)' 2>/dev/null | head -1 | sed 's#billingAccounts/##')"
  if vazio "$CONTA_FAT"; then
    echo "Falta a conta de faturamento: no console, crie com seu cartão (pessoa física/Individual, CPF)."
    echo "É grátis enquanto ficar no e2-micro; o alerta de R\$ 1 avisa se algo começar a cobrar."
    open "https://console.cloud.google.com/billing/create" 2>/dev/null || true
    pausa "Quando terminar,"
  fi
done
grava BILLING "$CONTA_FAT"; echo "faturamento ok"

# ---------------------------------------------------------------- 3. projeto
passo "Projeto"
P="$(le PROJETO)"
if vazio "$P"; then
  P="atlas-$(openssl rand -hex 4)"  # tr|head morria em silêncio com pipefail (SIGPIPE)
  gcloud projects create "$P" --name="Atlas Simples" --quiet
  grava PROJETO "$P"
fi
de_novo gcloud billing projects link "$P" --billing-account="$CONTA_FAT" --quiet >/dev/null
de_novo gcloud services enable compute.googleapis.com billingbudgets.googleapis.com --project "$P" --quiet
echo "projeto $P"

# ---------------------------------------------------------------- 4. alerta de orçamento
passo "Alerta de orçamento (1 na moeda da conta; e-mail vai para o dono da conta de faturamento)"
if vazio "$(le BUDGET)"; then
  if gcloud billing budgets create --billing-account="$CONTA_FAT" --display-name="atlas-orcamento" \
       --budget-amount=1 --threshold-rule=percent=0.01 --threshold-rule=percent=1.0 --quiet >/dev/null 2>&1; then
    grava BUDGET ok; echo "alerta criado"
  else
    echo "aviso: não consegui pelo gcloud. Crie no console: Faturamento > Orçamentos e alertas (valor 1, alerta 1%)."
    open "https://console.cloud.google.com/billing/$CONTA_FAT/budgets" 2>/dev/null || true
    pausa "Quando terminar (ou para pular),"; grava BUDGET manual
  fi
else echo "já existe"; fi

# ---------------------------------------------------------------- 5. firewall e VM
passo "Firewall (80/443; o 22 já vem aberto na rede padrão)"
gcloud compute firewall-rules describe atlas-web --project "$P" >/dev/null 2>&1 \
  || de_novo gcloud compute firewall-rules create atlas-web --project "$P" --network default \
       --allow tcp:80,tcp:443 --target-tags atlas --quiet >/dev/null
passo "VM e2-micro ($ZONA)"
[ -f "$CHAVE_SSH" ] || ssh-keygen -q -t ed25519 -N '' -C atlas-google -f "$CHAVE_SSH"
if ! gcloud compute instances describe atlas --zone "$ZONA" --project "$P" >/dev/null 2>&1; then
  de_novo gcloud compute instances create atlas --project "$P" --zone "$ZONA" --machine-type e2-micro \
    --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
    --boot-disk-size 30GB --boot-disk-type pd-standard --tags atlas \
    --metadata-from-file ssh-keys=<(printf 'ubuntu:%s\n' "$(cat "$CHAVE_SSH.pub")") --quiet
fi
IP="$(gcloud compute instances describe atlas --zone "$ZONA" --project "$P" --format='get(networkInterfaces[0].accessConfigs[0].natIP)')"
vazio "$IP" && { echo "VM sem IP público."; exit 1; }
grava IP "$IP"; echo "VM no ar: $IP"

# ---------------------------------------------------------------- 6+. comum
# shellcheck source=../vm/finalizar.sh
. "$VM_DIR/finalizar.sh"
echo "Console do projeto: https://console.cloud.google.com/compute/instances?project=$P"
