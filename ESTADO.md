# Estado atual (uma página)

**Funciona:** manifest, /stream, busca em paralelo com prazo total de 8 s, cache que se completa em segundo plano, filtro de episódio e de idioma, pacotes de temporada rotulados, ordenação. **Novo (13/11/2026): modo TorBox** — com `TORBOX_API_KEY` o addon resolve o episódio e entrega `url` http `/play/<token>`. 134 testes.

**Fontes:**
- Comando (filmes e séries, português) — API REST do WordPress (`/wp-json/wp/v2/posts`, frente S), que já traz os magnets do post; sem ela, HTML da busca + post. Domínio configurável: `COMANDO_URL`.
- RedeTorrents (`REDETORRENTS_URL`) e **Baixe Torrent** (`BAIXETORRENT_URL`, frente K) — brasileiras, filmes e séries.
- Knaben e ApiBay (filmes/séries), Nyaa e **Aniraws** (anime; Aniraws também série) — internacionais; só aparece o que tiver indicação de português (no Aniraws, as trilhas lidas do arquivo).

## Dois modos (contrato em `test/contrato-nuvio.test.ts`)
| | Sem `TORBOX_API_KEY` | Com `TORBOX_API_KEY` |
|---|---|---|
| Stream | `infoHash` puro (40 hex), sem `url`/`fileIdx`/`filename` | `url` = `http://<host>/play/<token>`, sem `infoHash` |
| Quem acha o episódio | o cliente, no debrid dele (varia por cliente, `docs/ESTUDO-NUVIO.md` §B) | o addon, no TorBox do usuário |
| Busca | só lê | só lê: `checkcached` marca ⚡ / "fora do cache" / "sem o episódio" |

**Variáveis:** `TORBOX_API_KEY` (lida só em `src/cli.ts`; nunca impressa nem gravada) · `ATLAS_PREPARE=1` (deixa baixar na conta o que não está em cache; padrão: não baixa nada) · `ATLAS_PUBLIC_URL` (endereço do addon; padrão: o `Host` da requisição) · `TMDB_API_KEY` (opcional; título pt-BR para as fontes brasileiras; Chaveiro `atlas-simples-tmdb`; só em `src/cli.ts`) · `ATLAS_SECRET_FILE` (padrão `atlas-secret.local.json`, ignorado pelo Git).

**Fluxo do `/play`** (`src/play.ts`): token válido (HMAC, vence em 6 h) → já na conta e pronto? → senão `checkcached` com a lista de arquivos → confirma o episódio **antes** de adicionar → `createtorrent` com `add_only_if_cached=true` → `mylist` → escolhe o arquivo (`src/episode-file.ts`: S02E03 / 2x03, fallback de nome, nunca "o maior" num episódio) → `requestdl` → 302. Erros: 403 token inválido · 410 expirado · 404 episódio fora do pacote · 503 fora do cache (ou preparando, ou 429 com `Retry-After`) · 502 chave recusada / TorBox fora.

## Verificado no teste real (12/11/2026, só o modo torrent)
- Breaking Bad 2x3: 2 streams, ambos pacote da 2ª temporada em português (Comando). Repetição em cache: ~3 ms.
- El Camino (filme): 3 streams em português, 1080p e 720p.
- Primeira consulta: 4,6 a 5,4 s.

## Fontes e DNS (13/11/2026)
- **Causa real no Mac do usuário** (medida, não suposta): o `fetch` do Comando falhava com `TypeError`, `cause.code = ENOTFOUND` (`getaddrinfo`), isto é, o DNS da operadora não resolve o domínio. Agora o log mostra `comando:DNS_ERROR` (e `BLOQUEADO` para 403, `HTTP_503`, `TIMEOUT`, `ECONNREFUSED`…), sempre só o rótulo.
- **Recuperação** (`src/sources/network.ts`, ligada só em `src/sources/http.ts`): se a falha for de DNS (`ENOTFOUND`, `EAI_AGAIN`, `EAI_FAIL`), pergunta ao Google e depois à Cloudflare por DNS sobre HTTPS, aceita só IPv4 público (cache pelo TTL, 30 s a 10 min) e conecta ao IP mantendo URL, Host, SNI e certificado. Se até o nome do resolvedor falhar, usa o IP oficial dele (8.8.8.8 / 1.1.1.1). Linha no log: `dns: <host> recuperado via Google`.
- ✅ **Medido hoje:** `fetch` normal → `ENOTFOUND`; pelo caminho das fontes → recuperado via Google, 184 KB; Breaking Bad 2x3 no Comando → 12 releases, **2 streams** (pacote 720p, áudio PT), 4,5 s.

## TorBox ao vivo — frente B (12/11/2026, com a chave do usuário, só leitura + add só do que está em cache)
- ✅ **Causa do "preparando":** `mylist?bypass_cache=true` devolveu a lista **velha** (249 itens, sem o item recém-criado) por 23 s+ seguidos depois do `createtorrent` ("Found Cached Torrent", 200, `torrent_id` devolvido). No mesmo instante `mylist?bypass_cache=1`, `mylist` sem parâmetro e `mylist?id=<torrent_id>` já traziam o item `cached`, `finished=true`, `present=true`, 29 arquivos. O filme `cbd15c2e…` foi criado na conta às 02:12 pelo nosso `/play` exatamente por esse caminho.
- ✅ **Correção:** depois do add, o `/play` lê o item pelo `torrent_id`; a lista usa `bypass_cache=1`; "pronto" = `download_present === true` (a conta tem 3 itens `expired` com `finished=true, present=false`, que antes contavam como prontos); item expirado é adicionado de novo do cache; `alternative_hashes` também casa.
- ✅ **/play real depois da correção:** filme `cbd15c2e` (já na conta) → 302 em 1,3 s. Game of Thrones 1x2, pacote `3222958d` (em cache, fora da conta, adicionado com `add_only_if_cached`) → **302 em 2,6 s**. Link não seguido nem impresso. ⛔ Não tocado em player.
- ✅ **Pacotes brasileiros que pareciam "sem o episódio"** (nomes reais): `T01E02` e `.rmvb` (GoT 1ª temporada) e pasta "Breaking Bad 2 Temporada" com "3 - Bit by a Dead Bee.mp4". Agora acham o episódio (`src/episode-file.ts`).
- Contas adicionadas na conta do usuário nesta sessão (só do cache): Breaking Bad 1ª–5ª (`8bc586d0`, teste do atraso da lista) e GoT 1ª temporada (`3222958d`, teste do /play).

## Idioma — frente C (12/11/2026)
- ✅ "Dual / Dual Áudio" só conta como áudio PT em fonte **brasileira** (`Source.origin`, hoje só o Comando) ou com marca PT explícita (pt, pt-br, ptbr, por, portuguese, dublado, nacional) **e** sem outro par de idiomas (jap, kor, spa, lat, fre, ger, ita, rus, chi, hin...). Sem origem declarada = internacional. Testes com slugs reais (`dual-audio-jap-eng`, `-spanishlat-eng`, `-kor-eng`). Só com testes; ⛔ não medido quantos releases internacionais sumiram.

## Rede (frente A)
- **Log por busca:** `Breaking Bad 2x3 -> 2/31 completo [metadados:407ms apibay:10 378ms knaben:9 985ms comando:12 4036ms] total 4445ms`. Falha de metadados: `tt…:2:3 -> 0 streams: metadados:TIMEOUT 4012ms (sem título, nada buscado)`. Todas as fontes falhando: `sem resposta: todas as fontes falharam`. Com TorBox: `torbox:⚡n <ms>` ou `torbox:<motivo> <ms>` (antes o erro do checkcached era engolido). O servidor loga só `erro: <RÓTULO>`, nunca a mensagem.
- **Prazo de 8 s dividido:** metadados até 4,5 s (2,5 s + nova tentativa de 1,5 s; 4xx e sem título não repetem), a busca recebe o que sobra (menos 1,5 s reservados para o checkcached quando há TorBox). Falha de metadados nunca é cacheada.
- **DNS sobre HTTPS nos metadados:** só `v3-cinemeta.strem.io` e `anime-kitsu.strem.fun` (lista `hosts` em `network.ts`); `*.torbox.app` recusado sempre.
- **ECONNRESET no IP recuperado:** nova conexão no mesmo IP, depois o outro IP (só GET/HEAD). Log: `rede: <host> ECONNRESET, tentando nova conexão|outro IP`.
- ✅ **Rede real (13/11, este Mac):** Comando por `sourceFetch` (DNS recuperado via Google): **0 resets** em 10 seguidas e 0 em 5 paralelas, repetido 4 vezes antes da correção (40 seguidas, 35 paralelas, inclusive rajada na primeira conexão e conexão ociosa de 3 s a 65 s) e 2 vezes depois (20 / 10). `curl --resolve` nos dois IPs: 200. Metadados: 15/15 ok (10 seguidas, 5 paralelas, 84 ms–1,4 s); o DNS da operadora resolve os dois hosts aqui. Ponta a ponta (BB 2x3, El Camino): 2 e 3 streams, ~4,3 s.
- 🔶 **Só simulado:** o reset (servidor HTTPS local com RST de verdade: o undici não repete sozinho, agora repete), o timeout dos metadados e a recuperação DoH dos metadados. **A causa do `ECONNRESET` do log do usuário não foi reproduzida** (pode ser intermitente da operadora ou do Cloudflare); a correção é defesa, não diagnóstico.

## TheRARBG — frente D (13/11/2026)
- **Fonte** `src/sources/therarbg.ts` (internacional, todos os tipos): duas buscas em paralelo (termo e termo + "dublado": o site não filtra, mas sobe os posts PT-BR para a 1ª página) → até 4 detalhes em paralelo (obra/episódio certos e marca PT > multi-audio > multi > dual; multi-subs só anime) → magnet do detalhe. ✅ `:` no termo quebra a busca (é filtro na URL): removido.
- **MediaInfo/Verifile** do detalhe: POR/Portuguese na seção Audio = áudio PT; nas legendas = legenda PT; espanhol latino não conta. É **indício** (`Release.hints`, `page-label`): o rank soma ao nome e o stream mostra "🇧🇷 Áudio PT (MediaInfo)".
- **Anime pelo Kitsu:** título "Kusuriya no Hitorigoto 3rd Season" agora casa com "Kusuriya no Hitorigoto … S03E01" (`titleMatches`: nome base + mesma temporada).
- ✅ **Rede real, só a fonte TheRARBG** (sem as outras, sem TorBox; tempo da fonte, metadados à parte):

  | Título | PT após rank | Detalhes | Tempo |
  |---|---|---|---|
  | Breaking Bad S02E03 | 0 (nenhum post PT/multi do episódio) | 0 | 0,6 s |
  | Apothecary S03E01, anime (kitsu:50021) | **2** áudio PT (MediaInfo), inclui o caso real `95c9aa` | 4 | 1,0 s |
  | Apothecary S03E01, série (tt26743760) | **2** áudio PT (MediaInfo), inclui `95c9aa` | 4 | 0,9 s |
  | The Dark Knight | 0 (2 multi abertos, trilhas sem POR) | 2 | 0,9 s |
  | Captain America: Brave New World | **3** "Dublado PT-BR" (nome) | 4 | 0,9 s |
  | Wednesday S02E01 | 0 (2 MULTi sem indício) | 2 | 0,9 s |
  | Squid Game S03E01 | **1** áudio PT (MediaInfo); 1 DUAL só com legenda PT, escondido na série | 2 | 1,0 s |
- 🔶 Só fixture: formatos de MediaInfo "Audio #2 / Language : Portuguese" e "Text #n"; aborto pelo `signal`. Sem 403/Cloudflare nas medições. ⛔ Não tocado em player.

## Frente E — validação HTTP (13/11/2026, parte sem chave)
- ✅ **HTTP local, sem TorBox** (porta 7101 temporária, depois parada): manifest ok (`Atlas Simples`, tipos movie/series/anime). Breaking Bad 2x3: **1ª consulta 0 streams em 7,8 s** (log `parcial`: Comando levou 7,5 s na 1ª conexão, com DNS recuperado via Google), **2ª consulta 2 streams PT em 1 ms** (cache). Com o DNS já quente: BB 2x4 2 streams 3,5 s · BB 3x1 2 streams 2,5 s · GoT 1x2 5 streams 3,5 s. Apothecary S03E01 como série (3,1 s) e como anime `kitsu:50021:1` (1,2 s): 2 streams cada, um deles "🇧🇷 Áudio PT (MediaInfo)" (caso `95c9aa`). Dark Knight: 0 de 162 (nenhum PT). Id inexistente: 0 streams com `metadados:SEM_TITULO` no log (vazio nunca esconde motivo).
- ⚠️ **Lacuna nova:** a 1ª busca depois de iniciar perde o Comando (DNS recuperado + conexão fria > prazo). Ver `PENDENTES.md`.
- ✅ **Modo TorBox, rede e conta reais** (13/11, addon na 7100 por `scripts/iniciar.sh`, chave lida do Chaveiro, o agente não a viu): log `Modo TorBox: ligado`. Pedido pelo IP da rede `192.168.1.27`: as `url` saem `http://192.168.1.27:7100/play/<token>`, sem `infoHash`. BB 2x3: 2 streams ⚡ em 5,1 s (desta vez o Comando chegou em 4,2 s), 2ª vez 2 ms. GoT 1x2: 5 streams, 4 ⚡ e 1 "⏳ fora do cache". Apothecary `kitsu:50021:1`: 2 ⚡ "Áudio PT (MediaInfo)". Busca só lê (`checkcached`, `torbox:⚡n` no log). `/play`: HEAD 200 sem agir · token inválido 403 · GET no pacote GoT `3222958d` (já na conta desde 12/11) → **302 em 1,9 s** para o CDN do TorBox, link não seguido nem impresso, log `play 3222958d series 1x2 -> ok`. ⛔ Não tocado em player.
- **Rodando:** addon na 7100 (todas as interfaces), iniciado pela sessão mestre. 🔶 É um processo filho da sessão: se o app do Claude fechar ou o Mac reiniciar, ele para; reinicie com `./scripts/iniciar.sh`.

## Aquecimento da 1ª busca (13/11/2026)
- ✅ **Medido (rede real, processo novo a cada vez):** para o Comando, o DoH (Google) leva ~0,3 s, TCP+TLS ao IP ~0,15 s, a página de busca 0,8–2,5 s (servidor), os posts 0,7–1,4 s em paralelo. O `getaddrinfo` costuma dizer `ENOTFOUND` em 3–90 ms, mas **às vezes leva ~3,1 s** (2 de ~46 consultas frias; cara de reenvio do resolvedor da operadora). Os 7,5 s do Comando na 1ª busca da frente E = `getaddrinfo` lento + DoH + página lenta + posts.
- **Correção:** (1) depois do `listen`, sem esperar, `warmSources` chama `Source.warm` (opcional; só o Comando: HEAD na origem por `sourceFetch`); log `aquecimento: comando 1058ms` ou `aquecimento: comando:DNS_ERROR`. (2) Host recuperado por DoH fica lembrado **30 min desde o último uso** (não só pelo TTL de ~5 min); DoH fora do ar nessa janela → caminho normal. (3) Nas fontes, o DNS do sistema é consultado antes com **limite de 1 s**; lento ou falhando → DoH direto (log `dns: <host> lento (>1000ms), recuperando via DoH`). Metadados e TorBox inalterados.
- ✅ **BB 2x3, 1ª consulta em processo novo (porta 7102, sem TorBox):** sem a correção 9/9 com 2 streams PT, 2,6–6,1 s (a de 6,1 s teve `getaddrinfo` de 3 078 ms; os 0 streams em 7,8 s da frente E não se repetiram hoje). Com aquecimento + janela: 7/7, 2,8–4,8 s. Com tudo: **8/8, 2,4–5,1 s**, inclusive pedindo logo após o `listen`.
- 🔶 **Só simulado:** o limite de 1 s (o `getaddrinfo` lento não apareceu nas 8 partidas finais), a janela de 30 min e o recuo quando o DoH falha. A página de busca do Comando sozinha pode passar de 2,5 s: isso não tem aquecimento que resolva.

## RedeTorrents — frente F1 (13/11/2026)
- **Fonte** `src/sources/redetorrents.ts` (brasileira, filmes e séries, `warm`). ✅ Domínio atual `redestorrents.com` (`redetorrent.com` → 301; `REDETORRENTS_URL` troca). Atrás do Cloudflare, mas **sem 403 nem desafio** em ~30 requisições; DNS da operadora não resolve (recuperado via Google, como o Comando).
- ✅ **Como o site é:** busca em `index.php?busca=` (o `?s=` devolve a home), 20 cards por página com título em português (às vezes "PT / Original"), tipo, selo de áudio; ano no JSON-LD. Magnet **só no post**, uma linha por arquivo com rótulo ("2ª TEMPORADA … DUBLADA DUAL ÁUDIO … 720P / 4.30 GB"). **Post de "2ª Temporada" traz magnets da 1ª à 5ª**: rótulo + `dn` vão no `detail` e o rank descarta as outras. Idioma do rótulo manda sobre o título do post.
- ✅ **Busca dupla em paralelo** (termo e frase entre aspas): "El Camino" solto não traz o filme na 1ª página, entre aspas traz; "Breaking Bad" entre aspas volta vazio. "&" vira "e" ("Deadpool e Wolverine"). Até 5 posts, episódio antes de pacote, card só legendado não é aberto.
- ✅ **Rede real, só a fonte** (aquecida, sem TorBox; PT após o rank · posts abertos · tempo da fonte):

  | Título | PT | Posts | Tempo |
  |---|---|---|---|
  | Breaking Bad S02E03 | **2** pacotes 2ª temp. 720p | 2 | 2,0 s |
  | Game of Thrones S01E02 | **2** pacotes (1ª temp. `3222958d`, 1ª–8ª) | 2 | 1,9 s |
  | The Dark Knight | 0 — no site é "Batman - O Cavaleiro das Trevas" (sem título original no card) | 0 | 0,8 s |
  | El Camino | **3** (1080p, 720p ×2) | 2 | 1,8 s |
  | Oppenheimer | **3** (2160p, 1080p ×2) | 3 | 1,8 s |
  | Deadpool & Wolverine | **4** (2160p, 1080p ×3) | 2 | 1,8 s |
  | Stranger Things S04E01 | **4** pacotes 4ª temp. (Parte 1 e Parte 2) | 2 | 1,9 s |
- ✅ **Ponta a ponta** (porta 7103, sem chave, depois parada): BB 2x3 2 streams (os 2 da RedeTorrents; mesmo hash do Comando) 4,3 s · El Camino 5 (3 RedeTorrents) 3,6 s · Deadpool 12 (4) 3,7 s. `infoHash` 40 hex, sem `url`. Log `aquecimento: redetorrents 527ms`.
- 🔶 Só fixture: rótulo "Legendado" num post "Dual Áudio", selo do card contra o título, aborto pelo `signal`, 403 → `BLOQUEADO`. ⚠️ "Parte 2 4ª Temporada" aparece como pacote para o E01 (não dá para saber os episódios da parte pelo nome). ⛔ Não tocado em player.

## BluDV — frente F2 (13/11/2026): ⛔ bloqueado, sem fonte
- ✅ **Rede real, ~15 requisições, sem navegador, UA do addon:** domínio atual `bludvfilmes2.xyz` (`bludvfilmes.xyz` → 301 para ele; é o mesmo do projeto antigo). **Toda página dá 403 com desafio JS do Cloudflare** ("Just a moment...", `challenge-platform`): home, busca `/?s=breaking+bad` e até `robots.txt`; igual 20 s depois. DNS e TLS ok (~250–600 ms), então não é a operadora.
- ✅ Outros nomes não servem: `bludvfilmes1.xyz` mesmo desafio; `bludv.tv`, `bludvfilmes.tv`, `bludv.com`, `bludvfilmes4k.net` certificado vencido; `bludv.xyz`, `bludv.in`, `bludvfilmes3.xyz`, `bludvfilmes.com` sem DNS; `bludv.net` ECONNRESET. `bludvplay1.xyz` → `bludvplay2.xyz` é outro site (BluDVPlay), fora desta frente.
- Por isso **não há `src/sources/bludv.ts`** nem medição dos 6 títulos: passar do desafio exige navegador (o projeto antigo usava Patchright), e isso não vale aqui. Não deu para ver a busca, o post nem onde fica o magnet. ✅ Conferido depois (13/11, mestre): a **API do WordPress** (`/wp-json/`, `/wp-json/wp/v2/posts?search=`) e os **feeds** (`/feed/`, `?s=…&feed=rss2`) dão o mesmo 403 com desafio. 🔶 Se um dia o desafio sair, o antigo indica WordPress (`/?s=`, `link rel=alternate` para `/wp-json/wp/v2/posts/<id>`) — conferir de novo antes de portar.

## Painel de teste — frente F3 (13/11/2026)
- **`GET /painel`** (página única `src/painel.html`, sem build, sem CDN, CSS/JS inline, CSP só `'self'`, claro/escuro, celular): tipo + id, exemplos (BB 2x3, GoT 1x2, El Camino, Apothecary S03E01 anime e série), streams **exatamente como o Nuvio recebe** (nome e descrição) com selos (🇧🇷/💬, MediaInfo, ⚡/fora do cache/sem o episódio, 📦, resolução, tamanho, seeders, fonte; `infoHash` ou `url /play/…` sem o token), tempo total, últimas buscas (memória da aba).
- **Diagnóstico** (`GET /painel/api/stream/<tipo>/<id>`): mesmo fluxo do `/stream` (`runStream` em `handler.ts`; `handleStream` só repassa os streams) + relatório: título/ano, metadados (ms ou rótulo), cada fonte (nº, ms, rótulo), **fontes que passaram do prazo** (`pending`, novo em `search.ts`), cache, completo/parcial, TorBox ⚡n/rótulo, motivo do vazio e a própria linha do log. O `/stream` não mudou (contrato verde).
- **Conferir o `/play`** (só com TorBox; `GET /painel/api/play/<token>`, `createPlayCheck` em `play.ts`, mesmo `look` do `/play`): token ok/vencido/inválido, na conta (pronta/preparando/expirada/ausente), em cache, **nome e tamanho do arquivo** que seria escolhido e o status que o GET daria. Só `mylist` e `checkcached`: provado por teste que **nunca** chama `createtorrent` nem `requestdl` e nunca devolve link, chave ou segredo. Sem chave: "modo torrent (sem TorBox)" e sem botão.
- ✅ **Real (porta 7105, sem `TORBOX_API_KEY`, depois parada; 7100 intocada):** no navegador do app, BB 2x3 → 2 streams PT (RedeTorrents), 4,1–5,1 s, 6 fontes com tempo; El Camino → 3 streams "parcial" em 7,8 s na 1ª tentativa (Comando passou do prazo) e 5 streams completos em 5,0 s depois de reiniciar; Apothecary `kitsu:50021:1` → 2 "Áudio PT (MediaInfo)" em 4,5 s. `/stream` e a API do painel devolveram os **mesmos** streams (3 títulos). `192.168.1.27:7105/painel` → 200 por `curl` (o navegador do app não abriu o IP da rede). Vista de celular (375 px) conferida.
- ✅ **Mestre, conta real (7100, 13/11):** checagem do `/play` em BB 2x3 → um "em cache, fora da conta" e um "já na conta e pronto", os dois com o arquivo `…/S02E03`/`3 - Bit by a Dead Bee.mp4` e 302; nada adicionado. El Camino ⚡2 em 656 ms. Na 1ª busca o `checkcached` estourou os 2,5 s (`torbox:communication-failed`, lista sem ⚡), na 2ª respondeu. `192.168.1.26:7100/painel` → 200.
- 🔶 **Antes, só simulado:** todo o modo TorBox do painel (⚡ no relatório e a checagem do `/play`) com `test/fake-torbox.ts`; a mestre confere com a conta real. A linha "passou do prazo" só foi vista em teste (nas buscas reais depois de ligá-la todas as fontes responderam no prazo).

## Título PT (TMDB) — frente G (13/11/2026)
- **O que faz:** com `TMDB_API_KEY`, `resolveQuery` (`src/meta.ts`) pede `/3/find/<imdb>?external_source=imdb_id&language=pt-BR` **em paralelo com o Cinemeta** (prazo próprio de 1,5 s), pega o 1º `movie_results.title` (filme) ou `tv_results.name` (série) e põe em `Query.altTitles` se for diferente do original e específico. Chave v3 vai em `api_key=`; token de leitura v4 (JWT `eyJ…`) vai em `Authorization: Bearer` (`tmdbAuth`). Cache em memória de 24 h; falha lembrada 5 min (TMDB fora não atrasa toda consulta). Falha, atraso ou 401: segue só com o título original e loga `tmdb:<RÓTULO> tt… <ms>ms` (sem URL e sem chave). O painel mostra `altTitles` no relatório.
- **Fontes:** Comando (`searchWith`, novo) e RedeTorrents buscam também por cada título PT, em paralelo, com o mesmo `signal` (prazo de 8 s). Batman: Comando faz 2 buscas, RedeTorrents 4 (termo e frase de cada título). As internacionais não mudam.
- **Casar (`matchesWork` em `src/match.ts`, usado por `rank`, Comando e RedeTorrents):** título original como antes; título PT só se **o nome do release começar por ele**, se ele tiver **2+ palavras e 8+ letras** (título genérico como "Ela", "Nós", "Corra!" é descartado já no `meta.ts`) e, em filme, se um ano escrito no nome estiver a ±1 do pedido. O Comando continua exigindo o ano exato do post quando há ano ("O Cavaleiro das Trevas Ressurge (2012)" não entra para o de 2008).
- 🔶 **Anime/Kitsu fica de fora (decisão da frente):** o id do Kitsu não é IMDb, as fontes brasileiras não atendem anime e o Nyaa usa o nome romanizado.
- **Chave:** só `process.env.TMDB_API_KEY`, lida em `src/cli.ts` (`setTmdb`); a partida diz `Título PT (TMDB): ligado/desligado`. `scripts/iniciar.sh` lê do Chaveiro o serviço `atlas-simples-tmdb`; **opcional**: sem ela avisa uma linha e segue.
- ✅ **Simulado (`test/titulo-pt.test.ts`, 14 testes, vermelho antes → verde):** Batman tt0468569 sai com `altTitles: ['Batman: O Cavaleiro das Trevas']`; URL do `/find` certa; v3 × v4 (v4 fora da URL); série por `tv_results`; 401 e lentidão → título original + `tmdb:HTTP_401` / `tmdb:TIMEOUT` em < 0,5 s, chave fora do log; cache (2ª consulta não chama o TMDB); sem chave e kitsu não chamam; casar: post PT casa, sem `altTitles` não casa (o bug), "Coringa e Batman: …" e "Ela …" não casam, continuação de 2012 fica fora; Comando e RedeTorrents buscam pelos dois títulos e o release passa no rank.
- ✅ **Rede real, sem TMDB (a chave não está no Chaveiro; não foi pedida):** `PORT=7106 ./scripts/iniciar.sh` (7100 intocada) avisou `Sem chave do TMDB no Chaveiro…` e subiu com `Título PT (TMDB): desligado`. Sem regressão: BB 2x3 **2 streams** em 4,9 s (igual a antes); Dark Knight 0 de 162 (igual a antes, sem título PT). Processo parado. Depois, Comando e RedeTorrents chamados direto com `altTitles` **dado à mão** ("Batman: O Cavaleiro das Trevas"): Comando 1 release PT 1080p "Dublado" em 3,9 s, RedeTorrents 1 release PT 720p em 1,3 s, os dois passam no rank.
- ✅ ~~Não testado: a chamada real ao TMDB~~ → resolvido: chave no Chaveiro e conferido na 7100 (linha abaixo).

- ✅ **Real com a chave (mestre, 7100, 13/11):** TMDB devolveu "Batman: O Cavaleiro das Trevas" para tt0468569 → **2 streams dublados (Comando + RedeTorrents), ⚡2, 4,8 s** (antes 0). Sem regressão: Breaking Bad 2x3 2 streams 4,7 s; El Camino 5 streams 5,4 s (alt "El Camino: A Breaking Bad Film"). Metadados ~0,5–0,6 s com o TMDB em paralelo; nenhum `tmdb:` de erro no log.

## Chave de acesso — frente H (13/11/2026)
- **O que faz:** o addon só responde em `http://<host>:<porta>/<chave>/…` (`manifest.json`, `stream`, `play`, `painel`). Sem chave, chave errada, chave pela metade ou rota desconhecida: **404 genérico** `{"error":"não encontrado"}`, igual para todos, sem dizer o motivo. Comparação em tempo constante (`stripAccessKey` em `src/access.ts`: `timingSafeEqual` dos SHA-256, então tamanho diferente custa o mesmo). 👤 `/health` fica **aberto** (só `ok` e versão).
- **Chave:** 👤 gerada sozinha na 1ª partida (32 bytes, base64url, 43 caracteres) em `atlas-acesso.local.json` (modo 600, `*.local.json` no `.gitignore`; outro arquivo com `ATLAS_ACCESS_FILE`). Trocar = apagar o arquivo e reiniciar (aí reinstalar no Nuvio). Arquivo estragado: erro claro sem mostrar o conteúdo.
- 👤 **Endereço antigo cortado já** (sem transição). O `cli` sempre passa a chave; só os testes antigos criam o app sem ela.
- **Tokens do `/play`:** saem com o prefixo (`…/<chave>/play/<token>`). O mesmo token sem o prefixo dá 404. Links `/play` antigos (sem prefixo) **deixam de valer**: o Nuvio pede streams de novo e recebe os novos. O HMAC não mudou.
- **Painel:** `…/<chave>/painel`; as chamadas da página passaram a ser relativas (`painel/api/…`), então ficam debaixo da chave. A página não contém a chave e mostra o `/play` como `origem/play/…`.
- **Log e terminal:** a partida diz só `http://127.0.0.1:<porta>/<chave>/manifest.json (link completo: npm run endereco)`. `npm run endereco` (`scripts/endereco.ts`) imprime os links completos (127.0.0.1, cada IP da rede e o painel). `scripts/iniciar.sh` imprime os links **só se a saída for um terminal** (`[ -t 1 ]`); em segundo plano/log, só a dica.
- ✅ **Testes (`test/acesso.test.ts`, 12; contrato `test/contrato-nuvio.test.ts` +2 por HTTP, um por modo):** sem chave e 5 chaves erradas × 6 rotas × GET/HEAD → 404 com o mesmo corpo e **nenhuma** chamada ao TorBox; `/<chave>`, `/<chave>/`, `/<chave>/nada` → 404; `/health` aberto; chave certa no modo torrent → `infoHash` puro como antes; no modo TorBox → `url` com `/<chave>/play/`, GET → 302 e só então `createtorrent`; o mesmo token sem prefixo → 404 sem agir; **HEAD com chave não chama o TorBox**; painel e API debaixo da chave, sem `fetch` absoluto; log sem a chave (nem pedaço). 233 testes verdes.
- ✅ **Real (`PORT=7107 ./scripts/iniciar.sh`, TorBox e TMDB ligados, depois parado; 7100 intocada), por `curl`:** `/health` 200; `manifest` sem chave 404, chave errada 404, com chave 200 (127.0.0.1 e `192.168.1.26`), sem chave pelo IP da rede 404; `stream` sem chave 404, com chave BB 2x3 **2 streams, os 2 com `/<chave>/play/`**, ⚡2, 5,0 s; `painel` sem chave 404, com chave 200 (16 KB) e `api/info` 200; `play` HEAD sem chave 404, HEAD com chave 200, mesmo token sem chave HEAD/GET 404; `painel/api/play` com chave 200, sem 404. A chave apareceu **0 vezes** no log. `npm run endereco` imprimiu os 3 links.
- ⛔ **Não testado:** GET do `/play` com a conta real (não precisava adicionar nada; o 302 está nos testes simulados); o painel aberto num navegador com a chave (só `curl`); o ramo "terminal de verdade" do `iniciar.sh` (rodou em segundo plano, que imprimiu só a dica); a reinstalação no Nuvio do Windows (é do usuário).

## Anime — frente I (13/11/2026, branch `claude/frente-anime-ad9a24`)
- **Fonte nova** `src/sources/aniraws.ts` (internacional, `anime` e `series`): API pública JSON `https://aniraws.org/api/v1/feed` (só leitura, sem chave, documentada em `/api-faq`). Cada item traz **as trilhas de áudio e de legenda lidas do arquivo** (`audio: ["JPN","POR","PT-BR",…]`): POR/PT-BR vira indício de página (`hints`, como o MediaInfo do TheRARBG; o stream diz "🇧🇷 Áudio PT (MediaInfo)" ou "💬 Legenda PT (MediaInfo)"). ES-419, "Dual-Audio" e "Multi-Subs" sem trilha POR não contam. Item ainda não processado (`audio: null`) não ganha indício.
- **Consultas** (em paralelo, ~0,1–0,6 s): termo `(nome1|nome2)` (título e apelidos do Kitsu sem a temporada, normalizados) com `audio=PT-BR` e `audio=POR` (sem filtro de episódio, pega pacotes; a API recusa parâmetro repetido) e, só para anime, `subtitles=POR` e `subtitles=PT-BR` com `episode_number` (sem o filtro, as 100 primeiras são de outros episódios). Série pelo IMDb: só as de áudio. Uma consulta falhando não derruba as outras.
- **Casar anime** (`src/match.ts`, `src/meta.ts`): o Kitsu dá `aliases`; até 3 latinos e específicos vão em `Query.aliases` e casam como o título (o ToonsHub só usa o nome em inglês: o caso real `a9c4e8` no Aniraws é "[ToonsHub] The Apothecary Diaries S03E01 … (Multi-Audio, Multi-Subs)"). "X: Season 2 - Subtítulo" (Solo Leveling) agora vira nome base + temporada; `×` vira `x` (SPY×FAMILY) e apóstrofo some. **Bug achado na medição:** "Kaiju No 8 **S04E01** … (Kaijuu 8-gou 2nd Season)" aparecia para a 2ª temporada E01 e é um especial (o ToonsHub chama o mesmo de S00E04): marca SxxEyy de outra temporada agora tira o release (teste vermelho → verde).
- **Fontes descartadas (GET simples, 13/11):** AnimeTosho responde (200, sem desafio, 1,4–7,5 s), mas a busca HTML não mostra idioma de áudio (é espelho do Nyaa) e o feed JSON/RSS dá 403 "Feed disabled": nada a ganhar. TokyoTosho e SubsPlease respondem, mas não marcam áudio (SubsPlease é só legenda em inglês). AniDex sem resposta. bt4g: 403 com desafio do Cloudflare (fora).
- 👤 **Decisão:** legenda PT de anime **entra** nesta frente (o usuário escolheu "áudio + legenda PT"; eu recomendei só áudio).
- ✅ **Rede real, cada fonte sozinha** (sem TorBox; áudio PT / só legenda PT depois do rank, episódio certo):

  | Anime (Kitsu, E01) | Antes: todas as fontes | Aniraws | Aniraws: tempo |
  |---|---|---|---|
  | Apothecary S3 `kitsu:50021` | 2 áudio (TheRARBG) / 0 | 2 áudio (os mesmos, inclui `a9c4e8`) / 10 | 0,2 s |
  | Dandadan 2nd `kitsu:49425` | 0 / 0 | **3** áudio (2 pacotes S02) / 9 | 0,5 s |
  | Solo Leveling S2 `kitsu:48671` | 0 / 0 | **2** áudio / 10 | 0,4 s |
  | Kaiju No. 8 2nd `kitsu:48994` | 0 / 1 (o S04E01 errado) | **2** áudio / 9 (antes da correção do S04E01) | 0,4 s |
  | Frieren 2nd `kitsu:49240` | 2 pacotes (TheRARBG) / 0 | 3 (1 episódio + 2 pacotes, 1 igual ao TheRARBG) / 9 | 0,6 s |
  | SPY×FAMILY S3 `kitsu:48939` | 0 / 0 | 0 (só "DUAL" jpn+eng) / 12 | 0,4 s |

  Somando sem repetir: **áudio PT no episódio certo 4 → 13 releases; animes com algum áudio PT 2 → 5 de 6.** Nyaa, Knaben e ApiBay: 0 áudio PT em todos (antes e depois).
- ✅ **Ponta a ponta** (`PORT=7108 ./scripts/iniciar.sh`, TorBox e TMDB ligados pelo Chaveiro, chave de acesso no caminho; depois parado, 7100 intocada; chave 0 vezes no log): os 6 animes deram 12/12/12/9/12/12 streams (2/3/2/2/4/0 com áudio PT, o resto legenda PT), 0,8–2,2 s, `aniraws` 78–413 ms no log; todos com `url` `/<chave>/play/…`, ⚡6–12 no `checkcached` (só leitura). Apothecary como série `tt26743760:3:1`: 2 áudio PT, 3,8 s. Sem regressão: Breaking Bad 2x3 2 streams, 4,2 s (`aniraws:0 269ms`).
- 🔶 **Só simulado (fixtures reais reduzidas em `test/fixtures/aniraws-*.json`):** 503/403 de uma consulta, resposta que não é lista, item pendente, ES-419 sozinho, magnet de outro hash, aborto pelo `signal`. ⛔ Não tocado em player nem conferido no Nuvio; não foi chamado `/play` GET.
- ⚠️ **Lacunas:** o catálogo do Aniraws é recente (One Piece: 2 itens com áudio PT; `episode_number` absoluto não achou o 1100). A legenda PT ocupa as vagas que sobram (máx. 12 streams), então anime sem dublagem mostra 9–12 legendados. "(MediaInfo)" no rótulo também vale para o Aniraws (trilhas lidas do arquivo, não do nome). O Kitsu é a única origem dos apelidos (sem chamada nova).

- ✅ **Mestre, 7100 com chave de acesso (13/11):** Apothecary `kitsu:50021:1` → 12 streams em 1,8 s, 2 com áudio PT no topo (ToonsHub `a9c4e8` e VARYG `87b745`) e 10 com legenda PT, todos da Aniraws. Sem regressão: BB 2x3 2 PT 5,3 s · Batman 2 PT 6,0 s. 🔶 O `95c9aa` (TheRARBG MediaInfo) não apareceu nesta rodada (TheRARBG trouxe 4).

## Legendas — frente J (13/11/2026, branch `claude/frente-legendas-791482`)
- **Rota** `/<chave>/subtitles/<tipo>/<id>.json` e `/<chave>/subtitles/<tipo>/<id>/<extras>.json` (`videoHash`, `videoSize`, `filename`, como o Nuvio Android manda). O manifest declara `resources: ['stream', 'subtitles']` para os mesmos tipos (`movie`, `series`, `anime`) e prefixos (`tt`, `kitsu`). Código: `src/subtitles.ts`; rota em `server.ts`; ligado em `cli.ts`.
- 👤 **Provedor:** addon público **OpenSubtitles v3 do Stremio** (`opensubtitles-v3.strem.io`), sem chave nem conta. Medido (13/11, GET simples): 200 sem Cloudflare, 0,3–1,7 s; BB 2x3 5 pt-BR + 8 pt; Batman 6 + 6; Um Sonho de Liberdade 4 + 3; One Piece 1x1 2 pt-BR; Apothecary T3 nada. Descartados: OpenSubtitles.com REST (precisa de conta + chave e tem cota diária de download) e SubDL (site com desafio do Cloudflare, API só com chave).
- 👤 **Anime entra:** `kitsu:<id>:<ep>` vira `tt…:<temporada>:<ep>` pelo meta do Kitsu (`imdb_id`, `imdbSeason`, `imdbEpisode` de cada vídeo; filme de anime pelo `imdb_id` da obra). Sem IMDb no Kitsu: lista vazia.
- **URL direta do provedor, sem proxy:** o `.srt` de `subs5.strem.io` vem com `Access-Control-Allow-Origin: *`, `application/x-subrip` e já recodificado para **UTF-8** (`subencoding-stremio-utf8`). É o mesmo formato que o próprio OpenSubtitles v3 entrega a todos os clientes Stremio/Nuvio; proxy só somaria latência e um ponto de falha.
- **Comportamento:** só português; `lang` `pob` (pt-BR; Nuvio Android e NuvioOS leem `pob` como pt-BR) antes de `por` (pt). Dentro do idioma: casamento por hash do arquivo (`m=h`) > nome parecido com o `filename` (grupo do release vale 5, fonte/resolução 2) > ordem do provedor. Série: legenda que o provedor diz ser de outro episódio fica de fora. Máx. 20. Ao provedor vão só `videoHash` e `videoSize` (o que ele usa para achar a legenda do arquivo); o `filename` fica no addon, só para ordenar. Prazo 5 s; cache em memória 6 h (só resposta boa; falha não é guardada). Falha = lista vazia + `legendas:<RÓTULO> <id> <ms>ms` (`HTTP_503`, `BLOQUEADO`, `TIMEOUT`…), nunca URL. DNS: recuperação por DoH só para `opensubtitles-v3.strem.io` (lista própria em `subtitles.ts`); o Kitsu usa o fetch dos metadados.
- ✅ **Rede real** (`PORT=7109 ./scripts/iniciar.sh`, chave de acesso no caminho; depois parado, 7100 intocada; chave 0 vezes no log): manifest com `subtitles`; sem chave 404. BB 2x3 → 13 (5 pt-BR + 8 pt), 1ª `pob`, `.srt` baixado em UTF-8 com CORS `*` e texto em português ("É um plano arriscado, Sr. White."). Batman `tt0468569` → 12 (6 + 6); com `videoHash`+`videoSize`+`filename` (1080p BluRay) → 11, a 1ª passou a ser "The Dark Knight 2008.srt". One Piece `kitsu:12:1` → 2 pt-BR (1,2 s, com o Kitsu). Apothecary `kitsu:50021:1` → 0 (o provedor não tem). 2ª chamada do BB: `(cache)` 0 ms. Sem regressão: BB 2x3 `/stream` 200 em 5,0 s.
- 🔶 **Só simulado** (`test/legendas.test.ts`, `test/contrato-nuvio.test.ts`): 503/403/prazo estourado, `m=h` (hash) — no real o hash era inventado e não houve casamento, então a ordem por hash não foi vista ao vivo —, legenda de outro episódio, `lang` `pt-BR`/`pt` vindos do provedor.
- ⛔ **Não conferido:** legenda aparecendo e tocando no Nuvio para Windows (o usuário reinstala o addon para o Nuvio ler o manifest novo); se o Nuvio para Windows manda os extras.

- ✅ **Mestre, 7100 (rede do trabalho, 13/11):** manifest com `stream` + `subtitles`; sem chave 404. BB 2x3 13 legendas (5 pt-BR) 352 ms · Batman 12 (6 pt-BR) 96 ms, `.srt` aberto em UTF-8 com acentos certos · Apothecary `kitsu:50021:1` 0 (o provedor não tem PT). Streams sem mudança (BB 2 PT). Chave fora do log.

## Baixe Torrent — frente K (13/11/2026, branch `claude/frente-fonte-br-843e5d`)
- 👤 **Escolha do usuário** (13/11): Baixe Torrent, entre as candidatas medidas (recomendação era nenhuma; ver `PENDENTES.md`).
- **Levantamento** (GET simples pelo caminho das fontes, DoH quando o DNS da operadora falha; sem navegador):
  | Site | Acesso | Por que entra/sai |
  |---|---|---|
  | HDRTorrents `hdrtorrents.net` | ✅ 200 | mesmo molde e mesmos hashes da RedeTorrents: 18 PT, **0 novos** |
  | Torrent dos Filmes `torrentdosfilmes-v2.xyz` | ✅ 200 (só o beacon `challenge-platform`, sem desafio) | 21 PT, **0 novos**, ~3 s |
  | **Baixe Torrent** `www.baixetorrent.org` | ✅ 200 | **6 novos** (abaixo); `torrentsfilmehds.org` é espelho (mesmos posts/hashes) |
  | Starck `starckfilmes-v30.com` | ✅ 200 | magnet do post atrás do encurtador `filmedl.com` (só a home tem magnet): fora |
  | Vaqueiro `vaqueirofilmes.com` | ✅ 200 | post sem magnet no HTML: fora |
  | Apache `apachetorrents.com` | ✅ 200 | busca `?s=` não lista resultado no HTML: fora |
  | BluDVPlay `bludvplay2.xyz` | ⛔ 403 desafio JS | fora |
  | lapumia, ondebaixa, torrentfilmes.vip, wolverdon, comandotorrents.org | ⛔ sem rota/DNS/certificado | fora |
- **Como o site é:** WordPress com tema próprio; ~700 KB por página (CSS embutido; `<noscript>` "JavaScript necessário" é só aviso, o HTML vem completo). Busca `?s=` → `article.movie-card` (título PT + ano real no selo; **o ano no endereço é o da publicação**). Post: `h1` (nome PT + ano), "Título original: X", magnets com rótulo no `h3` anterior ou no próprio botão ("🧲 S01/S08.1080p | 74.6 GB | Dual Áudio"); hash às vezes em base32; `dn` vazio. Parágrafo de SEO escondido (`font-size: 0`) ignorado.
- **Fonte** `src/sources/baixetorrent.ts` (brasileira, filmes e séries, `warm`, `BAIXETORRENT_URL`): busca pelo título e por cada título PT em paralelo; até 4 posts; "S01/S08" vira "S01-S08" (senão o rank leria só a 1ª temporada); título do release com o original na frente quando o nome PT difere (casa sem o TMDB); post cujo "Título original" tem palavra a mais (derivado "Stranger Things: Tales from ’85") fica de fora.
- ✅ **Rede real, só a fonte** (PT após o rank · hashes novos em relação a Comando + RedeTorrents · tempo):
  | Título | PT | Novos | Tempo |
  |---|---|---|---|
  | Breaking Bad S02E03 | 2 pacotes 2ª temp. 1080p | **1** (MKV 9 GB) | 1,7 s |
  | Game of Thrones S01E02 | 6 pacotes 1ª–8ª 1080p (35–109 GB) | **5** | 1,6 s |
  | The Dark Knight (com o título PT) | 0 — o site não tem | 0 | 1,1 s |
  | El Camino | 1 (1080p) | 0 | 1,6 s |
  | Oppenheimer | 0 — o site não tem | 0 | 1,1 s |
  | Deadpool & Wolverine | 3 (2160p, 1080p ×2) | 0 | 2,1 s |
  | Stranger Things S04E01 | 2 pacotes (Parte 1 e 2) | 0 | 2,3 s |
- ✅ **Ponta a ponta** (`PORT=7110 ./scripts/iniciar.sh`, TorBox e TMDB ligados, depois parado; 7100 intocada): log `aquecimento: baixetorrent 615ms`. BB 2x3 3 streams (1 Baixe Torrent) 4,7 s · GoT 1x2 10 (5 Baixe Torrent, ⚡ em cache) 4,2 s · Deadpool 12 (3) 5,1 s · El Camino 5 (0: o hash dele já vem da RedeTorrents) 5,5 s · Batman 2 5,0 s. Todos `url` `/play`, sem `infoHash`. Nenhum `/play` chamado.
- 🔶 **Só fixture** (`test/baixetorrent.test.ts`, 20 testes): rótulo "Legendado", card de outro domínio, uma busca falhar, aborto pelo `signal`, 403 → `BLOQUEADO`, derivado fora. ⛔ Não tocado em player. ⚠️ Pacotes de série completa são enormes (até 109 GB); com TorBox e cache, o `/play` escolhe o episódio.

- ✅ **Mestre, 7100 (13/11 ~21h30):** BB 2x3 3 streams (+1 Baixe Torrent) 5,6 s · GoT 1x2 10 streams (+5 Baixe Torrent) **7,8 s** · Batman 2 · El Camino 5; tudo completo, Baixe Torrent 1,1–1,7 s. 🔶 GoT ficou perto do prazo de 8 s (o total é das 8 fontes + TorBox): observar; se passar, o que atrasar vai para o cache.

## Frente L — aquecer a Baixe Torrent + anime nas brasileiras (13/11/2026, branch `claude/frente-l-aquecer-anime-br-e15276`)
- **Aquecimento:** o `warm` da Baixe Torrent já vinha da frente K; agora tem teste de verdade (`test/aquecimento-baixetorrent.test.ts`: servidor HTTP local, a partida aquece a lista com ela, 1 HEAD, conexão recusada → `ECONNREFUSED` e 403 → `BLOQUEADO` sem lançar; sem o `warm`, 3 de 4 falham).
  - ✅ Medido nesta rede: 1ª busca GoT 1x2 após a partida, 5 + 5 processos novos na 7111, sem chaves. Total de 2,7–5,1 s antes e 2,6–3,4 s depois, sempre 10 streams. Baixe Torrent: 1,46–1,70 s antes e 1,61–1,84 s depois (com a busca chegando junto com o HEAD).
  - Só a fonte, com o aquecimento já concluído: mediana de ~1,9 s para ~1,6 s.
  - 🔶 Aqui o DNS resolve a Baixe Torrent direto (0 DoH), então o ganho é pequeno. Onde o DNS da operadora falhar para ela, o aquecimento poupa o DoH, como no Comando.
- **Anime nas brasileiras:** medição em `docs/MEDICAO-ANIME-BR.md` (9 títulos).
  - 👤 Decisão: ligar com 4 correções.
  - Código: `Query.asImdb` (`meta.ts`: o Kitsu informa `imdb_id` + `imdbSeason`/`imdbEpisode`; vira consulta Cinemeta + pt-BR do TMDB, com o romaji em `aliases` e, nos filmes, o ano do Kitsu).
  - `Source.animeViaImdb` (Comando, RedeTorrents, Baixe Torrent) e `Release.via = 'imdb'`: o rank, o checkcached e o token do `/play` usam a temporada e o episódio do IMDb.
  - `match.ts` `derivedWork`: LEGO/Shippuden/Boruto/Next Generations; "A Série"/"Live Action" só com ano bem posterior.
  - Baixe Torrent: original sem letra latina passa.
  - RedeTorrents: abre o card sem temporada; o rótulo do magnet decide.
  - ✅ Real: 0 falso positivo nos 9 títulos. Ganharam dublado brasileiro: One Piece (East Blue), Shippuden 2ª, Naruto 1ª, Frieren, Solo Leveling 2ª, Demon Slayer 1ª e Chihiro.
  - ✅ Ponta a ponta na 7112 (TorBox + TMDB): de 3,3 a 6,4 s, tudo completo, chave 0 vez no log.
  - ✅ Sem regressão (`main` × branch): BB, GoT, Batman, El Camino, Deadpool e Stranger Things com a mesma contagem. One Piece pelo IMDb 5 → 2 e Naruto 6 → 4 (saíram os derivados).
  - ⚠️ Falta: tocar no Nuvio. Metadados de anime ficam de 0,7 a 2,0 s (agora Kitsu, depois Cinemeta + TMDB em sequência). Nas fontes internacionais, anime sem temporada ainda aceita episódio de outra temporada (frente I, não mexida).

- ✅ **Mestre, 7100 (14/11 ~00h30):** frente L no `main`; aquecimento Baixe Torrent 652 ms na partida. Frieren `kitsu:46474:1` 12 streams 4,1 s (RedeTorrents 191 e Baixe Torrent 1 entraram) · One Piece `kitsu:12:1` 12 em 3,8 s · GoT 1x2 10 em 5,6 s · Chihiro (IMDb) 1 em 4,5 s; tudo completo, chave 0 vez no log.

## Frente M — temporada do anime nas fontes internacionais (14/11/2026, branch `claude/frente-m-anime-temporada-9f6dd3`)
- **Problema (achado na frente L):** o anime do Kitsu vem sem temporada. Nas internacionais, "One Piece S30E01" entrava para o ep 1 e "Naruto Shippuden (Season 1)" para o ep 33.
- **Correção:** `match.ts`, nas funções `animeSeasonFit` (chamada pelo `episodeFit`) e `numberedByImdb`, mais o `rank.ts`. Com `Query.asImdb`:
  - temporada explícita no release tem de bater com a do IMDb ou a do título do Kitsu;
  - na temporada do IMDb, vale o episódio do IMDb (AoT Part 2 ep 1 = S04E17; Mushoku II Part 2 ep 1 = S02E13), e o candidato ganha `via: 'imdb'` para o `/play` procurar esse arquivo;
  - "S2 - 01" é temporada + número, não intervalo; "The Final Season 60" é episódio;
  - sem marca de temporada, ou sem `asImdb`, nada muda.
- **Obra derivada** (`derivedWork`): "heroines" e, só em anime, arco "-hen" fora dos nomes pedidos (Katanakaji no Sato-hen, Gyojin Tou-hen…).
- ✅ **Medido com rede real** (`docs/MEDICAO-ANIME-TEMPORADA.md`): 18 consultas Kitsu, os 9 títulos da frente L e mais AoT Final Season (Part 1 e 2), Mushoku Tensei S2 (Part 1 e 2), Apotecária 2ª/3ª, Jujutsu S2, One Piece 1000 e Shippuden 200.
  - Sobre os mesmos releases: cerca de 180 errados saíram, **0 certo saiu** e 4 certos entraram (Mushoku Part 2 S02E13).
  - A 1ª versão tirava 3 certos ("S2 - 01" ×2 e "Final Season 60"); viraram teste e voltaram.
- ✅ **Sem regressão:** A/B `main` × branch com todas as fontes. BB 2x3 3, GoT 1x2 10, El Camino 5 e Stranger Things 4x1 8: mesma contagem.
- ✅ **Ponta a ponta na 7115** (TorBox + TMDB, parada no fim; a 7100 não foi tocada): One Piece 6 streams em 4,0 s, Shippuden 33 2 (só a 2ª temporada dublada) em 3,8 s, Jujutsu 12 em 3,0 s, Mushoku Part 2 9 em 3,1 s (os S02E13 ⚡ com arquivo achado; ⚡ 4 → 6), BB 3 em 5,6 s e El Camino 5 em 4,6 s. A chave apareceu 0 vez no log.
- ⚠️ **Sobra (registrado, não corrigido):**
  - arco com nome em inglês ("Mugen Train Arc - 01"…; no Demon Slayer ep 1 ocupa 9 dos 12, todos legendados);
  - "One Piece - Barto no Himitsu no Heya - 01" e "Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen - 01";
  - pacote de anime sem SxxEyy segue com o número do Kitsu no `/play`;
  - não tocado no Nuvio.

- ✅ **Mestre, 7100 (14/11 ~01h):** frente M no `main`. One Piece `kitsu:12:1` 12 → 6 (sem S30E01/S23E01) · Shippuden `kitsu:1555:33` 2 · Frieren 12 (só S01E01; "parcial" 7,5 s, o resto vai ao cache) · BB 2x3 3 · GoT 1x2 10 (sem regressão); chave 0 vez no log.

## Frente N — instância de TESTE para o simulador do NuvioOS (14/11/2026, branch `claude/frente-n-modo-teste-d37d2f`)
- `npm run teste-nuvio` → **`http://127.0.0.1:7120/teste/manifest.json`** ("Atlas Simples (TESTE)", id `org.atlas.simples.teste`). Busca e metadados reais; **TorBox falso** (`src/teste/torbox-falso.ts`, ~2/3 ⚡ fixo por hash, arquivos inventados do release); o GET do `/play` passa pelo `play.ts` de verdade e dá 302 para um **MP4 H.264 local** (`scripts/video-teste.swift`, AVFoundation do macOS, sem ffmpeg nem download) com obra / temporada×episódio / arquivo escolhido na tela. Log por pedido em `teste-nuvio.log`. Tudo em `docs/TESTE-NUVIO.md`.
- Travas com teste (`test/teste-nuvio.test.ts`, 12 testes): recusa `TORBOX_API_KEY` no ambiente; só 127.0.0.1; nunca 7100; não lê Chaveiro, TMDB nem os `*.local.json` da real.
- ✅ **Conferido na 7120 por `curl`** (rede real): manifest ok · BB `tt0903747:2:3` 3 streams (2 ⚡) 6,3 s na 1ª ("parcial": o Comando chegou depois, já conhecido) · Apotecária `kitsu:50021:1` 12 (10 ⚡) 3,2 s · Chihiro `tt0245429` 1 (1 ⚡) 2,6 s, sem TMDB · `/play` HEAD 200 sem agir, GET 302 → `/teste/video/<n>.mp4` em ~0,4 s (gera o vídeo) · `Range: bytes=0-1` → 206 · fora do cache 503 · token inválido 403 · sem `/teste/` 404 · `/subtitles` BB com extras 13 legendas, Chihiro 1.
- ✅ **Vídeo válido** (`video-teste --probe`, AVFoundation no lugar do ffprobe): `avc1` 1280×720, 20 s, `playable=true`; miniatura conferida (texto legível, acentos ok).
- ⛔ Não tocado no simulador (a mestre manda o NuvioOS tocar). O que o teste não prova: `docs/TESTE-NUVIO.md`.

- ✅ **Mestre (14/11 ~02h30):** frente N no `main`; 7120 religada pelo `main` (`env -u TORBOX_API_KEY -u TMDB_API_KEY npm run teste-nuvio`) e conferida por curl: BB 2x3 3 (2 ⚡) · kitsu:50021 12 · Chihiro 1 · `/play` HEAD 200, GET 302 → vídeo 206 · legendas BB 13. NuvioOS avisado (mestre "Mestre 10 · Mac novo e F4 parte C"); o relatório dele volta para a mestre daqui.

- ✅ **Simulador do NuvioOS (14/11 ~02h30, tvOS 27.2, sem conta, sem Debrid), cruzado com `teste-nuvio.log`:**
  - os 3 títulos **tocaram** pela 7120, cada um no episódio certo: BB 2x3 → `S02E03.mkv` do pacote; Apotecária `kitsu:50021:1` (3ª temporada no Kitsu) → `S03E01`; Chihiro → o filme;
  - o ATS deixou passar o http em 127.0.0.1 sem exceção;
  - o Nuvio pede anime como `series/kitsu:…` (o addon trata igual), **não manda HEAD** (só GET, duas vezes seguidas) e não manda `videoHash`/`filename` nas legendas;
  - legenda PT: BB 13 · Chihiro 1 pt-BR (ligou sozinha) · Apotecária S3E1 **0** (nem o OpenSubtitles de fábrica tinha PT: falta no provedor, não é bug do addon);
  - o "9,7 GB" na lista é conversão do app (anotado lá), não do addon.

## Bateria de busca — frente O (14/11/2026, branch `claude/frente-o-bateria-busca-ed356d`; `docs/BATERIA.md`)
- `npm run bateria`: sobe instância própria na **7121** (nunca 7100/7120, nunca `ATLAS_PREPARE`), roda `bateria/titulos.json` (57 títulos) pelo painel (`runStream`, TorBox **só** `checkcached`), para a instância e grava `bateria/rodadas/<data>.json` + `.md` e `bateria/ULTIMA.md`, comparando com a rodada anterior (✅/⚠️/↔️/⛔) e listando "o que melhorar" por peso. Código: `src/bateria.ts`, `scripts/bateria.ts`, `scripts/bateria.sh`; teste `test/bateria.test.ts` (13). `semSegredo` recusa gravar chave, token do `/play` ou endereço do addon.
- ✅ **1ª rodada real** (`2026-11-13-2252`): 51/57 com áudio PT; episódio do 1º PT ✅ 40 · ❌ 5; mediana 4,7 s. Pior achado: **Dark 1x1 traz só "DARK MOON" (outra obra, Aniraws)**. Sem PT: Cidade de Deus, Interestelar, Pecadores, Wandinha 2x1, DBZ ep 1, AoT ep 1. Filme dentro de coleção (Poderoso Chefão, De Volta para o Futuro) sem arquivo identificado. Lista completa no boletim.
- 🔶 "Episódio certo" = o arquivo existe na lista do cache do TorBox (mesma escolha do `/play`); não prova que toca nem o áudio. 👤 Amostra no ouvido: 6 de 6 que tocaram tinham PT; Batman e Tropa 2 vazios no celular por TMDB lento (metadados 1502 ms = limite) → próxima frente.

## Episódio errado — frente P (14/11/2026, branch `claude/youthful-bassi-50ca3b`)
Corrigido a partir da 1ª rodada da bateria, com a lista **real** de arquivos do TorBox (só leitura, pela checagem do painel, que agora mostra os arquivos no 404) copiada em `test/fixtures/frente-p-arquivos.json`; testes em `test/frente-p.test.ts`.
- **Obra errada** (`match.ts`): título de uma palavra só casa se o que vem depois for marca de release (temporada, ano, qualidade, "Completa", "Clássico"…). "Dark" não casa mais com "DARK MOON THE BLOOD ALTAR"; "Friends - The Complete Series", "3% 1ª Temporada", "Naruto Clássico" seguem.
- **Comando**: o `dn` vinha com entidade HTML ("Os Simpsons 24&ordf; Temporada"): sem decodificar, a temporada não era lida e o pacote da 24ª passava no 5x1.
- **Rótulo do magnet** (`episodeFit`): "Episódio 02", "EPISÓDIOS 05/07", "01º AO 28º EPISÓDIO" decidem o episódio; pacote "Parte 2"/"Volume 02"/"PART. 02" não tem o ep 1 (salvo obra com "Part" no nome). Casa do Dragão tinha 9 avulsos de outros episódios como "pacote".
- **Arquivo do episódio** (`episode-file.ts`): a pasta raiz do torrent não conta como Extras (Death Note "(Complete Series, ReLights, and Extras)" virava tudo extra); pasta com temporada + "Nome - 01" / "033.mp4" / "Naruto Classico 01.mkv"; "1º.Temporada"; pasta numerada em absoluto (não começa no 1) usa o número do Kitsu (Shippuden "2ª Temporada/033.mp4" = S02E01).
- **Filme em coleção**: com anos diferentes nos caminhos, só o arquivo do ano pedido (sem ano = nada, nunca "o maior"). O token do `/play` leva `y` (ano) e `a` (número absoluto); busca e `/play` usam o mesmo `wantOf` (`handler.ts`).
- ✅ **2ª rodada** (`2026-11-14-0103`, completa): episódio do 1º PT ✅ 40 → **44**, ❌ 5 → **0**; PT 51/57 (=); mediana 4,7 → 4,5 s. Os 5 casos (Dark, Simpsons, Shippuden 33, Poderoso Chefão, De Volta para o Futuro) e os pacotes sem episódio (Casa do Dragão 9 → 0, ST5x1 3 → 0, Rei Leão 2 → 0…) resolvidos. "Menos áudio PT" nesses títulos = os resultados errados que saíram. Dark 1x1 agora **⛔ 0 resultados** (os 7 eram outra obra). Dois ⚠️ só de tempo (Comando/ApiBay mais lentos; repetidos à parte: = e ✅).
- Sobra (🔶, sem palpite): coleção sem ano nos arquivos ("De.Volta.Para.o.Futuro.1/.2/.3" DVDRip) e "Frieren 2nd Season" numerado 29… (o Kitsu dá ep 1, sem deslocamento conhecido): continuam "em cache sem o episódio".

- ✅ **Mestre, 7100 (14/11 ~05h10):** frente P no `main`; 7100 e 7120 reiniciadas. Simpsons 5x1 2 · Poderoso Chefão 6 · Dark 1x1 0 (o falso "Dark Moon" saiu; Dark não tem release PT nas fontes) · BB 2x3 3; chave 0 vez no log. Bateria `2026-11-14-0103`: episódio do 1º PT ❌ 5 → 0, ✅ 40 → 44; ⚠️ só tempo (The Office, Lilo & Stitch).

## Idioma pelo arquivo — frente R (14/11/2026, branch `claude/elegant-yalow-776310`)
Bug dos prints do usuário (frente O): post do Comando "Thunderbolts* Dual Áudio 5.1 BluRay 720p | 1080p | 4K" com arquivos (`dn`) YTS e ENG.LATINO, todos "🇧🇷 Áudio PT". Teste vermelho com os `dn` reais (`test/idioma-arquivo.test.ts`), depois verde.
- `fileDeniesPt` (`language.ts`): em **fonte brasileira**, o nome do arquivo (`dn`) ou o rótulo do magnet **nega** o "Dual Áudio" do post quando lista idiomas sem português (LATINO, SPA, HINDI, KOREAN…; ENG só sem "DUAL", porque "DUAL.ENG" em fonte BR é PT + inglês) ou é YTS/YIFY (só o áudio original), salvo "Nacional" no post/rótulo (filme brasileiro). Marca PT explícita no arquivo (DUBLADO, PT-BR, POR, Portuguese, NACIONAL) sempre vale; arquivo sem marca nenhuma segue o post. O nome da obra (antes do ano/SxxEyy/resolução) não conta ("Johnny English 2003").
- `rank.ts` aplica a `detail` e ao novo `Release.file` (dn), e nesse caso o indício da página (`hints`) também não soma. RedeTorrents e Baixe Torrent passam o `dn` em `file` (na Rede o rótulo "Dublado" não mascara um arquivo ENG.LATINO).
- ✅ Bateria antes `2026-11-14-0151` → depois `2026-11-14-0156`. **Saíram 12 falsos PT, todos do Comando**: Thunderbolts* 3 (YTS.MX, 2× ENG.LATINO BEN.THE.MEN) · Como Treinar o Seu Dragão 3 (2× YTS.MX, ENG.LATINO.HINDI) · Lilo & Stitch 1 (YTS.MX) · F1 1 (YTS.MX) · Jurassic World: Recomeço 1 (YTS.MX) · La Casa de Papel 1x1 3 (`Money.Heist.Korea…KOREAN…SMURF`, outra obra e coreano). Nenhum legítimo sumiu; nada da RedeTorrents/Baixe caiu. Episódio do 1º PT ✅ 44 = · ❌ 0 =.
- Os 2 ⚠️ da rodada são rede, conferidos com `--so` (parcial, fora do Git): Game of Thrones 1x2 teve metadados `TIMEOUT` na 1ª consulta (repetição: 7 PT); Central do Brasil teve TMDB 1501 ms (sem título PT a Rede achou 0: frente Q); na repetição 3 PT, com o YTS "NACIONAL" mantido.
- 🔶 Sobras: grupos só-inglês além de YTS/YIFY não estão na lista (de propósito, curta); arquivo sem marca nenhuma num post "Dual" continua PT pelo post (o usuário ouviu PT em 6/6, mas não prova todos). Não testado tocando.

## Frente Q — títulos sem PT (14/11/2026, a partir da bateria `2026-11-14-0103`)
👤 Pedido (via mestre): na lista do boletim, "Títulos sem PT"; objetivo: sempre melhorar a partir do erro da rodada anterior.
- **TMDB lento (visto pelo usuário: Batman e Tropa de Elite 2 sem stream, metadados = 1502 ms):** ✅ causa no código: o pedido ao TMDB era abortado em 1,5 s, a falha ficava 5 min no cache do título PT e o resultado da busca (só pelo inglês) ficava **10 min** no cache, com a mesma chave da consulta com o título PT. Correção (`meta.ts`, `search.ts`, `handler.ts`): o pedido segue em segundo plano por até 8 s, fora do prazo da consulta (que espera só 1,5 s e marca `ptMissing`, log `tmdb:LENTO`); um pedido por obra; título achado fica 7 dias. A chave do cache da busca inclui o título PT, e o resultado sem ele fica só 30 s. Quando o título chega, o handler refaz a busca com ele em segundo plano (log `<id> título PT chegou depois: busca refeita…`), e a próxima abertura já sai do cache. ✅ Visto na rede real: `tmdb:LENTO tt5753856 1503ms` → `chegou depois 3444ms`; Wandinha 2x1 0 PT na 1ª (TMDB lento) → 1 PT na 2ª consulta.
- **Sem PT no boletim** (busca manual só leitura nos sites e nas fontes, scripts fora do repositório):
  - ✅ **Interestelar, Pecadores, Wandinha 2x1 — bug do addon:** o `meta.ts` descartava título PT de **uma palavra** (regra da frente G contra "Ela", "Nós"); os três sites brasileiros têm "Interestelar (2014)", "Pecadores (2025) Dual Áudio", "Wandinha 2ª Temporada". Agora vale com 6+ letras, e só casa com marca de release logo depois (o mesmo `RELEASE_TAG` do "Dark") e, no filme, com o ano escrito (±1): "Pecadores (2023)" e "Pecadores - Baby Boy…" ficam de fora. RedeTorrents: o ano do card (JSON-LD) entra no nome (`withYear`). Baixe Torrent: "Wednesday – Wandinha 2ª Temporada" casa.
  - ✅ **Cidade de Deus — ano:** o Cinemeta dá **2004** (estreia nos EUA, `released` 2004-02-13); posts e releases são de 2002, e todo filtro de ano (Comando/TheRARBG exato, RedeTorrents/Baixe ±1) derrubava, e a busca internacional por "City of God 2004" voltava vazia. O ano do TMDB (`release_date`) vai em `Query.altYears` quando difere; os filtros usam `yearsOf`/`nearYear` (`match.ts`); a busca internacional vai sem ano quando os anos divergem.
  - ✅ **Attack on Titan ep 1:** o pt-BR do TMDB é igual ao original; Comando e RedeTorrents publicam "Ataque dos Titãs 1ª Temporada" **dublado**. Quando o pt-BR não serve, o `meta.ts` pede os títulos alternativos do Brasil (`/tv/<id>/alternative_titles`, iso BR, até 3) com espera de 0,7 s (passou disso, completa em segundo plano como o lento). E o único "PT" de antes era **"The Final Season - 01"** (Aniraws), outra entrada do Kitsu: fica de fora (`derivedWork`, só anime). Resultado: 2 PT, episódio ✅ certo (RedeTorrents).
  - ⛔ **Dark 1x1 — a fonte não tem:** RedeTorrents só tem a 2ª e a 3ª temporadas; Comando e Baixe Torrent não têm "Dark"; os internacionais são "DUAL" alemão+inglês, sem marca PT (regra mantida). O título PT do TMDB é "Dark" (igual).
  - ⛔ **Dragon Ball Z ep 1 — a fonte não tem:** RedeTorrents só tem filmes de DBZ e o Kai; Baixe Torrent nada; o Comando respondeu `BLOQUEADO` (403) na conferência manual e 0 nas rodadas; internacionais sem marca PT (um "[PortuguêsPortugal]" é do ep 17).
  - Regra do produto mantida: só marca explícita no nome conta ("DUAL-andrehsa" do Interestelar e "MULTi" não contam). O falso PT do Comando pelo `dn` (YTS em "Pecadores", frente R) não foi mexido aqui.
- **Bateria:** rodada oficial `2026-11-14-0208` (boletim `bateria/rodadas/2026-11-14-0208.md`, comparada com 0103): **PT na 1ª 53/57 (antes 51), depois do cache 55/57 (antes 51)**; episódio do 1º PT ✅ 49 (antes 44), ❌ 0 (=). Passaram a ter PT: Cidade de Deus 10, Interestelar 10, Pecadores 9, Wandinha 1; mais PT: Ainda Estou Aqui 2 → 5, Matrix 1 → 5, Attack on Titan 1 → 2 (agora o episódio certo). ⚠️ **Tempo:** mediana 4,5 → 5,7 s, 23 acima de 6 s (antes 6). Medido: o Comando estava mais lento nessa hora (mediana 3,5 → 4,3 s); títulos que agora acham posts abrem mais posts; o 2º pedido ao TMDB (alternativos) custa 0,16–0,36 s, uma vez por obra (7 dias). A/B lado a lado (`main` × branch, 8 títulos, 2 vezes): mesmos PT ou mais (Thunderbolts* 8 → 12, Quarteto 11 → 12), ~0,5–1,5 s a mais na branch. The Last of Us 2x1 "perdeu o PT" na 0208 porque o Comando atrasou; no A/B veio 1 PT nas duas versões.
- ⚠️ **Rodada `2026-11-14-0218` descartada (fora do Git):** o Comando respondeu no prazo em só 5 das 57 1ªs consultas e ficou perto do TIMEOUT de 15 s (mediana 15,0 s) (GET manual na home: 6,2 s; busca 5,5 s). Mesmo assim 54/57 com PT, ❌ 0; os "menos PT" e "mais lento" da lista toda são o Comando fora. Repetir quando o Comando voltar ao normal.
- 🔶 Testes vermelho → verde: `test/frente-q.test.ts` (TMDB lento simulado, cache por título PT, busca refeita no handler, título de uma palavra, ano do TMDB, alternativos, Final Season). O do "Wednesday – Wandinha" foi escrito junto com a correção (não visto vermelho). 387 testes.
- Sobra: o 2º pedido ao TMDB pode ir em paralelo se houver forma de pegar o id sem o `/find`; o tempo da 1ª consulta subiu e deve ser a próxima frente se o Comando normal confirmar.

- ✅ **Mestre (14/11 ~07h40): Q + R juntas no `main`, 7100/7120 reiniciadas.** 7100: Batman 2 · Cidade de Deus 10 (antes 0) · Interestelar 10 (antes 0) · Thunderbolts* 8 (sem YTS/ENG.LATINO); chave 0 no log. Bateria `2026-11-14-0229` (vs 0208): **PT 55/57 na 1ª** (antes 53) · episódio ❌ 0 · mediana 4,8 s (antes 5,7; acima de 6 s: 3, antes 23). Os ⚠️ são contagens menores pelos falsos PT que a R tirou (YTS/ENG.LATINO do Comando). Sem PT só Dark 1x1 e DBZ ep 1: **a fonte não tem**.

## Frente S — tempo do Comando (14/11/2026, branch `claude/frente-s-comando-7f66b4`)
👤 Pedido (via mestre): "tempo do Comando" (2 atrasos em 57 na 0229; mediana subiu na 0208; 0218 descartada com o Comando perto do TIMEOUT).
- ✅ **Medido onde vai o tempo** (rede real, processo novo, 41 títulos não-anime, script fora do repo): aquecimento (DoH Google + HEAD) ~1,1–1,2 s, feito na partida. Por consulta, **duas etapas em série**: a página de busca (`?s=`, todos os termos em paralelo) espera **1,7–2,6 s pelo 1º byte** (servidor) + ~0,4 s de corpo (140–190 KB); depois os posts escolhidos (1–4, em paralelo) levam **1,1–2,5 s** cada (1º byte 0,7–2,5 s + corpo). Total 2,1–5,5 s. DNS e conexão já não pesam (o host fica lembrado; conexões reaproveitadas). As outras fontes terminam em ~1,4 s (mediana do pior): o Comando era o gargalo da 1ª consulta.
- ✅ **Correção (`src/sources/comando.ts`):** a API REST pública do WordPress do próprio site, `/wp-json/wp/v2/posts?search=<termo>&orderby=relevance&per_page=12&_fields=link,title,content`, devolve **a mesma lista, na mesma ordem**, da busca HTML (conferido: sem `orderby=relevance` a ordem é por data e "Interestelar" sumia das 20 primeiras) e **já traz o conteúdo de cada post com os magnets**: uma etapa em vez de duas. Mesmos `pickPosts` (4 posts) e `parsePost`. Recuos: API com 404/403/JSON que não é a lista → busca HTML + posts como antes, e a API fica de lado por 30 min (sem pagar as duas a cada consulta); post sem magnet no conteúdo → abre a página do post; 403 também na busca HTML → `BLOQUEADO` (nada de contornar). Só GET, só leitura.
- ✅ **A/B na rede real** (antigo × novo, alternando a ordem por título, mesmo processo): **releases idênticos nos 41 títulos** (0 a mais, 0 a menos; 117 PT nos dois); Comando mediana **3,9 → 2,3 s**.
- ✅ **Bateria `2026-11-14-0318`** (vs 0229): PT na 1ª **55/57 (=)** · episódio do 1º PT ✅ 49 / ❌ 0 (=) · **mediana 4,8 → 3,1 s** · acima de 6 s: 2 (antes 3) · Comando mediana 3,5 → 2,2 s, máximo 5,6 → 4,4 s, atrasado 2 → 1 (One Piece, anime: metadados de 4,3 s comeram o prazo). Os 2 lentos restantes não são do Comando (Breaking Bad, 1º título: metadados 2,1 s e as internacionais com DNS lento na 1ª consulta; One Piece: metadados).
- ✅ **Repetida, `2026-11-14-0322`** (vs 0318): mediana **2,8 s**, Comando mediana 2,2 s, máximo 4,1 s, **0 atraso**; ❌ 0. PT na 1ª 54/57 (cache 55/57): Wandinha 2x1 ficou sem PT na 1ª porque o TMDB levou 3,4 s (sem título PT; frente Q, não o Comando). Os 3 acima de 6 s: TMDB no limite de 1,5 s, TorBox 2,5 s (The Last of Us), O Poderoso Chefão 6,4 s com o Comando em 2,1 s.
- 🔶 Testes vermelho → verde: `test/frente-s.test.ts` (6: lista da API, uma requisição por termo e nenhum post aberto, API 404 com recuo e memória de 30 min, resposta que não é lista, 403 nos dois, post sem magnet no conteúdo). O teste da frente G do Comando (busca HTML) segue valendo pelo recuo. 397 testes.
- Sobra: o 1º byte da API (~1,7–2,5 s) é o próprio servidor: não há o que cortar no addon sem mudar o que se busca. Episódio seguinte da mesma série refaz a mesma busca do Comando (o cache é por episódio): um cache curto por termo deixaria o "próximo episódio" instantâneo no Comando (não feito; 👤 decidir).

## Frente T — Apotecária, 3ª temporada (14/11/2026, branch `claude/frente-t-apotecaria-aa9aac`)
👤 Pedido (teste do usuário no Nuvio para Windows, TorBox real): Apotecária pelo IMDb 3x5, 3x6 e 3x7 sem resultado; "investigue tudo da 3ª temporada".
- ✅ **Medido, episódio por episódio, pelos dois caminhos** (`tt26743760:3:E` e `kitsu:50021:E`, 3x1 a 3x7, o último lançado em 13/11; script só leitura fora do repo, cada fonte sozinha + veredito do rank por release):

  | Ep | Áudio PT (as duas vias) | Legenda PT pelo Kitsu | Pelo IMDb antes → depois |
  |---|---|---|---|
  | 3x1–3x4 | 2 (VARYG e ToonsHub **MULTi**, trilha PT-BR lida do arquivo; Aniraws + TheRARBG) | 10 | 2 → 12 (2 dublados no topo) |
  | 3x5 | **0** | 12 | 0 → 12 |
  | 3x6, 3x7 | **0** | 12 | 0 → 6 |

- ⛔ **3x5–3x7 sem áudio PT: a fonte não tem.** Do 3x5 em diante os grupos (VARYG, ToonsHub, AnoZu, Cytox, Anime Time) lançam só japonês ou **DUAL** japonês+inglês; o Aniraws lê as trilhas do arquivo: `["ENG","JPN"]`/`["JPN"]`, nenhum POR/PT-BR. Conferido também no Nyaa ("multi", "dublado"), Knaben, ApiBay e nas três brasileiras (0 posts da Apotecária). O último MULTi é o S03E04. Quando o MULTi do 3x5 sair, entra sozinho (a consulta de áudio do Aniraws é sem episódio; TheRARBG busca o S03E05).
- 🔶 "aniraws:27 em todas" não é bug: pelo IMDb (série) o Aniraws só fazia as consultas de **áudio** sem filtro de episódio, que devolvem sempre os mesmos 27 (S01–S03E04); o rank escolhe o episódio.
- ✅ **Causa do vazio pelo IMDb (addon):** legenda PT só entrava com `q.type === 'anime'` (Kitsu). Aberto pelo IMDb o anime é `series`, então os 12 legendados com trilha POR do 3x5 sumiam. 👤 14/11: anime japonês pelo IMDb também mostra legenda PT, abaixo do áudio PT. Código: `Query.anime` (`meta.ts`, Cinemeta com gênero Animation e país Japan: Apotecária, One Piece, AoT sim; South Park e Arcane não), `acceptsSubPt` (`match.ts`) no rank, no Aniraws (consultas `subtitles=POR`/`PT-BR` com `episode_number` da temporada) e no TheRARBG ("Multi-Subs" entra nos detalhes). Teste `test/frente-t.test.ts` (7, vermelho → verde). 404 testes.
- ✅ **Ponta a ponta na 7131** (TorBox + TMDB pelo Chaveiro, parada no fim; 7100/7120 intocadas; chave 0 vez no log): 3x5 12 legendados ⚡12 em 2,2 s · 3x7 6 (⚡5) 1,8 s · 3x4 2 dublados + 10 legendados 1,8 s · `kitsu:50021:5` 12 · Breaking Bad 2x3 3 dublados (igual) · South Park 1x1 2 dublados, nenhum legendado (não é anime).
- ⛔ **Legendas 0: o provedor não tem.** OpenSubtitles v3: 3x1/3x5/3x7 só zho/eng/vie/jpn; 1x1 sem PT; 2x1 tem 1 pt-BR (a rota funciona). Os releases da Crunchyroll trazem legenda POR **embutida** (lida pelo Aniraws): no player, escolher a trilha de legenda do próprio arquivo.
- ✅ **Romaji pelo IMDb** (👤 14/11 "Sim, medir e fazer"): pelo IMDb o 3x6/3x7 davam 6 legendados e pelo Kitsu 12. Erai-raws, DKB e Onalrie publicam só "Kusuriya no Hitorigoto". Medido nos títulos alternativos do TMDB (país JP, só leitura, ~0,4 s por obra): Apotecária "Kusuriya no Hitorigoto (Romaji)", AoT "Shingeki no Kyojin", Frieren "Sousou no Frieren" (o Hepburn "Sōsō no Furīren" fica de fora), Demon Slayer "Kimetsu no Yaiba", Chihiro "Sen to Chihiro no Kamikakushi"; One Piece não tem; Breaking Bad nada. Código (`meta.ts` `romajiOf`): no anime japonês pelo IMDb, o romaji entra em `Query.aliases` (o Aniraws busca `(the apothecary diaries|kusuriya no hitorigoto)`). Espera de até 0,7 s, como os alternativos; atrasou, a consulta segue sem ele e a próxima já o tem. A chave do cache da busca inclui os apelidos (`search.ts`). Pelo Kitsu nada muda: a consulta IMDb do anime não pede os alternativos. 4 testes a mais em `test/frente-t.test.ts` (2 vermelho → verde; 2 de proteção já verdes). 408 testes.
  - ✅ Rede real: Apotecária pelo IMDb 3x6 6 → **12**, 3x7 6 → **12** (todos S03E06/E07, ⚡12/11), 3x1–3x4 2 dublados + 10 legendados, 3x5 12; Frieren 1x1 4 dublados + 8 legendados; BB 2x3 3 (igual). 7131: metadados 643 ms na 1ª Apotecária (antes 475 ms), depois do cache 0 ms; chave 0 vez no log.
  - ✅ Bateria `2026-11-14-0447` (vs 0435): PT 55/57 (=) · ❌ 0 (=) · mediana 2,9 s (antes 2,8) · acima de 6 s: 1 (La Casa de Papel, 4/5 na 1ª e 5/5 com cache: o Comando atrasou; não é anime, não passa pelo código novo).
- ⚠️ Lacunas: AoT e Demon Slayer pelo IMDb (S1E1) dão só os 2 dublados. Os legendados do Aniraws vêm como "Shingeki no Kyojin - 01", sem temporada, e a série descarta episódio incerto (regra mantida: poderia ser a Final Season). Pelo Kitsu eles aparecem. Não tocado no Nuvio. Anime pelo IMDb na Nyaa continua fora (a Nyaa só atende `anime`; aqui deu 0 PT).
- ✅ **Bateria `2026-11-14-0435`** (vs 0322): PT na 1ª **55/57** (antes 54) · cache 55/57 (=) · episódio do 1º PT ✅ 49 / ❌ 0 (=) · mediana 2,8 s (=) · acima de 6 s: 0 (antes 3). Nenhum título piorou; os da lista são anime pelo Kitsu (sem mudança), então a bateria não mede o caminho novo (medido à parte acima).

## Ponto de parada (14/11/2026, frente T)
Frente T pronta na branch `claude/frente-t-apotecaria-aa9aac` (sem merge, sem push): anime japonês pelo IMDb mostra legenda PT abaixo do áudio PT e busca também pelo romaji do TMDB (👤 14/11); Apotecária 3x5–3x7 sem áudio PT = ⛔ a fonte não tem. 408 testes, baterias 0435 e 0447 sem piora (❌ 0). **Próximo:** mestre juntar no `main`, reiniciar 7100/7120 e o usuário reabrir a Apotecária 3x5 no Nuvio (deve vir legendado PT).

## Limites conhecidos (não esconder)
- **HEAD no `/play` responde 200 vazio (só confere o token).** Não testado com um player real: se algum player exigir o redirecionamento já no HEAD, aparece como falha ao abrir. 🔶
- `mylist` tem 249 itens e não é paginada hoje (`offset=1000` → 0). Se a conta passar de ~1000 itens, conferir de novo. 🔶
- `409` do `add_only_if_cached` para o que não está em cache: ainda não visto ao vivo (só o caso em cache). 🔶
- **`/painel` tem a mesma exposição do `/stream`** (desde a frente H, só para quem tem a chave de acesso). Com TorBox, quem tem um token (que o `/stream` já entrega) pode, pela checagem do painel, saber se aquele torrent está na sua conta e o nome do arquivo do episódio; nada é adicionado nem link é mostrado. As buscas do painel aparecem no log como as do Nuvio.
- **Quem tem o link com a chave de acesso pode tudo que o Nuvio pode** (frente H fechou o acesso para quem não tem). O link vai em HTTP puro na rede de casa: quem escuta a rede vê a chave. Sem `ATLAS_PREPARE`, o pior caso continua sendo adicionar à sua conta torrents **já em cache** que o próprio addon achou. Vazou? Apague `atlas-acesso.local.json`, reinicie e reinstale.
- O `add` usa magnet só com o hash (sem trackers): basta para o que está em cache; para `ATLAS_PREPARE` sem cache depende do DHT do TorBox. 🔶
- A marcação ⚡ da busca espera até 2,5 s pelo `checkcached`; se falhar ou passar do prazo, a lista sai sem marcas.
- Filme com mais de um vídeo grande no torrent (ex.: CD1/CD2) dá erro em vez de chutar (regra: o maior precisa ter o dobro do segundo). 🔶
- Título em português depende do TMDB (frente G): sem a chave no Chaveiro, só o título original (Cinemeta) é buscado e filmes brasileiros como Batman/Frieren/Chihiro voltam a 0.
- O post pode misturar vários arquivos; o nome do arquivo (dn) decide temporada e resolução.
- Sem `TORBOX_API_KEY`, a escolha do episódio no pacote **depende do cliente** (vatax3 tocaria o maior arquivo).

## Próximos passos (em ordem)
1. Usuário reinstala no Nuvio do Windows (`npm run endereco`, link "Outros aparelhos") e toca: série, anime dublado e legenda PT. O que falhar vira frente (teste vermelho → correção).
2. 👤 Decisões guardadas para depois: usar fora de casa (HTTPS ou túnel) e ligar sozinho na partida do Mac ("por enquanto não", 13/11).
3. Sobras pequenas de anime (`PENDENTES.md` "Frente M"): arcos com nome em inglês, subtítulo de outra entrada do Kitsu. Medir antes de mexer.
Feito: fontes brasileiras (RedeTorrents ✅, Baixe Torrent ✅, BluDV ⛔ Cloudflare), título PT (TMDB ✅), chave de acesso ✅, anime (Aniraws ✅, brasileiras ✅, temporada ✅), legendas ✅.
