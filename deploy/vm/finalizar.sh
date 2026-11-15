# Parte comum do Mac → VM (Google ou Oracle): DuckDNS, cópia, deploy key, .env, instalação e teste.
# Lido (source) por subir-google.command e subir-oracle.command, que definem antes:
#   IP, CHAVE_SSH, ESTADO_DIR, KEEPALIVE (0/1), VM_DIR, REPO_GH e as funções passo/sim/le/grava/vazio.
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
scp -q -i "$CHAVE_SSH" -o StrictHostKeyChecking=accept-new -r "$VM_DIR" "ubuntu@$IP:atlas-deploy/"

passo "Instalação, 1ª parte (pacotes, usuário, chave de leitura)"
"${SSHC[@]}" "sudo bash ~/atlas-deploy/vm/instalar.sh" || true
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
    printf 'ATLAS_PUBLIC_URL=https://%s.duckdns.org\nATLAS_PREPARE=%s\nATLAS_KEEPALIVE=%s\n' "$SUB" "$PREP" "$KEEPALIVE"
  } | "${SSHC[@]}" "sudo install -d -m 750 /etc/atlas && sudo sh -c 'umask 077; cat > /etc/atlas/atlas.env'"
  unset TB TM
  echo "gravado (600, só root)"
fi

passo "Instalação, 2ª parte (código, HTTPS, serviços, keep-alive)"
"${SSHC[@]}" "sudo bash ~/atlas-deploy/vm/instalar.sh"

passo "Teste de fora"
for _ in $(seq 1 12); do curl -fsS -m 10 "https://$SUB.duckdns.org/health" && { echo "  <- HTTPS ok"; break; }; sleep 10; done
echo
echo "Endereço para instalar no Nuvio (contém a chave de acesso; não compartilhe nem cole em chat):"
"${SSHC[@]}" 'sudo atlas-endereco'
echo
echo "Entrar na VM depois: ssh -i $CHAVE_SSH ubuntu@$IP"
