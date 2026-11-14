#!/bin/sh
# Atualiza o IP do subdomínio DuckDNS (roda a cada 5 min pelo timer). O token só sai daqui para o DuckDNS.
set -a; . /etc/atlas/atlas.env; set +a
[ -n "$DUCKDNS_SUBDOMINIO" ] && [ -n "$DUCKDNS_TOKEN" ] || exit 0
# Endereço pela entrada do curl, não pelo argumento: o token não aparece no "ps".
printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&ip="\n' "$DUCKDNS_SUBDOMINIO" "$DUCKDNS_TOKEN" \
  | curl -fsS -o /dev/null --max-time 20 -K -
