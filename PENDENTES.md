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

### Etapa 1b — pendências abertas (13/11)
- ❓→👤 **"Preparando" em item em cache:** rode no seu terminal para um filme que deu "preparando". Pode passar só os 8 caracteres que o log mostra (`play xxxxxxxx …`); com o hash inteiro (40) ele também confere o `checkcached`:
  ```bash
  TORBOX_API_KEY=<sua chave> node scripts/torbox-inspect.mjs <8 primeiros caracteres do log ou o infoHash inteiro>
  ```
  A saída só tem: itens na conta, item na conta (sim/não), `download_state`, `download_finished`, `download_present` (com o tipo), `active`, `cached`, `progress`, nº de arquivos e se o `checkcached` o vê em cache. Nunca chave, URL nem nome de arquivo. Cole a saída aqui. **A regra de "pronto" só muda depois disso** (teste vermelho com o formato real, depois verde).
- Enquanto isso, o log do `/play` já mostra `preparando (conta=… estado=… finished=… present=…)`.
- 🔶 Rodar de novo o teste real do filme depois de reiniciar o addon; HEAD agora é inofensivo.

## Fontes (DNS) — feito em 13/11
- ✅ Log por fonte com a causa real (`comando:DNS_ERROR`, `BLOQUEADO`…), recuperação por DNS sobre HTTPS só nas fontes, testes com resolvedor falso e HTTPS real (Host/SNI/certificado). Medido no Mac do usuário: `ENOTFOUND` → recuperado via Google → Breaking Bad 2x3 com 2 streams.
- ❓ Se aparecer `comando:BLOQUEADO` (403 da Cloudflare), não há o que fazer no addon: não contornamos.
- ❓ Conferir no log depois de reiniciar: `dns: comando1.com recuperado via Google` e `comando:<número>`.

## Frente D — fonte TheRARBG (https://therarbg.com) — ✅ feita 13/11 (medição em `ESTADO.md`)
- Lacunas: 🔶 formatos "Audio #2 / Language : Portuguese" só em fixture; ⛔ não tocado em player.
Pedido de 12/11 recuperado do histórico da sessão antiga (o subagente parou após ~1 min, sem código; a troca de SSD apagou a pasta de trabalho dele).
- 👤 **Fatos medidos pelo usuário:**
  - Busca: `GET https://therarbg.com/get-posts/keywords:<termo codificado>/` → 200 (~137 KB) com links `/post-detail/<id>/<slug>/`. A busca **não** traz magnet: é preciso abrir o detalhe (`href="magnet:?xt=urn:btih:..."`).
  - O site ignora palavras que não casam ("breaking bad dublado" = "breaking bad"): buscar título + temporada/episódio (`src/sources/queries.ts`) e filtrar pelo nome do release.
  - Muito conteúdo PT-BR (slugs `...-dublado-pt-br-<grupo>`), mas depende do título.
  - **Caso real que não pode escapar:** `post-detail/95c9aa/toonshub-the-apothecary-diaries-s03e01-1080p-cr-web-dl-multi-aac2-0-h-264-kusuriya-no-hitorigoto-multi-audio-multi-subs/`. O título diz só "MULTi, Multi-Audio, Multi-Subs", sem marca PT, mas o MediaInfo do detalhe tem na seção "Audio:" a trilha `AAC / stereo / 192 kb/s / POR / Brazil` (junto de polonês, espanhol latino…), e "Subtitles" lista POR.
- **Fazer:**
  1. `src/sources/therarbg.ts` com `origin: 'internacional'`, mesma interface `Source`, usando `getText` de `src/sources/http.ts` (já tem DoH e rótulos de falha); cheerio se ajudar.
  2. Fixtures reais **sanitizadas** e pequenas em `test/fixtures/` (busca + 2–3 detalhes; só links de resultado, bloco do magnet e bloco MediaInfo). Testes: busca, detalhe, magnet/hash, filtros de série, filme e anime.
  3. MediaInfo: POR/Portuguese (com ou sem Brazil/BR) **dentro da seção Audio** = áudio PT; POR só em Subtitles = legenda PT. É **indício da página**, não confirmação: campo opcional em `Release`, ex. `hints?: { audioPt?: boolean; subPt?: boolean; source: 'page-label' }`; `src/rank.ts` combina (áudio PT = nome || indício). Na descrição do stream pode diferenciar ("🇧🇷 Áudio PT (MediaInfo)"); `test/contrato-nuvio.test.ts` continua verde. Spanish/Latin America **não** é português.
  4. No máximo ~4 detalhes por busca, em paralelo, respeitando o `signal` (prazo total de 8 s). Abrir primeiro o que casa obra e episódio (`titleMatches`/`episodeFit` de `src/match.ts`) **e** tem no slug marca PT (dublado, pt-br, ptbr, nacional, legendado) ou multi/multi-audio/multi-subs/dual. Sem detalhe aberto, não entra (não tem magnet).
  5. Testes com o caso real: áudio PT e legenda PT depois do rank; um MULTi sem trilha POR continua escondido.
  6. Registrar em `src/cli.ts`. 🔶 Recomendado atender todos os tipos (Apothecary Diaries via Kitsu é `anime`, via IMDb é `series`).
  7. Medição real com rede, com números (resultados PT após o rank, tempo, detalhes abertos): Breaking Bad S02E03 (tt0903747), The Apothecary Diaries S03E01 (como anime e como série), The Dark Knight (tt0468569) e mais um filme e uma série populares com dublado. Script descartável fora do Git.
  8. Em `ESTADO.md`, seção curta "TheRARBG — frente D" (✅ rede real / 🔶 só fixture).
- **Evolução futura:** a mesma leitura de MediaInfo para Nyaa/anime quando o detalhe tiver esse bloco.
- **Pronto quando:** o caso real aparece como áudio PT, `npm run check` verde e a medição dos 5 títulos está no `ESTADO.md`.

## Frente E — validação HTTP e addon rodando na 7100 — ✅ feita 13/11 (ver `ESTADO.md`); falta o usuário tocar no Nuvio
- 🔶 **Corrigir:** 1ª busca após iniciar perde o Comando (7,5 s na 1ª conexão com DNS recuperado). Ideia: aquecer na partida (resolver o domínio do Comando por DoH e abrir conexão) sem bloquear o `listen`. Teste vermelho antes. Frente pequena para sessão de trabalho.
- Validar por HTTP local (manifest, `/stream`, `/play`) e deixar `npm start` rodando na porta 7100 para o usuário testar no Nuvio. Neste Mac (pós-SSD) nada está rodando na 7100.
- 👤 13/11: início automatizado por `scripts/iniciar.sh`: lê a chave do Chaveiro do macOS (serviço `atlas-simples-torbox`) direto para o ambiente do processo; o agente roda o script sem nunca ver a chave. O usuário guarda a chave uma vez com `security add-generic-password -a "$USER" -s atlas-simples-torbox -w`.
- 👤 13/11: a chave atual do TorBox é temporária e **não será trocada agora** (o usuário troca quando quiser). Ela continua fora do agente: o usuário inicia o addon com `TORBOX_API_KEY=… npm start` no próprio terminal, e o agente valida por HTTP local e pelo log (regra do `CLAUDE.md`: agente não lê nem copia chave).

## Etapa 2 — Título em português
- ❓ Chave gratuita do TMDB (pt-BR) para casar filmes que os sites publicam com nome em português.
- **Pronto quando:** "O Poderoso Chefão" (ou outro filme só com nome PT) é achado no Comando.

## Etapa 3 — Mais fontes brasileiras
- RedeTorrents, BluDV... uma por vez, com teste de fixture e teste real.

## Etapa 4 — Anime
- AnimeTosho/Aniraws; legenda PT para anime.

## Etapa 5 — Legendas
- Rota `/subtitles` (o Nuvio consulta e normaliza por/pt/ptbr). 🔶 Extras enviados pelo cliente não verificados.
