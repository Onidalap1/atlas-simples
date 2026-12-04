# Revisão independente da frente AW (04/12, revisor só leitura, sobre 9e4e1a6)

Sem vazamento de segredo; `/play` não age em HEAD; AES-GCM e cfg canônico ok; contrato ok; testes alterados (connect-src 'self') justificados. A corrigir pela próxima sessão (bug = teste vermelho antes):

1. **Média-alta — QR abandonado nunca expira** (`telegram-login.ts`, callback do QR estende `expires`; `sweep` só roda em novo pedido). 10 QRs abandonados = todo login responde `LIMITE` até reiniciar. Teto fixo `createdAt + ttlMs` + timer `unref` que chama `end()`; teste com `now` falso.
2. **Média — limite "por IP" é global na VM** (`server.ts`, `req.socket.remoteAddress` = 127.0.0.1 atrás do Caddy). Usar `X-Forwarded-For` só quando o socket é loopback (vale também para `accounts.get`, que já era assim).
3. **Média — `/play` pode repetir `createwebdownload`** (`play.ts` `resolveWeb`): com `webAsked` no TTL mas sem `id` ou `webItem` indefinido, pede de novo (gasta 1/dia; e um `operation-rejected` por duplicado vira "limite" e bloqueia 1 h). Com `webAsked` no TTL: não pedir, só reler e responder 503. Teste: `webAdd` sem id + mylist vazio, dois GETs, um só pedido.
4. **Média — título de uma palavra / obra derivada** (`telegram.ts` `hasTitle`): "Dark Matter Ep 01" casa com Dark 1x1; "LEGO One Piece Ep 01" com One Piece. Usar `matchesWork`/`derivedWork`/regra de começo do `contains` (`match.ts`) e pôr os casos no teste.
5. **Média — faltam testes**: TTL do login e do resultado, `LIMITE` (IP e `max`), Telegram travado (o `/stream` volta no prazo), QR vencido.
6. Baixa — `OPTIONS` responde CORS `*` em `/telegram/login`; recusar `Origin` de fora e não dar CORS ali. Corrigir o comentário "sem CORS aberto".
7. Baixa — `seal()` aceita sessão de até 1200 + 8 canais, que passa do teto `BLOB` (2000) e daria 404; conferir o tamanho no `seal()` ou baixar `SESSION`.
8. Baixa — comentário de `TelegramDeps` ("`tg` ignorado") não bate: sem `deps.telegram`, link com `tg` dá 404.
9. Baixa — `installLogScrub` só filtra string; o GramJS faz `console.error(new CastError(..., value))` sem condição (`tl/api.js`). Filtrar `Error`/objeto (`util.inspect` → `scrubLog`).
10. Baixa, não medido — `webCached` faz 1 pedido por post (até 6) a cada `/stream`; risco de 429 que pausa a conta. Considerar limitar a 2–3 ou cache curto.

Não conferido: formato real do `webdl`; se o Nuvio espera os 25 s do GET.
