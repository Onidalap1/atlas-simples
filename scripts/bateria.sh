#!/bin/bash
# Bateria de busca (frente O): sobe uma instância REAL do addon só para a bateria (porta 7121 por padrão,
# TorBox/TMDB do Chaveiro como o iniciar.sh), roda a lista de bateria/titulos.json e para a instância.
# Nunca a 7100 (a do usuário) nem a 7120 (teste). Nunca ATLAS_PREPARE. Só leitura no TorBox.
# A saída do servidor vai para bateria/servidor.log (fora do Git). Opções: --so <grupo|id>, --sem-repeticao.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=/opt/homebrew/opt/node@22/bin:$PATH
PORTA=${BATERIA_PORTA:-7121}
case "$PORTA" in 7100|7120) echo "bateria: use outra porta (7100 é a do usuário, 7120 a de teste)" >&2; exit 1 ;; esac

parar() {
  for pid in $(lsof -nP -tiTCP:"$PORTA" -sTCP:LISTEN 2>/dev/null); do
    if ps -o command= -p "$pid" | grep -qF "$PWD/node_modules/tsx"; then kill "$pid" 2>/dev/null || true; fi
  done
  [ -n "${SERVIDOR:-}" ] && kill "$SERVIDOR" 2>/dev/null || true
}
trap parar EXIT

mkdir -p bateria
# Saída redirecionada: o iniciar.sh não imprime os links com a chave quando não há terminal.
env -u ATLAS_PREPARE PORT="$PORTA" ./scripts/iniciar.sh > bateria/servidor.log 2>&1 &
SERVIDOR=$!
for _ in $(seq 1 60); do
  curl -sf -m 1 "http://127.0.0.1:$PORTA/health" > /dev/null 2>&1 && break
  if ! kill -0 "$SERVIDOR" 2>/dev/null; then echo "bateria: a instância não subiu (veja bateria/servidor.log)" >&2; exit 1; fi
  sleep 0.5
done
sleep 2 # deixa o aquecimento das fontes (Source.warm) terminar
BATERIA_PORTA="$PORTA" npx tsx scripts/bateria.ts "$@"
