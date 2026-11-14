#!/bin/sh
# Atualiza o IP do subdomínio DuckDNS (roda a cada 5 min pelo timer). O token só sai daqui para o DuckDNS.
set -a; . /etc/atlas/atlas.env; set +a
[ -n "$DUCKDNS_SUBDOMINIO" ] && [ -n "$DUCKDNS_TOKEN" ] || exit 0
curl -fsS -o /dev/null --max-time 20 "https://www.duckdns.org/update?domains=${DUCKDNS_SUBDOMINIO}&token=${DUCKDNS_TOKEN}&ip="
