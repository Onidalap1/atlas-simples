#!/bin/bash
# Inicia o Atlas Simples (porta 7100, todas as interfaces). 👤 21/11: a 7100 fica desligada; ligar só para teste.
# Frente AL/AM (👤 01/12): o addon não lê mais a chave do TorBox (cada pessoa a põe no próprio link pela página /).
# Opcional: chave do TMDB (título em português para os sites brasileiros), guardada no Chaveiro uma vez:
#   security add-generic-password -a "$USER" -s atlas-simples-tmdb -w
# Vale a chave v3 ou o token de leitura v4. Sem ela, o addon roda igual, só com o título original.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/opt/node@22/bin:$PATH
PORTA=${PORT:-7100}
unset TORBOX_API_KEY ATLAS_PREPARE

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

PORT="$PORTA" npx tsx scripts/endereco.ts
exec env PORT="$PORTA" npm start
