#!/bin/bash
# Inicia o Atlas Simples (porta 7100, todas as interfaces) com a chave do TorBox
# guardada no Chaveiro do macOS. A chave vai direto para o ambiente do processo:
# nunca é impressa, gravada em arquivo nem passada na linha de comando.
#
# Guardar a chave (uma vez, no seu terminal; ela é pedida sem aparecer na tela):
#   security add-generic-password -a "$USER" -s atlas-simples-torbox -w
# Trocar a chave depois: acrescente -U ao mesmo comando.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/opt/node@22/bin:$PATH
SERVICO=atlas-simples-torbox
PORTA=${PORT:-7100}

if ! TORBOX_API_KEY=$(security find-generic-password -a "$USER" -s "$SERVICO" -w 2>/dev/null); then
  echo "Chave do TorBox não encontrada no Chaveiro. Guarde uma vez com:" >&2
  echo "  security add-generic-password -a \"\$USER\" -s $SERVICO -w" >&2
  exit 1
fi
export TORBOX_API_KEY

# Para só um processo DESTE addon que esteja na porta; qualquer outro programa fica intacto.
for pid in $(lsof -nP -tiTCP:"$PORTA" -sTCP:LISTEN 2>/dev/null); do
  if ps -o command= -p "$pid" | grep -qF "$PWD/node_modules/tsx"; then
    kill "$pid"; sleep 1
  else
    echo "Porta $PORTA ocupada por outro programa (pid $pid); não mexi." >&2
    exit 1
  fi
done

exec env PORT="$PORTA" npm start
