#!/bin/sh
# Mostra o endereço do addon para instalar no Nuvio (com a chave de acesso). Uso: sudo atlas-endereco
set -a; . /etc/atlas/atlas.env; set +a
cd /opt/atlas-simples && exec sudo -E -u atlas ./node_modules/.bin/tsx scripts/endereco.ts
