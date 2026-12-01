#!/usr/bin/env bash
# Instalador do Atlas Simples numa VM Ubuntu 22.04/24.04 (Google e2-micro, Oracle A1/Micro…).
# Keep-alive de CPU só com ATLAS_KEEPALIVE=1 no .env (Oracle, que recolhe VM ociosa); Google não precisa.
# Pode rodar quantas vezes quiser: cada rodada faz o que falta e diz o próximo passo.
#   1ª rodada: instala Node 22, Caddy, usuário "atlas" e mostra a deploy key para pôr no GitHub.
#   2ª rodada: clona o repositório e cria /etc/atlas/atlas.env para você preencher.
#   3ª rodada: liga tudo (addon, HTTPS, DuckDNS, keep-alive) e testa o /health.
# Uso: sudo bash instalar.sh
# Nunca imprime o token do DuckDNS nem chave alguma (a do TorBox não fica na VM desde a frente AL).
set -euo pipefail
# Nenhum pacote pode abrir pergunta escondida (o iptables-persistent travou a 1ª VM esperando resposta).
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

REPO="${ATLAS_REPO:-git@github.com:Onidalap1/atlas-simples.git}"
APP=/opt/atlas-simples
DATA=/var/lib/atlas
ENVF=/etc/atlas/atlas.env
HERE="$(cd "$(dirname "$0")" && pwd)"

[ "$(id -u)" = 0 ] || { echo "Rode com sudo: sudo bash $0"; exit 1; }
passo() { echo; echo "==> $*"; }

passo "Pacotes (Node 22, Caddy, git)"
if ! command -v node >/dev/null || ! node -v | grep -q '^v22\.'; then
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg git
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi
echo "node $(node -v) · $(caddy version | cut -d' ' -f1)"

# VM de 1 GB (e2-micro): 1 GB de swap para o npm ci não morrer por falta de memória.
if [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 1500000 ] && ! swapon --show | grep -q .; then
  passo "Swap de 1 GB (VM pequena)"
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

passo "Usuário atlas e pastas"
id atlas >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --create-home --shell /usr/sbin/nologin atlas
install -d -m 700 -o atlas -g atlas "$DATA" "$DATA/.ssh"
install -d -m 755 -o atlas -g atlas "$APP"
install -d -m 750 -o root -g root /etc/atlas

passo "Firewall da VM: só SSH (22), 80 e 443"
# A imagem Ubuntu da Oracle traz iptables com REJECT no fim; abre 80/443 antes dele e salva.
printf "iptables-persistent iptables-persistent/autosave_v4 boolean true\niptables-persistent iptables-persistent/autosave_v6 boolean true\n" | debconf-set-selections
apt-get install -y iptables-persistent >/dev/null 2>&1 || true
for p in 80 443; do
  iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 1 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
done
command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || true
# A porta 7100 nunca é aberta: o addon escuta só em 127.0.0.1, atrás do Caddy.

passo "Acesso de leitura ao repositório (deploy key)"
KEY="$DATA/.ssh/id_ed25519"
if [ ! -f "$KEY" ]; then
  sudo -u atlas ssh-keygen -q -t ed25519 -N '' -C "atlas-oracle-deploy" -f "$KEY"
fi
sudo -u atlas sh -c "ssh-keyscan -t ed25519 github.com > $DATA/.ssh/known_hosts 2>/dev/null"
if [ ! -d "$APP/.git" ]; then
  if ! sudo -u atlas git clone -q "$REPO" "$APP" 2>/dev/null; then
    echo
    echo "Falta dar acesso ao GitHub. Copie a linha abaixo (é a chave PÚBLICA, pode copiar):"
    echo
    cat "$KEY.pub"
    echo
    echo "GitHub > repositório atlas-simples > Settings > Deploy keys > Add deploy key"
    echo "Title: oracle · cole a linha · NÃO marque 'Allow write access' · Add key."
    echo "Depois rode de novo: sudo bash $0"
    exit 0
  fi
fi
sudo -u atlas git -C "$APP" pull -q --ff-only
(cd "$APP" && sudo -u atlas npm ci --no-audit --no-fund --loglevel=error)
echo "código: $(sudo -u atlas git -C "$APP" log --oneline -1)"
[ -f "$APP/src/config.ts" ] || { echo "O main do GitHub ainda não tem a frente AH (src/config.ts). Junte e publique antes, depois rode de novo."; exit 1; }

passo "Arquivo de configuração $ENVF"
if [ ! -f "$ENVF" ]; then
  install -m 600 -o root -g root "$HERE/atlas.env.exemplo" "$ENVF"
  echo "Criado. Agora preencha (TorBox opcional; DuckDNS obrigatório):"
  echo "  sudo nano $ENVF"
  echo "Depois rode de novo: sudo bash $0"
  exit 0
fi
chmod 600 "$ENVF"; chown root:root "$ENVF"
get() { sed -n "s/^$1=//p" "$ENVF" | tail -1 | tr -d '[:space:]"'"'"; }
SUB="$(get DUCKDNS_SUBDOMINIO)"; SUB="${SUB%.duckdns.org}"
if [ -z "$SUB" ] || [ -z "$(get DUCKDNS_TOKEN)" ]; then
  echo "Preencha DUCKDNS_SUBDOMINIO e DUCKDNS_TOKEN em $ENVF (sudo nano $ENVF) e rode de novo."; exit 0
fi
DOMINIO="$SUB.duckdns.org"
sed -i "s#^ATLAS_PUBLIC_URL=.*#ATLAS_PUBLIC_URL=https://$DOMINIO#" "$ENVF"
sed -i "s#^DUCKDNS_SUBDOMINIO=.*#DUCKDNS_SUBDOMINIO=$SUB#" "$ENVF"

passo "Serviços (addon, DuckDNS, HTTPS, keep-alive)"
install -m 755 "$HERE/duckdns.sh" /usr/local/bin/atlas-duckdns
install -m 755 "$HERE/endereco.sh" /usr/local/bin/atlas-endereco
install -m 644 "$HERE/duckdns.service" /etc/systemd/system/atlas-duckdns.service
install -m 644 "$HERE/duckdns.timer" /etc/systemd/system/atlas-duckdns.timer
install -m 644 "$HERE/atlas.service" /etc/systemd/system/atlas.service
# Keep-alive (👤 14/11): 25% de CADA núcleo, para o p95 da VM ficar acima de 20%; prioridade mínima.
QUOTA="$(( 25 * $(nproc) ))%"
sed "s/__QUOTA__/$QUOTA/" "$HERE/atlas-keepalive.service" > /etc/systemd/system/atlas-keepalive.service
sed "s/__DOMINIO__/$DOMINIO/" "$HERE/Caddyfile" > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl start atlas-duckdns.service || echo "aviso: DuckDNS não respondeu (confira subdomínio e token)"
systemctl enable --now atlas-duckdns.timer atlas.service >/dev/null
if [ "$(get ATLAS_KEEPALIVE)" = 1 ]; then
  systemctl enable --now atlas-keepalive.service >/dev/null; echo "keep-alive: ligado, CPUQuota=$QUOTA ($(nproc) núcleo(s))"
else
  systemctl disable --now atlas-keepalive.service >/dev/null 2>&1 || true; echo "keep-alive: desligado"
fi
systemctl restart atlas.service
systemctl enable caddy >/dev/null; systemctl reload-or-restart caddy

passo "Conferência"
sleep 4
curl -fsS http://127.0.0.1:7100/health && echo "  <- addon local ok" || echo "addon não respondeu: sudo journalctl -u atlas -n 50"
curl -fsS --max-time 30 "https://$DOMINIO/health" && echo "  <- HTTPS ok" \
  || echo "HTTPS ainda não (o certificado pode levar 1 min; confira as portas 80/443 na VCN). Teste: curl https://$DOMINIO/health"
echo
echo "Página do addon (cada pessoa monta o próprio link):"
echo "  sudo atlas-endereco"
