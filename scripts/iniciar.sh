#!/bin/bash
# Inicia o Atlas Simples (porta 7100, todas as interfaces) com a chave do TorBox
# guardada no Chaveiro do macOS. A chave vai direto para o ambiente do processo:
# nunca é impressa, gravada em arquivo nem passada na linha de comando.
# Endereço para o Nuvio (com a chave de acesso no caminho): npm run endereco
#
# Guardar a chave (uma vez, no seu terminal; ela é pedida sem aparecer na tela):
#   security add-generic-password -a "$USER" -s atlas-simples-torbox -w
# Trocar a chave depois: acrescente -U ao mesmo comando.
#
# Opcional: chave do TMDB (título em português para os sites brasileiros), do mesmo jeito:
#   security add-generic-password -a "$USER" -s atlas-simples-tmdb -w
# Vale a chave v3 ou o token de leitura v4. Sem ela, o addon roda igual, só com o título original.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/opt/node@22/bin:$PATH
SERVICO=atlas-simples-torbox
PORTA=${PORT:-7100}
# 👤 14/11 (frente Y): baixar o ⏳ ao abrir vem ligado. ATLAS_PREPARE=0 desliga.
export ATLAS_PREPARE=${ATLAS_PREPARE:-1}

if ! TORBOX_API_KEY=$(security find-generic-password -a "$USER" -s "$SERVICO" -w 2>/dev/null); then
  echo "Chave do TorBox não encontrada no Chaveiro. Guarde uma vez com:" >&2
  echo "  security add-generic-password -a \"\$USER\" -s $SERVICO -w" >&2
  exit 1
fi
export TORBOX_API_KEY

if TMDB_API_KEY=$(security find-generic-password -a "$USER" -s atlas-simples-tmdb -w 2>/dev/null); then
  export TMDB_API_KEY
else
  unset TMDB_API_KEY
  echo "Sem chave do TMDB no Chaveiro (atlas-simples-tmdb): seguindo só com o título original." >&2
fi

# Para só um processo DESTE addon que esteja na porta; qualquer outro programa fica intacto.
for pid in $(lsof -nP -tiTCP:"$PORTA" -sTCP:LISTEN 2>/dev/null); do
  if ps -o command= -p "$pid" | grep -qE "$PWD/node_modules(\.nosync)?/tsx"; then
    kill "$pid"; sleep 1
  else
    echo "Porta $PORTA ocupada por outro programa (pid $pid); não mexi." >&2
    exit 1
  fi
done

# Chave de acesso (frente H): o addon só responde em http://<host>:<porta>/<chave>/manifest.json.
# Ela é gerada sozinha em atlas-acesso.local.json (fora do Git). Os links completos só aparecem
# quando há um terminal de verdade (o seu); em segundo plano/log, nunca.
if [ -t 1 ]; then
  echo "Instale no Nuvio com um destes endereços (contêm a chave de acesso; não compartilhe):"
  PORT="$PORTA" npx tsx scripts/endereco.ts
else
  echo "Endereço com a chave de acesso: rode 'npm run endereco' no seu terminal (não sai no log)."
fi

exec env PORT="$PORTA" npm start
