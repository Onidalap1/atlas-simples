# Pendentes (fonte única do que falta)

Legenda: ✅ confirmado · 👤 decisão do usuário · 🔶 inferido · ❓ perguntar

## Etapa 1 — Tocar no Nuvio, modo torrent (sem chave) — código pronto, teste real opcional
Estudo completo com fonte de cada fato: `docs/ESTUDO-NUVIO.md`.
- ✅ O Nuvio **não reproduz torrent sozinho**: stream só com `infoHash` toca se houver debrid (Torbox ou Premiumize) ligado no próprio Nuvio. Sem debrid, o torrent não toca (P2P local só existe no fork bobsupra, opcional).
- ✅ O Nuvio toca `url` http direta; torrent sem URL é resolvido por ele no debrid (checa o cache por hash; o que não está pronto some).
- ✅ **Escolha do arquivo no pacote diverge por cliente** (`docs/ESTUDO-NUVIO.md` §B). Android/NuvioOS: `filename` → S/E → `fileIdx` → maior. bobsupra: S/E → `fileIdx` → maior. Orivio: `fileIdx` (só Real-Debrid) → S/E → maior. **vatax3: `fileIdx` (só Real-Debrid) → `filename` exato → maior, sem S/E.**
- 👤 Decisão de 13/11: **resolver o episódio no addon pelo TorBox, sem depender do cliente** (Etapa 1b). Sem chave, o addon continua como acima (infoHash puro; `filename`/`fileIdx` não são chutados).
- ❓ Qual cliente você usa (Android, vatax3, bobsupra, Orivio)? Com a Etapa 1b isso deixa de decidir o episódio, mas ainda vale para o modo sem chave.
- **Pronto quando (modo torrent):** um episódio de pacote toca no cliente do usuário, no episódio certo. Se tocar o errado → bug novo: teste vermelho e corrigir. A Etapa 1b torna isso desnecessário para quem tem TorBox.
- ⛔ Não verificado: se o player da versão instalada passa temporada/episódio ao resolvedor (no código do NuvioOS o player ainda não está ligado; no Android sim, 🔶).

## Etapa 1b — Resolver no addon pelo TorBox — código pronto, falta o teste real
Feito (13/11, 66 testes verdes, tudo com `fetch` simulado): `src/torbox.ts` (cliente), `src/episode-file.ts` (escolha do arquivo), `src/tokens.ts` (HMAC + segredo local), `src/play.ts` (rota `/play`), modo duplo em `format.ts`/`handler.ts`/`server.ts`/`cli.ts`.
- ✅ Busca só lê (`checkcached`); quem adiciona e pede link é o `/play`. Fora do cache: 503 em português e **nada é baixado**, salvo `ATLAS_PREPARE=1`.
- ✅ Episódio fora do pacote: 404 claro, sem adicionar e sem "tocar o maior".
- ✅ Token imprevisível e com validade (6 h); segredo em `atlas-secret.local.json` (`*.local.json` está no `.gitignore`).
- ✅ 429 do TorBox: 503 com `Retry-After` e pausa sem chamar a API até passar o prazo.
- 🔶 Decisões minhas, a confirmar: validade do token 6 h · link guardado 5 min · `checkcached` da busca com 2,5 s · filme com dois vídeos parecidos dá erro · 409 do `createtorrent` conta como "fora do cache".
- ⛔ **Não testado com a conta real** (regra: só o usuário usa a chave). Lacunas e riscos em `ESTADO.md` "Limites conhecidos".
- **Roteiro do teste real (feito pelo usuário, na própria máquina):**
  1. No terminal: `TORBOX_API_KEY=<sua chave> npm start` (digite a chave só ali; não cole no chat, não grave em arquivo). Deve aparecer "Modo TorBox: ligado".
  2. No Nuvio, adicione `http://<IP-do-Mac>:7100/manifest.json` (a Apple TV precisa do IP da rede).
  3. Abra Breaking Bad 2x3: os streams devem trazer `url` e, quando em cache, ⚡.
  4. Toque um ⚡ → deve tocar o **episódio 3**. Toque um "fora do cache" → deve falhar sem baixar nada (veja no painel do TorBox que nada foi adicionado).
  5. Mande o log do terminal (as linhas `play …` não contêm chave nem link).
- **Pronto quando:** um episódio de pacote em cache toca no Nuvio, no episódio certo, com áudio PT, sem o cliente escolher o arquivo.

## Etapa 2 — Título em português
- ❓ Chave gratuita do TMDB (pt-BR) para casar filmes que os sites publicam com nome em português.
- **Pronto quando:** "O Poderoso Chefão" (ou outro filme só com nome PT) é achado no Comando.

## Etapa 3 — Mais fontes brasileiras
- RedeTorrents, BluDV... uma por vez, com teste de fixture e teste real.

## Etapa 4 — Anime
- AnimeTosho/Aniraws; legenda PT para anime.

## Etapa 5 — Legendas
- Rota `/subtitles` (o Nuvio consulta e normaliza por/pt/ptbr). 🔶 Extras enviados pelo cliente não verificados.
