#!/usr/bin/env bash
# Atlas Simples → Oracle Cloud (São Paulo), tudo a partir do Mac. Dois cliques no Finder ou:
#   bash deploy/oracle/subir-oracle.command
# Pode rodar de novo quantas vezes quiser: guarda o que já fez em ~/.config/atlas-oracle/estado
# e continua de onde parou.
#
# O que só VOCÊ faz (o script abre a página e espera):
#   - criar a conta Oracle (cartão, termos) e entrar no navegador quando o "oci setup bootstrap" pedir;
#   - entrar no DuckDNS e criar o subdomínio.
# O resto é automático: rede (VCN, portas 22/80/443), VM A1 (ou AMD Micro se não houver vaga, tentando
# de novo), alerta de orçamento, deploy key só leitura no GitHub (pelo gh), instalação, .env e teste.
#
# Segredos: a chave do TorBox e a do TMDB vêm do Chaveiro do Mac (as mesmas do iniciar.sh) ou são
# digitadas sem aparecer; vão para a VM pela entrada do ssh (nunca em argumento, log ou arquivo do Mac).
set -euo pipefail
cd "$(dirname "$0")"
AQUI="$PWD"
REPO_GH="Onidalap1/atlas-simples"
export OCI_CLI_REGION=sa-saopaulo-1
export OCI_CLI_SUPPRESS_FILE_PERMISSIONS_WARNING=True
ESTADO_DIR="$HOME/.config/atlas-oracle"; ESTADO="$ESTADO_DIR/estado"
CHAVE_SSH="$HOME/.ssh/atlas_oracle"
mkdir -p "$ESTADO_DIR"; chmod 700 "$ESTADO_DIR"; touch "$ESTADO"; chmod 600 "$ESTADO"

passo() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
pausa() { printf '%s\n[Enter para continuar] ' "$*"; read -r _; }
sim() { local r; printf '%s [%s] ' "$1" "${2:-s/n}"; read -r r; r="${r:-$3}"; [[ "$r" =~ ^[sS] ]]; }
le() { sed -n "s/^$1=//p" "$ESTADO" | tail -1; }
grava() { grep -v "^$1=" "$ESTADO" > "$ESTADO.tmp" || true; echo "$1=$2" >> "$ESTADO.tmp"; mv "$ESTADO.tmp" "$ESTADO"; }
vazio() { [ -z "$1" ] || [ "$1" = "null" ]; }

# ---------------------------------------------------------------- 1. ferramentas
passo "Ferramentas (oci, gh)"
command -v brew >/dev/null || { echo "Precisa do Homebrew: https://brew.sh"; exit 1; }
command -v oci >/dev/null || { echo "Instalando o OCI CLI (oficial da Oracle)…"; brew install oci-cli; }
command -v gh >/dev/null || brew install gh
gh auth status >/dev/null 2>&1 || gh auth login -h github.com -p https -w

# ---------------------------------------------------------------- 2. conta Oracle + acesso do CLI
passo "Conta Oracle"
if [ ! -f "$HOME/.oci/config" ]; then
  echo "1) Crie a conta (se ainda não tem): Home Region = Brazil East (São Paulo). NÃO faça upgrade para Pay As You Go."
  open "https://signup.cloud.oracle.com" 2>/dev/null || true
  pausa "Quando a conta estiver ativa (chega um e-mail),"
  echo "2) Agora o CLI abre o navegador para você entrar. Quando perguntar a região, escolha sa-saopaulo-1."
  oci setup bootstrap
fi
T="$(sed -n 's/^tenancy *= *//p' "$HOME/.oci/config" | head -1)"
vazio "$T" && { echo "Não achei o tenancy em ~/.oci/config. Rode: oci setup bootstrap"; exit 1; }
oci iam region-subscription list --tenancy-id "$T" >/dev/null || { echo "O CLI não conseguiu entrar. Rode: oci setup bootstrap"; exit 1; }
echo "acesso ok"

# ---------------------------------------------------------------- 3. alerta de orçamento
passo "Alerta de orçamento (1 na moeda da conta)"
if vazio "$(le BUDGET)"; then
  printf 'E-mail para o alerta: '; read -r EMAIL
  if B="$(oci budgets budget create --compartment-id "$T" --amount 1 --reset-period MONTHLY \
        --target-type COMPARTMENT --targets "[\"$T\"]" --display-name atlas-orcamento \
        --query 'data.id' --raw-output 2>/dev/null)" && ! vazio "$B"; then
    oci budgets alert-rule create --budget-id "$B" --type ACTUAL --threshold 1 --threshold-type PERCENTAGE \
      --recipients "$EMAIL" --message "Atlas: a conta Oracle começou a gastar." >/dev/null \
      && { grava BUDGET "$B"; echo "alerta criado"; } || echo "aviso: orçamento criado, alerta não; crie o alerta no console (Billing > Budgets)"
  else
    echo "aviso: não consegui criar pelo CLI. Crie no console: Billing > Budgets > Create (valor 1, alerta 1%)."
  fi
else echo "já existe"; fi

# ---------------------------------------------------------------- 4. rede
passo "Rede (VCN pública, só 22/80/443)"
q() { oci "$@" --raw-output 2>/dev/null || true; }
V="$(le VCN)"; vazio "$V" && V="$(q network vcn list --compartment-id "$T" --display-name atlas-vcn --query 'data[0].id')"
if vazio "$V"; then
  V="$(q network vcn create --compartment-id "$T" --cidr-blocks '["10.0.0.0/16"]' --display-name atlas-vcn \
       --dns-label atlas --wait-for-state AVAILABLE --query 'data.id')"
fi
vazio "$V" && { echo "Falhou criar a VCN."; exit 1; }
grava VCN "$V"
RT="$(q network vcn get --vcn-id "$V" --query 'data."default-route-table-id"')"
SL="$(q network vcn get --vcn-id "$V" --query 'data."default-security-list-id"')"
IGW="$(q network internet-gateway list --compartment-id "$T" --vcn-id "$V" --query 'data[0].id')"
vazio "$IGW" && IGW="$(q network internet-gateway create --compartment-id "$T" --vcn-id "$V" --is-enabled true \
  --display-name atlas-igw --wait-for-state AVAILABLE --query 'data.id')"
oci network route-table update --rt-id "$RT" --force \
  --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]" >/dev/null
regra() { echo "{\"source\":\"0.0.0.0/0\",\"protocol\":\"6\",\"isStateless\":false,\"tcpOptions\":{\"destinationPortRange\":{\"min\":$1,\"max\":$1}}}"; }
oci network security-list update --security-list-id "$SL" --force \
  --ingress-security-rules "[$(regra 22),$(regra 80),$(regra 443)]" \
  --egress-security-rules '[{"destination":"0.0.0.0/0","protocol":"all","isStateless":false}]' >/dev/null
S="$(q network subnet list --compartment-id "$T" --vcn-id "$V" --query 'data[0].id')"
vazio "$S" && S="$(q network subnet create --compartment-id "$T" --vcn-id "$V" --cidr-block 10.0.0.0/24 \
  --display-name atlas-sub --dns-label pub --wait-for-state AVAILABLE --query 'data.id')"
vazio "$S" && { echo "Falhou criar a sub-rede."; exit 1; }
echo "rede ok"

# ---------------------------------------------------------------- 5. VM
passo "VM (A1 1 OCPU/6 GB; se não houver vaga, AMD Micro)"
[ -f "$CHAVE_SSH" ] || ssh-keygen -q -t ed25519 -N '' -C atlas-oracle -f "$CHAVE_SSH"
AD="$(q iam availability-domain list --compartment-id "$T" --query 'data[0].name')"
I="$(le VM)"
if ! vazio "$I" && [ "$(q compute instance get --instance-id "$I" --query 'data."lifecycle-state"')" != RUNNING ]; then I=""; fi
if vazio "$I"; then
  imagem() { q compute image list --compartment-id "$T" --operating-system "Canonical Ubuntu" \
    --operating-system-version "$2" --shape "$1" --sort-by TIMECREATED --sort-order DESC --query 'data[0].id'; }
  tenta() { # $1 shape, $2 shape-config ou vazio
    local img; img="$(imagem "$1" 24.04)"; vazio "$img" && img="$(imagem "$1" 22.04)"
    vazio "$img" && return 1
    oci compute instance launch --availability-domain "$AD" --compartment-id "$T" --shape "$1" \
      ${2:+--shape-config "$2"} --image-id "$img" --subnet-id "$S" --assign-public-ip true \
      --display-name atlas --ssh-authorized-keys-file "$CHAVE_SSH.pub" \
      --wait-for-state RUNNING --query 'data.id' --raw-output 2>"$ESTADO_DIR/erro-vm.txt"
  }
  for rodada in $(seq 1 60); do
    if I="$(tenta VM.Standard.A1.Flex '{"ocpus":1,"memoryInGBs":6}')" && ! vazio "$I"; then break; fi
    if I="$(tenta VM.Standard.E2.1.Micro '')" && ! vazio "$I"; then break; fi
    I=""
    grep -qi capacity "$ESTADO_DIR/erro-vm.txt" || { echo "Erro ao criar a VM:"; tail -5 "$ESTADO_DIR/erro-vm.txt"; exit 1; }
    echo "sem vaga em São Paulo (tentativa $rodada/60); tento de novo em 2 min… (Ctrl+C para parar)"; sleep 120
  done
  vazio "$I" && { echo "Sem vaga depois de 2 h. Rode de novo mais tarde."; exit 1; }
  grava VM "$I"
fi
IP="$(q compute instance list-vnics --instance-id "$I" --query 'data[0]."public-ip"')"
vazio "$IP" && { echo "VM sem IP público."; exit 1; }
grava IP "$IP"; echo "VM no ar: $IP"

# ---------------------------------------------------------------- 6. DuckDNS
passo "Endereço grátis (DuckDNS)"
SUB="$(le SUB)"
if vazio "$SUB"; then
  echo "Entre no DuckDNS (GitHub ou Google) e crie um subdomínio. O token fica no topo da página."
  open "https://www.duckdns.org" 2>/dev/null || true
  printf 'Subdomínio (só o nome, ex.: meu-atlas): '; read -r SUB; SUB="${SUB%.duckdns.org}"
  grava SUB "$SUB"
fi
printf 'Token do DuckDNS (não aparece ao digitar; Enter mantém o que já está na VM): '; read -rs DUCK; echo
if [ -n "$DUCK" ]; then
  printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&ip=%s"\n' "$SUB" "$DUCK" "$IP" \
    | curl -fsS -K - | grep -q OK && echo "DuckDNS aponta para $IP" || echo "aviso: DuckDNS recusou (confira subdomínio e token)"
fi

# ---------------------------------------------------------------- 7. instalar
SSHC=(ssh -i "$CHAVE_SSH" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "ubuntu@$IP")
passo "Esperando o SSH da VM"
for _ in $(seq 1 30); do "${SSHC[@]}" true 2>/dev/null && break; sleep 10; done
"${SSHC[@]}" true || { echo "SSH não respondeu."; exit 1; }
"${SSHC[@]}" "rm -rf ~/atlas-deploy && mkdir -p ~/atlas-deploy"
scp -q -i "$CHAVE_SSH" -o StrictHostKeyChecking=accept-new -r "$AQUI" "ubuntu@$IP:atlas-deploy/"

passo "Instalação, 1ª parte (pacotes, usuário, chave de leitura)"
"${SSHC[@]}" "sudo bash ~/atlas-deploy/oracle/instalar.sh" || true
PUB="$("${SSHC[@]}" 'sudo cat /var/lib/atlas/.ssh/id_ed25519.pub')"
passo "Deploy key só leitura no GitHub ($REPO_GH)"
printf '%s\n' "$PUB" > "$ESTADO_DIR/deploy.pub"
gh repo deploy-key add "$ESTADO_DIR/deploy.pub" --repo "$REPO_GH" --title "atlas-oracle" 2>&1 | grep -v '^$' || true

passo "Configuração (.env na VM)"
if "${SSHC[@]}" "sudo grep -q '^DUCKDNS_TOKEN=.' /etc/atlas/atlas.env 2>/dev/null" && ! sim "Já existe um .env na VM. Reescrever?" s/N n; then
  echo "mantido"
else
  TB="$(security find-generic-password -a "$USER" -s atlas-simples-torbox -w 2>/dev/null || true)"
  if [ -z "$TB" ]; then printf 'Chave do TorBox (não aparece; Enter = sem TorBox): '; read -rs TB; echo
  else echo "chave do TorBox: do Chaveiro"; fi
  TM="$(security find-generic-password -a "$USER" -s atlas-simples-tmdb -w 2>/dev/null || true)"
  [ -n "$TM" ] && echo "chave do TMDB: do Chaveiro"
  if [ -z "$DUCK" ]; then printf 'Token do DuckDNS (obrigatório na 1ª vez): '; read -rs DUCK; echo; fi
  PREP=0
  echo "ATLAS_PREPARE: ligado, abrir um ⏳ no Nuvio manda o TorBox baixar na sua conta."
  echo "Recomendo desligado até validar a VM (dá para ligar depois)."
  sim "Ligar ATLAS_PREPARE na VM?" s/N n && PREP=1
  { printf 'TORBOX_API_KEY=%s\n' "$TB"; printf 'TMDB_API_KEY=%s\n' "$TM"
    printf 'DUCKDNS_SUBDOMINIO=%s\n' "$SUB"; printf 'DUCKDNS_TOKEN=%s\n' "$DUCK"
    printf 'ATLAS_PORT=7100\nATLAS_HOST=127.0.0.1\nATLAS_DATA_DIR=/var/lib/atlas\n'
    printf 'ATLAS_PUBLIC_URL=https://%s.duckdns.org\nATLAS_PREPARE=%s\n' "$SUB" "$PREP"
  } | "${SSHC[@]}" "sudo install -d -m 750 /etc/atlas && sudo sh -c 'umask 077; cat > /etc/atlas/atlas.env'"
  unset TB TM
  echo "gravado (600, só root)"
fi

passo "Instalação, 2ª parte (código, HTTPS, serviços, keep-alive)"
"${SSHC[@]}" "sudo bash ~/atlas-deploy/oracle/instalar.sh"

passo "Teste de fora"
for _ in $(seq 1 12); do curl -fsS -m 10 "https://$SUB.duckdns.org/health" && { echo "  <- HTTPS ok"; break; }; sleep 10; done
echo
echo "Endereço para instalar no Nuvio (contém a chave de acesso; não compartilhe nem cole em chat):"
"${SSHC[@]}" 'sudo atlas-endereco'
echo
echo "Entrar na VM depois: ssh -i $CHAVE_SSH ubuntu@$IP"
