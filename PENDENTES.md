# Pendentes (fonte única do que falta)

Legenda: ✅ confirmado · 👤 decisão do usuário · 🔶 inferido · ❓ perguntar

## Etapa 1 — Tocar no Nuvio, modo torrent (sem chave) — código pronto, teste real opcional
Estudo completo com fonte de cada fato: `docs/ESTUDO-NUVIO.md`.
- ✅ O Nuvio **não reproduz torrent sozinho**: stream só com `infoHash` toca se houver debrid (Torbox ou Premiumize) ligado no próprio Nuvio. Sem debrid, o torrent não toca (P2P local só existe no fork bobsupra, opcional).
- ✅ O Nuvio toca `url` http direta; torrent sem URL é resolvido por ele no debrid (checa o cache por hash; o que não está pronto some).
- ✅ **Escolha do arquivo no pacote diverge por cliente** (`docs/ESTUDO-NUVIO.md` §B). Android/NuvioOS: `filename` → S/E → `fileIdx` → maior. bobsupra: S/E → `fileIdx` → maior. Orivio: `fileIdx` (só Real-Debrid) → S/E → maior. **vatax3: `fileIdx` (só Real-Debrid) → `filename` exato → maior, sem S/E.**
- 👤 Decisão de 13/11: **resolver o episódio no addon pelo TorBox, sem depender do cliente** (Etapa 1b). Sem chave, o addon continua como acima (infoHash puro; `filename`/`fileIdx` não são chutados).
- 👤 12/11: cliente = **Nuvio para Windows** (noutro PC, pelo IP da rede na 7100). Com a Etapa 1b o cliente não decide o episódio no modo TorBox.
- **Pronto quando (modo torrent):** um episódio de pacote toca no cliente do usuário, no episódio certo. Se tocar o errado → bug novo: teste vermelho e corrigir. A Etapa 1b torna isso desnecessário para quem tem TorBox.
- ⛔ Não verificado: se o player da versão instalada passa temporada/episódio ao resolvedor (no código do NuvioOS o player ainda não está ligado; no Android sim, 🔶).

## Etapa 1b — Resolver no addon pelo TorBox — código pronto, falta o teste real
Feito (13/11, 66 testes verdes, tudo com `fetch` simulado): `src/torbox.ts` (cliente), `src/episode-file.ts` (escolha do arquivo), `src/tokens.ts` (HMAC + segredo local), `src/play.ts` (rota `/play`), modo duplo em `format.ts`/`handler.ts`/`server.ts`/`cli.ts`.
- ✅ Busca só lê (`checkcached`); quem adiciona e pede link é o `/play`. Fora do cache: 503 em português e **nada é baixado**, salvo `ATLAS_PREPARE=1`.
- ✅ Episódio fora do pacote: 404 claro, sem adicionar e sem "tocar o maior".
- ✅ Token imprevisível e com validade (6 h); segredo em `atlas-secret.local.json` (`*.local.json` está no `.gitignore`).
- ✅ 429 do TorBox: 503 com `Retry-After` e pausa sem chamar a API até passar o prazo.
- 🔶 Decisões minhas, a confirmar: validade do token 6 h · link guardado 5 min · `checkcached` da busca com 2,5 s · filme com dois vídeos parecidos dá erro · 409 do `createtorrent` conta como "fora do cache".
- ✅ Conta real por HTTP (frente E e mestre, 7100, chave pelo Chaveiro em `scripts/iniciar.sh`): busca com ⚡ e `/play` com token. ⛔ Falta tocar no Nuvio (usuário). Riscos em `ESTADO.md` "Limites conhecidos".
- **Roteiro do teste real (feito pelo usuário, na própria máquina):**
  1. No terminal: `TORBOX_API_KEY=<sua chave> npm start` (digite a chave só ali; não cole no chat, não grave em arquivo). Deve aparecer "Modo TorBox: ligado".
  2. No Nuvio, adicione `http://<IP-do-Mac>:7100/<chave>/manifest.json` (link completo: `npm run endereco`; a Apple TV precisa do IP da rede).
  3. Abra Breaking Bad 2x3: os streams devem trazer `url` e, quando em cache, ⚡.
  4. Toque um ⚡ → deve tocar o **episódio 3**. Toque um "fora do cache" → deve falhar sem baixar nada (veja no painel do TorBox que nada foi adicionado).
  5. Mande o log do terminal (as linhas `play …` não contêm chave nem link).
- **Pronto quando:** um episódio de pacote em cache toca no Nuvio, no episódio certo, com áudio PT, sem o cliente escolher o arquivo.

### Etapa 1b — pendências abertas
- ✅ "Preparando" em item em cache: resolvido na frente B (12/11, `ESTADO.md`). Se voltar, o diagnóstico só leitura é `scripts/torbox-inspect.mjs <8 caracteres do log ou infoHash>` com a chave no ambiente.
- ✅ Teste real por HTTP feito na frente E (addon na 7100 por `scripts/iniciar.sh`). Falta só o usuário tocar no Nuvio.

## Fontes (DNS) — feito em 13/11
- ✅ Log por fonte com a causa real (`comando:DNS_ERROR`, `BLOQUEADO`…), recuperação por DNS sobre HTTPS só nas fontes, testes com resolvedor falso e HTTPS real (Host/SNI/certificado). Medido no Mac do usuário: `ENOTFOUND` → recuperado via Google → Breaking Bad 2x3 com 2 streams.
- ❓ Se aparecer `comando:BLOQUEADO` (403 da Cloudflare), não há o que fazer no addon: não contornamos.
- ✅ Conferido no log (13/11): `dns: comando1.com recuperado via Google`, `aquecimento: comando …ms` e `comando:<número>`.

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
- ✅ 13/11: 1ª busca aquecida (aquecimento do Comando na partida + limite de 1 s no `getaddrinfo`); medição em `ESTADO.md` "Aquecimento da 1ª busca".
- Validar por HTTP local (manifest, `/stream`, `/play`) e deixar `npm start` rodando na porta 7100 para o usuário testar no Nuvio. Neste Mac (pós-SSD) nada está rodando na 7100.
- 👤 13/11: início automatizado por `scripts/iniciar.sh`: lê a chave do Chaveiro do macOS (serviço `atlas-simples-torbox`) direto para o ambiente do processo; o agente roda o script sem nunca ver a chave. O usuário guarda a chave uma vez com `security add-generic-password -a "$USER" -s atlas-simples-torbox -w`.
- 👤 13/11: a chave atual do TorBox é temporária e **não será trocada agora** (o usuário troca quando quiser). Ela continua fora do agente: o usuário inicia o addon com `TORBOX_API_KEY=… npm start` no próprio terminal, e o agente valida por HTTP local e pelo log (regra do `CLAUDE.md`: agente não lê nem copia chave).

## Frente F3 — painel de teste (`/painel`) ✅ (13/11, no `main`)
- 👤 13/11: o usuário pediu um painel visual em vez de simulador de Apple TV/iPhone (simulador pesa e não prova o Nuvio do Windows). Servido pelo próprio addon (`/painel`), um arquivo só, sem dependência nova: escolher título/episódio → streams como o Nuvio recebe (🇧🇷, ⚡, pacote, fonte), tempo de cada fonte e motivo do vazio, botão para conferir o `/play` (status e arquivo escolhido, sem seguir nem mostrar o link). Só leitura; nada de chave na página. Abre em `127.0.0.1` e pelo IP da rede.
- **Pronto quando:** a mestre usa o painel no navegador do app para conferir uma frente e o usuário acompanha.

## Etapa 2 — Título em português
- 👤 13/11: título PT pelo **TMDB**, chave gratuita da conta do usuário guardada no **Chaveiro do macOS** (serviço `atlas-simples-tmdb`), lida pelo `scripts/iniciar.sh` direto para o ambiente (`TMDB_API_KEY`), como a do TorBox; nunca em arquivo, log nem Git. Sem chave: busca só com o título original (como hoje). Wikidata descartado (cobertura pt-BR pior).
- **Pronto quando:** "O Poderoso Chefão" (ou outro filme só com nome PT) é achado no Comando.
- ✅ 13/11 (frente G, branch `claude/frente-tmdb-35ea0c`): código e testes simulados prontos; Batman achado no Comando e na RedeTorrents pela rede real com o título PT dado à mão (`ESTADO.md` "Título PT (TMDB)"). ❓ Falta só a chamada real ao TMDB: o usuário guarda a chave no Chaveiro e reinicia.

## Etapa 3 — Mais fontes brasileiras
- ✅ 13/11: RedeTorrents (`redestorrents.com`, `REDETORRENTS_URL`), PT real em 6 de 7 títulos medidos (`ESTADO.md`). ⚠️ Filme com título só em PT no site ("Batman - O Cavaleiro das Trevas") não casa: depende da Etapa 2 (TMDB).
- ⛔ 13/11: BluDV (`bludvfilmes2.xyz`) dá desafio JS do Cloudflare em toda página; sem navegador não há fonte (`ESTADO.md` "BluDV — frente F2"). Antes de tentar de novo: um GET na home.
- ✅ 13/11 (frente K, branch `claude/frente-fonte-br-843e5d`): medidas HDRTorrents, Torrent dos Filmes e Baixe Torrent (outras fora: Starck encurtador, Vaqueiro sem magnet, Apache sem resultado, BluDVPlay desafio; tabela em `ESTADO.md` "Baixe Torrent — frente K").
- 👤 13/11: entra o **Baixe Torrent** (`www.baixetorrent.org`, `BAIXETORRENT_URL`). A recomendação era nenhuma (só ele traz hash novo, 6 em 7 títulos: BB 2x3 +1, GoT +5 pacotes completos); o usuário escolheu ele.
- ✅ 14/11 (frente AE): Torrent dos Filmes re-medido (`torrentdosfilmes-v2.xyz`; 4 exclusivos PT em 117, só filme, ~2,5 s), Starck (`.fans` sem DNS; v30 com encurtador) e Vaca Torrent (desafio Cloudflare): `docs/MEDICAO-FONTES-BR-AE.md`. 👤 sem preferência → seguiu a recomendação: não implementar.
- HDRTorrents (gêmea da RedeTorrents) e Torrent dos Filmes (0 hash novo) ficam como reserva se Comando/RedeTorrents caírem; não perguntar de novo sem medição nova.
- RedeTorrents, BluDV... uma por vez, com teste de fixture e teste real.

## Frente H — chave de acesso no endereço ✅ código e teste real (13/11, branch `claude/frente-acesso-a8d7f9`; ver `ESTADO.md`)
- 👤 13/11: chave **gerada sozinha** na 1ª partida, num arquivo local fora do Git (`atlas-acesso.local.json`), não no Chaveiro.
- 👤 13/11: endereço sem chave **cortado já**, sem transição. O usuário reinstala no Nuvio uma vez.
- 👤 13/11: `/health` fica **aberto** (só `ok` e versão).
- ✅ 13/11: no `main`, 7100 reiniciada e conferida pela mestre. Falta só o usuário reinstalar no Nuvio do Windows com o link "Outros aparelhos" (`npm run endereco`).

## Etapa 4 — Anime — frente I ✅ código e teste real (13/11, branch `claude/frente-anime-ad9a24`; ver `ESTADO.md` "Anime — frente I")
- 👤 13/11: **legenda PT de anime entra** nesta frente ("áudio + legenda PT"; a recomendação era só áudio). O Aniraws faz também as consultas de legenda POR/PT-BR do episódio.
- ✅ Fonte escolhida pelos números: **Aniraws** (API JSON, trilhas do arquivo, ~0,5 s, sem Cloudflare). AnimeTosho fica fora (sem idioma na busca, feed 403 "Feed disabled").
- ✅ Medido: áudio PT no episódio certo 4 → 13 releases em 6 animes; animes com áudio PT 2 → 5.
- Falta: tocar um anime dublado no Nuvio (usuário). 🔶 Animes antigos/longos (One Piece) quase não estão no Aniraws.

## Frente L — aquecer a Baixe Torrent + anime nas brasileiras (13/11, branch `claude/frente-l-aquecer-anime-br-e15276`; ver `ESTADO.md` "Frente L")
- ✅ Baixe Torrent aquece na partida (o `warm` já vinha da frente K; agora com teste de verdade). Ganho medido pequeno nesta rede (o DNS resolve o site direto).
- ✅ Medição de anime em Comando, RedeTorrents e Baixe Torrent: `docs/MEDICAO-ANIME-BR.md`.
- 👤 13/11: **ligar anime nas três brasileiras com as 4 correções** (recomendado): (1) Kitsu → temporada/episódio do IMDb que o próprio Kitsu informa (`Query.asImdb`); (2) obra derivada não casa ("A Série"/"Live Action" de anos depois, "LEGO", "Shippuden", "Boruto"); (3) Baixe Torrent aceita título original sem letra latina; (4) RedeTorrents abre o card sem temporada e o rótulo do magnet decide. Sem a (1), "ligar direto" dava temporada errada: não reabrir.
- 🔶 Falta: tocar um anime dublado brasileiro no Nuvio (usuário); conferir no Shippuden se a "Nª Temporada" do site bate com a do IMDb.

## Frente M — temporada do anime nas fontes internacionais ✅ código e teste real (14/11, branch `claude/frente-m-anime-temporada-9f6dd3`; ver `ESTADO.md` "Frente M")
- ✅ Com `asImdb`, release de anime com temporada explícita só entra se bater com a do IMDb ou a do título do Kitsu; na temporada do IMDb vale o episódio do IMDb, e o `/play` procura o arquivo por ele.
- ✅ Medido nos 9 títulos da frente L e em mais 9 consultas: 0 resultado certo sumiu (`docs/MEDICAO-ANIME-TEMPORADA.md`). Nada a perguntar ao usuário.
- 🔶 Sobra: arco com nome em inglês ("Mugen Train Arc - 01", "Entertainment District Arc - 01"). Uma regra "arc" poderia tirar a 1ª temporada se ela vier como "Unwavering Resolve Arc" (não visto). ❓ Antes de mexer: medir e perguntar.
- 🔶 Sobra: subtítulo de outra entrada do Kitsu sem marca ("One Piece - Barto no Himitsu no Heya", "Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen"); pacote de anime sem SxxEyy segue com o número do Kitsu no `/play`.
- ✅ 14/11: no `main`, 7100 reiniciada e conferida pela mestre. Falta tocar no Nuvio (usuário).

## Frente O — bateria de busca (qualidade dos resultados) — aprovada 14/11
- 👤 14/11 (perguntado pela mestre): **aprovado** o plano da bateria: lista fixa (~40 títulos: séries, filmes BR/título PT, anime dublado antigo e novo, lançamentos), medindo por título nº de resultados, áudio PT, ⚡, episódio certo pela lista de arquivos do TorBox (só leitura), tempo e fonte; boletim comparado com a rodada anterior (melhorou/piorou/sem PT) → lista "o que melhorar"; simulador do NuvioOS só no fim com 3–4 títulos. Palavras do usuário: "se o objetivo final for sempre melhroar com o erro anterior ta otimo aprovo sim".
- 👤 Na 1ª rodada, amostra de ~10 resultados para o usuário confirmar o áudio no ouvido (calibra a confiança no boletim). Roda sob pedido; agendado fica para depois.
- ✅ 14/11 (sessão da frente O): `npm run bateria` feito; 1ª rodada `2026-11-13-2252` em `bateria/rodadas/` (51/57 com PT). Ver `docs/BATERIA.md`.
- 👤 14/11 ~01h20–01h40 (perguntado por esta sessão; ouvido pelo usuário no Nuvio do **celular**, addon da 7100): amostra de 10 da rodada `2026-11-13-2252`.
  - ✅ **Áudio PT confirmado no ouvido: 1** Breaking Bad 2x3 · **4** One Piece ep 1 · **5** Superman · **6** Game of Thrones 1x2 · **8** O Poderoso Chefão (pacote Trilogia) · **10** Thunderbolts*. Nenhum release da amostra tocou em outro idioma → 6/6 que tocaram tinham PT.
  - ⛔ **2** Tropa de Elite: não abriu — log da 7100: `/play` → `erro service-unavailable` (502, TorBox indisponível naquele instante) e depois `sem cache` (503).
  - ⛔ **3** Batman e **7** Tropa de Elite 2: "nenhuma stream" no celular. Log da 7100: `The Dark Knight -> 0/162` e `Elite Squad 2 -> 0/20` com **metadados = 1502 ms**, exatamente o limite do TMDB (`TMDB_MS = 1500`): o título pt-BR não veio, e as fontes brasileiras (que acharam na bateria pelo nome PT) buscaram só o inglês e voltaram 0. O vazio ficou no cache (2ª abertura do Batman veio "(cache)"). 🔶 causa muito provável; na bateria o TMDB respondeu a tempo.
  - **9** Naruto ep 1: o release do Aniraws deu 503 (fora do cache, como previsto ⏳); o usuário ouviu PT noutro stream do mesmo episódio.
  - 👤 Prints enviados depois (os ".rtfd" eram estes): Thunderbolts* no Comando, post "Dual Áudio 5.1 BluRay 720p | 1080p | 4K" com arquivos (`dn`) **sem PT**: `Thunderbolts (2025) [2160p] [4K] [WEB] [5.1] [YTS.MX]` (YTS = só inglês) e dois `…ENG.LATINO.DDP5.1…BEN.THE.MEN`. Todos aparecem como "🇧🇷 Áudio PT · ⚡". ✅ Causa no código: `comando.ts` guarda o `dn` em `detail`, mas o idioma vem só do título do post (Dual em fonte brasileira = PT). **Bug de idioma, prioridade alta** (é o pior tipo: promete PT e entrega inglês/latino). Correção sugerida: quando o `dn` traz idiomas explícitos sem PT (ENG+LATINO etc.) ou é de grupo só-inglês (YTS), não contar áudio PT.
  - 👤 14/11: "Deixa pra mestre" — a correção não é feita na frente O; a mestre escolhe a frente.
  - Observações do usuário: **6** "tipo 6 versões em 1080 da mesma fonte com tamanhos diferentes, tá certo?" (pacotes diferentes da mesma série: sobra para agrupar/enxugar); **8** "apareceu parte II e III também" (o pacote Trilogia mostra os outros filmes). Dois anexos .rtfd ("em inglês ou sem opções pt-br") não puderam ser lidos (macOS bloqueia a pasta): pedir como print.
- Próximo achado vindo da amostra (prioridade alta): **TMDB lento → título PT some → filme brasileiro/título PT vira 0 e fica no cache**. Ideias para a frente: dar mais tempo ao TMDB ou buscar sem ele e completar depois; não cachear o vazio quando o título PT faltou; a bateria marcar "sem título PT".
- Próximas frentes sugeridas pela 1ª rodada (ordem do boletim): obra errada (Dark 1x1 → "DARK MOON", Aniraws) · sem PT (Cidade de Deus com 0 releases, ano 2004 do Cinemeta; Interestelar; Pecadores; Wandinha 2x1; DBZ; AoT) · filme dentro de coleção sem arquivo identificado · pacotes de série sem o episódio (Simpsons 1ª–26ª, Shippuden ep 33) · Comando lento (~5 s).

## Frente R — idioma pelo nome do arquivo (dn) — ✅ 14/11 (branch `claude/elegant-yalow-776310`)
- ✅ Post "Dual Áudio" das fontes brasileiras não vale para arquivo YTS/YIFY ou com idiomas sem PT (ENG.LATINO, KOREAN…). Bateria `2026-11-14-0151` → `0156`: 12 falsos PT do Comando saíram, nenhum legítimo. Ver `ESTADO.md` "Frente R".
- Falta: mestre juntar e reiniciar a 7100; o usuário pode reabrir Thunderbolts* no Nuvio (deve sobrar só o que tem PT no arquivo ou sem marca).

## Frente P — episódio errado (1ª rodada da bateria) — ✅ 14/11
- 👤 14/11 (via mestre): entre as frentes do boletim, **"Episódio errado" primeiro**; objetivo: sempre melhorar a partir do erro da rodada anterior.
- ✅ 2ª rodada `2026-11-14-0103`: episódio do 1º PT ❌ 5 → 0, ✅ 40 → 44, nenhuma piora de resultado (2 ⚠️ só de tempo da rede, repetidos à parte sem piora). Ver `ESTADO.md` "Frente P".
- Sobra (🔶): coleção sem ano nos nomes dos arquivos e anime de 2ª temporada numerado em absoluto sem deslocamento conhecido ("Frieren 2nd Season - 29").
- Dark 1x1 ficou sem resultado (os 7 de antes eram "DARK MOON", outra obra): entra na frente "sem áudio PT".

## Frente Q — títulos sem PT (bateria 0103) — ✅ 14/11 (branch; ver `ESTADO.md` "Frente Q")
- 👤 14/11 (via mestre): "Títulos sem PT" agora; sempre melhorar a partir do erro da rodada anterior.
- ✅ TMDB lento, Interestelar, Pecadores, Wandinha, Cidade de Deus, Attack on Titan: corrigidos no addon. ⛔ Dark 1x1 e Dragon Ball Z ep 1: a fonte não tem (não é bug).
- ✅ Repetida com o Comando normal (0229, mestre) e o tempo da 1ª consulta tratado na frente S (mediana 3,1 s na 0318).

## Frente S — tempo do Comando — ✅ 14/11 (branch `claude/frente-s-comando-7f66b4`; ver `ESTADO.md` "Frente S")
- 👤 14/11 (via mestre): frente "tempo do Comando".
- ✅ Medido: busca HTML (~2,3 s) + posts (~1,2 s) em série. Agora a API REST do WordPress do site traz a lista e os magnets numa requisição; recuo para o HTML se a API sair do ar. Mesmos releases (A/B de 41 títulos); bateria 0318: mediana 4,8 → 3,1 s, PT 55/57 (=), ❌ 0.
- ✅ 14/11: mestre juntou no `main` (397 testes) e reiniciou a 7100.
- ❓ Ideia não feita (muda o que se vê por alguns minutos, então é do usuário): guardar a busca do Comando por termo uns minutos, para o episódio seguinte da mesma série sair instantâneo nessa fonte.

## Teste do usuário no Nuvio com TorBox real — ✅ 14/11
- 👤 14/11 (pergunta da mestre): próximo passo = o usuário toca no Nuvio para Windows (7100, TorBox real), depois da frente S.
- ✅ 👤 Usuário: "todos deram PT real" (Breaking Bad 2x3, Interestelar, Apotecária). Log da 7100: 11 `/play` → `ok` (BB 2x3 ×3, Interestelar ×5, Apotecária 1x1, 3x1, 3x3 ×2), legendas PT em BB e Interestelar.
- ❌ Apotecária (`tt26743760`, pelo IMDb) **3x5, 3x6, 3x7: 0 PT** (lançados 30/10, 6/11, 13/11); 3x1, 3x3 e 3x4 têm 2. Legendas da Apotecária: 0 em todos. → frente T.
  - ✅ Frente T (14/11): **3x5–3x7 ⛔ a fonte não tem áudio PT** (nenhum release publicado em Aniraws, TheRARBG, Nyaa, Knaben, ApiBay nem nas brasileiras; os grupos lançam só japonês ou DUAL jpn+eng; o MULTi com PT-BR saiu até o 3x4). Quando sair, entra sozinho. Legendas externas 0: o OpenSubtitles v3 não tem PT da 3ª temporada (⛔ provedor); os releases da CR trazem legenda POR embutida.
  - 👤 14/11 (perguntado pela frente T): **anime japonês aberto pelo IMDb também mostra legenda PT**, sempre abaixo do dublado; sem dublado, só os legendados (marcados "💬 Legenda PT"). Anime = Cinemeta com gênero Animation e país Japan; série comum fica só com áudio PT. Palavras do usuário: "Sim, ligar (Recomendado)" depois de perguntar "e se nao tiver nenhyma dublada fic aso legendada?" (sim).
  - 👤 14/11 (perguntado pela frente T): pelo IMDb **buscar também pelo nome japonês** (romaji dos títulos alternativos do TMDB). O usuário perguntou "isso faz sentido?"; recomendei fazer (só soma opções legendadas) e ele respondeu "Sim, medir e fazer". ✅ Feito: 3x6/3x7 pelo IMDb 6 → 12 legendados.
  - 👤 14/11 (perguntado pela frente T): anime pelo IMDb com legendado numerado sem temporada ("Shingeki no Kyojin - 01") sumia. Recomendei usar o par IMDb → Kitsu; o usuário: "sim, faz a correção, mas de preferencia que nao engloce apenas alguns titulos mas todos". ✅ Feito para todo anime japonês pelo IMDb com episódio (anime-kitsu dá o par; sem lista de títulos): AoT 1x1 2 → 5, Demon Slayer 1x1 2 → 12.
- 🔶 Visto no log: após ~47 min parado, todo host (o DNS lembrado venceu em 30 min) passou pelo DoH de novo e a 1ª busca levou 6,9 s (BB 2x3). Candidato a frente: renovar o DNS lembrado em segundo plano.

## Frente U — DNS lembrado renovado em segundo plano — ✅ código, medição e bateria (14/11, branch `claude/frente-u-dns-a943d3`; ver `ESTADO.md` "Frente U")
- 👤 14/11 (pergunta da mestre): próxima frente = **DNS em 2º plano**. Visto no teste do usuário: após ~47 min parado, o host lembrado (30 min) venceu, todas as fontes voltaram ao DoH e a 1ª busca levou 6,9 s (BB 2x3; normal ~3–4 s).
- 👤 14/11 (pergunta da sessão `frente-u-dns`): host que precisou de DoH fica lembrado **24 h sem uso**; renovação só junto de uma busca (IP antigo enquanto renova), **zero tráfego parado**. Opções recusadas: 6 h, sem limite.
- ⛔ Falta: o usuário ver a 1ª busca depois de horas parado na 7100 (depois do merge). Sobra: memória não sobrevive a reinício (não persistida de propósito).

## Frente V — TMDB lento na 1ª consulta — ✅ código + bateria (14/11, branch `claude/frente-v-tmdb-b26f74`; ver `ESTADO.md` "Frente V")
- 👤 14/11 (pergunta da mestre): próxima frente = **TMDB lento**. Visto: `tmdb:LENTO` 1,5–3,7 s na 1ª consulta (Apotecária; Wandinha 2x1 sem PT na 1ª da bateria 0322 com TMDB 3,4 s); a frente U deixou o ❓ (TMDB fora do DoH; decidir se entra).
- ✅ Medido (rede do usuário): o servidor do TMDB responde em ~0,5 s de conexão nova (200 pedidos com o cache do CDN furado: mediana 0,52 s, 3 picos de 1,2–1,7 s no TLS). Os casos lentos eram o **DNS do sistema** para `api.themoviedb.org`: 2,8 s numa série; na bateria 0818 (instrumentada) os 2 `tmdb:LENTO` foram exatamente os 2 DNS lentos (2,7 s e 3,1 s).
- 👤 14/11 (perguntado por esta sessão, com os números): **TMDB entra na recuperação de DNS dos metadados** (DNS do sistema com limite de 1 s, depois DoH Google/Cloudflare; IP lembrado 24 h; aquecido na partida). O DoH só recebe o nome do host; a chave nunca. TorBox continua fora. (Alternativas recusadas: só aquecer; esperar mais pelo título PT.)
- ✅ Bateria `2026-11-14-0825` × `0755`: 55/57 PT (=), ❌ 0 (=), mediana 2,9 s (=), 0 `tmdb:LENTO` (antes 1). O DNS do TMDB não ficou lento na rodada: o DoH real com o TMDB só foi conferido por script (DNS travado à força: 1ª consulta 1,75 s com o título PT).
- ❓ `cinemeta-live.strem.io` (o Cinemeta redireciona para ele) teve DNS de 3,1 s na 0825 (La Casa de Papel 6,9 s) e está fora da lista do DoH: decidir se entra (frente nova).
- 🔶 Sobra: a 1ª vez que o DNS do TMDB fica lento ainda custa ~1,7 s (> 1,5 s de espera); depois o host fica lembrado 24 h.

## Objetivos (perguntas da análise geral, 14/11; relatório em notas `analise-geral-2026-11-14.md`)
- 👤 14/11: **quem usa = só o usuário** (uma chave de acesso basta; sem chave por pessoa nem limite por usuário).
- 👤 14/11: **uso só em casa por enquanto**; no futuro, talvez hospedar num servidor para usar fora. Agora: nada de túnel/Tailscale; não fechar portas para o servidor (`ATLAS_PUBLIC_URL`, `X-Forwarded-Proto` ficam para essa frente).
- 🔶 14/11 (frente AG): pesquisa de hospedagem grátis em `docs/HOSPEDAGEM.md` — principal Google Cloud e2-micro (cartão, alerta de R$ 1), reserva túnel Cloudflare do Mac; ❓ 3 perguntas ao usuário no §6; mudanças de código no §5 (nada feito).
- 👤 14/11: **anime pesa muito** no uso: manter e refinar a parte de anime (não simplificar `asImdb`/`animeViaKitsu`); anime entra com peso na bateria.
- 👤 14/11: no dia a dia abre mais **séries e filmes** (anime também pesa muito): bateria e fontes BR/internacionais de filme/série seguem prioridade junto com anime.
- 👤 14/11: o que mais irritou = **versões repetidas** (várias da mesma fonte/resolução, ex. "6 versões em 1080 da mesma fonte"). Próxima frente candidata: agrupar variantes.
- 👤 14/11: o que não toca (⏳ fora do cache, ⚠️ sem o episódio) **fica na lista, marcado e no fim**; ⚡ primeiro. Hoje o rank corta em 12 antes do `cacheMarks` (`handler.ts:159/164`): a frente tem de reordenar depois da marca e não perder ⚡ no corte.
- 👤 14/11: **filme e série (não anime) também mostram legenda PT, abaixo do dublado** (hoje só anime: `acceptsSubPt` em `match.ts`). Só marca explícita de legenda PT conta; nunca rotular como áudio PT.
- 👤 14/11: **"Dual Áudio" de site BR sem prova no arquivo: manter como está.** Ideia do usuário: fazer como o TheRARBG (lê o MediaInfo da página de detalhe, `therarbg.ts:85`) e procurar prova de idioma na página inteira das outras fontes (hoje só TheRARBG e Aniraws leem além do nome; Comando/RedeTorrents/Baixe abrem o post mas usam só título e `dn`). Medir antes o custo em tempo (abrir mais páginas) e o ganho (falsos PT a menos, PT novos).

## Frente W — lista: ⚡ primeiro, repetidas agrupadas, legenda PT em filme/série — em andamento (sessão `frente-w-lista`)
- 👤 14/11 (perguntado por esta sessão, com os dados da bateria 0825: 108 de 295 resultados repetiam grupo): **2 versões por grupo** (mesma fonte + resolução + pacote/avulso + dublado/legendado); recomendação era 1.
- ~~👤 14/11: ordem = ⚡ dublado → ⚡ legendado → ⏳/⚠️ dublado → ⏳/⚠️ legendado~~ → 👤 14/11 (revisto pelo usuário depois de ver): **dublado sempre em cima: ⚡ dublado → ⏳/⚠️ dublado → ⚡ legendado → ⏳/⚠️ legendado**.
- 👤 14/11 (pedido novo, fora da frente W, para a mestre): o usuário quer que o addon **peça ao TorBox para baixar o ⏳** quando ele clicar. Já existe (`ATLAS_PREPARE=1`: o GET do `/play` adiciona na conta e responde 503 até ficar pronto), mas contraria a regra 👤 "adicionar só o que está em cache" do `CLAUDE.md`: a mestre confirma com o usuário a troca da regra e liga na 7100 (os agentes seguem sem `ATLAS_PREPARE` nos testes).
- 👤 14/11 (confirmado pelo usuário nesta sessão): **quer o `ATLAS_PREPARE` ativado**, mas só depois de um **estudo bem feito para deixar eficiente** (frente própria: o que baixar, quando, limite na conta, aviso no Nuvio, limpeza). A regra "só o que está em cache" do `CLAUDE.md` muda quando essa frente terminar; até lá vale a antiga.
- Frente Y (14/11): proteções feitas e testadas no simulado (`docs/ESTUDO-PREPARAR.md`). ❓ Para o usuário, um por vez: (1) OK para 1 clique real num ⏳ bem semeado com `ATLAS_PREPARE=1` em porta de teste; (2) vídeo curto de aviso em vez de 503; (3) limite de ativos (proposto 2); (4) limpeza só do que o addon adicionou; (5) trocar a regra no `CLAUDE.md`.
- 👤 14/11 (frente Y): **OK para UM teste real** — um clique num ⏳ bem semeado com `ATLAS_PREPARE=1` em porta de teste (não a 7100). Só esse; outro precisa de novo OK.
- Frente Y, teste 1 feito (14/11): barrado pelo limite (7 itens `incomplete` na conta contam como ativos), **nada adicionado**. ❓ Para o usuário: os 7 `incomplete` são seus/antigos? Contam como ativos (seguro, mas nunca baixa enquanto existirem) ou ficam de fora do limite?
- 👤 14/11: **`incomplete` não conta no limite.** O usuário procurou na conta e não acha esses 7 itens no site (ficam invisíveis para ele). Nada foi mexido neles.
- 👤 14/11 (frente Y): **OK para o teste real 2** — o mesmo Ruptura S01E03 720p, porta 7122, agora adicionando à conta. Só esse.
- 👤 14/11 (frente Y): **OK para o teste real 3** — Black Clover 1x1 dublado do RedeTorrents (fora do cache), porta 7122.
- Frente Y, testes 2 e 3 feitos (14/11): Ruptura baixando (32% em 15 min), Black Clover parado sem seeders; **os dois ficaram na conta** (ids em registro local da instância de teste). ❓ Próximas decisões, uma por vez: o que o Nuvio mostra com o 503 (precisa de clique seu no Nuvio), vídeo de aviso, limpeza do que o addon adicionou, trocar a regra no `CLAUDE.md`.
- Frente Y (14/11, 10:49): o Ruptura ficou pronto em ~40 min, virou ⚡ e **tocou no Nuvio** (visto pelo usuário). Falta ver o que o Nuvio mostra com o 503 (clique no Black Clover pela 7122).
- Frente Y (14/11, 10:51): **o Nuvio mostra só "Erro de reprodução · HTTP error 503"**, sem o texto do addon e sem repetir. ❓ Próxima decisão: vídeo curto de aviso no lugar do 503.
- 👤 14/11: **fazer o vídeo de aviso** ("Então pessoal faz isso"), com a preocupação de não contar como assistido. Feito: vídeos de 12 s (o Nuvio não salva progresso de vídeo ≤ 2 min). ❓ Você usa Trakt no Nuvio? (único caminho conhecido para um vídeo curto marcar assistido.)
- ❌ 14/11 11:04 (visto pelo usuário): o vídeo de aviso **marcou T1E1 de Black Clover como assistido** e ofereceu o próximo episódio; 1ª linha cortada. Desligado por padrão (`ATLAS_AVISO_VIDEO`). ❓ Escolher: aviso na lista (recomendado) / vídeo ao vivo / vídeo longo.
- 👤 14/11: **aviso na lista.** Feito: o ⏳ mostra baixando %/tempo, preparando, sem seeders (lido do `mylist`); o clique segue 503. Conferido na conta real (Black Clover).
- 👤 14/11: **"Sim, liga"** — ligar o `ATLAS_PREPARE` na 7100 e trocar a regra no `CLAUDE.md` (feito na branch: `iniciar.sh` vem com `ATLAS_PREPARE=1`, `ATLAS_PREPARE=0` desliga; bateria passa `0`). Vale na 7100 quando a mestre juntar no `main` e reiniciar. ❓ Ainda aberto: limpeza do que o addon adicionou (hoje nada é apagado).
- 👤 14/11: legendado de filme/série entra **no mesmo limite de 12**.
- 👤 14/11 (ouvido pelo usuário no Nuvio do Windows, porta 7124): mesmo torrent com "Dual Áudio" no post do Comando e "LEGENDADO" no arquivo do RedeTorrents (espelhos) = **legendado** (Casa do Dragão, Stranger Things 4, Pecadores: inglês). Vale em qualquer ordem das fontes.
- 👤 14/11 (pergunta da mestre): próxima frente = a lista (três respostas dos Objetivos juntas: versões repetidas; não toca marcado no fim; legenda PT abaixo do dublado em filme/série). Depois: prova pela página/MediaInfo em todas as fontes (ler trilhas do arquivo pelo TorBox exigiria adicionar à conta na busca: proibido).

## Frente X — prova de idioma pela página/MediaInfo em todas as fontes — em andamento (sessão `frente-x-prova`)
- 👤 14/11 (pergunta da mestre): seguir já, em paralelo com a W: ler MediaInfo/texto do post em toda fonte que o mostra, junto com as trilhas do Aniraws; medir custo em tempo antes. Sem mexer na conta TorBox.
- ✅ 14/11 medição (HTML real ao vivo, só leitura; **corrigida** depois do aviso do usuário): **Comando** traz "»INFORMAÇÕES«" com `Idioma:`/`Legenda:` (5 de 5 termos); **RedeTorrents** traz o cartão "Idioma / Áudio" (sem dois-pontos) em **12 de 12** posts atuais (as fixtures antigas não tinham, por isso a 1ª conclusão "0/8" estava errada); nos dois a página já está aberta: **custo 0**. **Nyaa**: 7 de 10 páginas de release "multi" trazem `Audio:`/`Subtitles:` (ToonsHub e afins), ~0,4–0,5 s por página, até 4 em paralelo depois do RSS (não passa o tempo do Comando); nos testes reais de Jujutsu/Frieren os escolhidos eram de outro formato (sem indício). **Baixe Torrent**: nenhum rótulo de idioma (só "Dual Áudio" no título), nada a ganhar. **Knaben/ApiBay**: só lista, sem página com idioma.
- ✅ Feito: `pageLanguage` (`language.ts`) + hints (`audioPt`, `subPt`, novo `audioOther`) no Comando, RedeTorrents e Nyaa. Dual Áudio do site BR sem prova continua PT (não mudou).
- ❓ Para a mestre/W (`rank.ts`, fora do meu escopo): usar `hints.audioOther` para NEGAR o PT de fonte BR (como `fileSaysNoPt`), e `hints.subPt` já entra na regra de legenda.

## Fila cheia do ATLAS_PREPARE — ✅ 14/11 (mestre)
- ❌ Visto pelo usuário (Black Clover 1x1 720p Aniraws): o clique deu "fila cheia" (1080p recém-pedido + dublado do teste da frente Y parado sem seeders), mas a lista dizia "abrir manda o TorBox baixar".
- 👤 14/11 "Sim, corrige": ✅ a lista diz "⏳ Fila cheia (N baixando no TorBox)" e item parado sem seeders há mais de 30 min (`created_at`) sai do limite (`countsInLimit` em `play.ts`, usado também pelo handler). `test/fila-cheia.test.ts`; 463 testes. Na 7100: o 720p voltou a "abrir manda baixar" (o parado saiu do limite).

## Frente AA — limpeza do que o addon adicionou — ✅ 14/11 (branch `claude/frente-aa-limpeza-e49e6e`)
- 👤 14/11: pode apagar **só os parados** (sem seeders há mais de 24 h) do registro `atlas-preparados.local.json`; o que ficou pronto **fica** na conta (recusada a proposta "pronto há 7 dias").
- 👤 14/11: **automático** (não botão no `/painel`): confere quando a conta já foi lida com `ATLAS_PREPARE` (lista ou GET do `/play`), no máximo a cada 10 min, sem timer.
- ✅ `src/cleanup.ts` + `TorBox.remove` (`controltorrent` delete); `test/limpeza.test.ts` (7); 472 testes. Regra do `CLAUDE.md` atualizada.
- 🔶 Não testado na conta real (nenhuma chamada que apague foi feita). Black Clover (85802360, parado desde 14/11 10:08) deve sair sozinho a partir de 15/11 10:08, quando a 7100 rodar este código e alguém buscar/clicar.

## Frente AB — limpeza pelo "visto parado" + idioma da página nega PT — ✅ 14/11 (branch `claude/frente-ab-idioma-11fce3`)
- 👤 14/11: as 24 h da limpeza contam desde que o addon **viu** o item parado sem seeders (não desde `created_at`). `stalledSince`/`stalledSeen` no registro `atlas-preparados.local.json`; voltou a andar = zera; sem olhar a conta por mais de 2 h = recomeça (não prova "contínuo"); registro que não grava = contagem em memória (reinício recomeça, nunca apaga antes). `test/limpeza.test.ts` (+5).
- 👤 14/11 (perguntado pela frente AB): post BR "Dual Áudio" cuja página diz áudio sem português (`hints.audioOther` sem `audioPt`) **perde o PT de todo**: some, ou fica 💬 legendado se a página der legenda PT. Já era o comportamento do `rank.ts` (frente X); agora travado por `test/idioma-pagina-rank.test.ts`.
- ✅ Exemplos reais (Comando, 1000 posts recentes olhados, 2 casos; página diz "Idioma : Inglês / Legenda : Português", título CAMRip "Dual Áudio"): `coracao-selvagem-torrent-2026-dual-audio-dublado-1080p`, `your-mother-your-mother-your-mother-torrent-2026-dual-audio-dublado-1080p`.
- 🔶 Black Clover: com este código a contagem recomeça quando a 7100 o vir parado (sai ~24 h depois disso).

## Etapa 5 — Legendas — frente J ✅ código e teste real (13/11, branch `claude/frente-legendas-791482`; ver `ESTADO.md` "Legendas — frente J")
- 👤 13/11: provedor = **OpenSubtitles v3 público do Stremio, sem chave** (recomendado pelos números: 200 sem Cloudflare, BB 2x3 5 pt-BR + 8 pt, Batman 6 + 6, `.srt` UTF-8 com CORS `*`). OpenSubtitles.com REST (chave + cota) e SubDL (Cloudflare) ficaram fora.
- 👤 13/11: **legendas de anime entram** (kitsu → IMDb do episódio pelo Kitsu).
- ✅ `url` direta do provedor, sem proxy (CORS `*`, `.srt` já em UTF-8).
- ✅ 13/11: no `main`, 7100 reiniciada e conferida pela mestre. Falta o usuário reinstalar no Nuvio do Windows e ver a legenda PT num episódio. 🔶 Extras (`videoHash`/`filename`) do Nuvio para Windows não verificados; a ordem por hash só foi vista em teste simulado.

## Frente N — instância de TESTE para o simulador do NuvioOS — ✅ código feito 14/11 (`docs/TESTE-NUVIO.md`)
- ⛔ Falta: o NuvioOS tocar no simulador (`http://127.0.0.1:7120/teste/manifest.json`) e a mestre cruzar o relatório com `teste-nuvio.log`.
- 🔶 Sobras: sem TMDB nesta instância (de propósito: não lê chave); vídeo sem áudio; ⚡ e arquivos do pacote são falsos (não substituem o teste com TorBox real no Nuvio do Windows).

## Frente AD — Nyaa: ordinal de temporada + medição — ✅ feita 14/11 (`docs/MEDICAO-NYAA.md`)
- ✅ `(1º/1° Temporada)` reconhecido (`match.ts` `SEASON`, `test/nyaa-ordinal.test.ts`). 2 dublados só do Nyaa em 6 animes; 0 legendas exclusivas.
- 🔶 Sobra: ordinal com faixa de episódios "(13-22) - (3° Temporada)" não tratado.

## Frente AH — hospedar na Oracle (14/11, branch `claude/frente-ah-oracle-0d5825`)
- 👤 14/11: **Oracle Cloud Always Free, região São Paulo**, VM mantida fora do recolhimento por ociosidade com **keep-alive de carga (opção 2)**, ciente do risco de violar os termos e ter a conta encerrada. Agente prepara tudo; o usuário faz cadastro, cartão, termos, console e cola o que for preciso. Agente nunca cria conta, aceita termos, digita senha/cartão nem lê a chave do TorBox.
- ✅ Código: `src/config.ts` (`ATLAS_PORT`/`PORT`, `ATLAS_HOST`, `ATLAS_DATA_DIR`, `ATLAS_ACCESS_KEY`, `ATLAS_TOKEN_SECRET`), `X-Forwarded-Proto` só de 127.0.0.1 (`server.ts`); `test/servidor.test.ts`.
- ✅ Pacote `deploy/oracle/` (instalador, systemd, Caddy+DuckDNS, firewall, keep-alive 25%/núcleo) e guia `docs/DEPLOY-ORACLE.md`.
- 🔶 `ATLAS_PREPARE=0` na VM por padrão (recomendação); ❓ confirmar com o usuário.
- ✅ Executável do Mac `deploy/oracle/subir-oracle.command` (OCI CLI: rede, VM com nova tentativa sem vaga, orçamento; gh: deploy key só leitura; .env pela entrada do ssh). 🔶 não testado com conta real.
- Falta: usuário rodar o executável (ou o guia manual); validar `/health`, fontes no IP de datacenter e tocar no Nuvio. Instalador não rodado numa VM real.
- ⛔ 14/11: cadastro da Oracle no Brasil exige CNPJ (só "Corporate"); usuário sem empresa. 👤 14/11: **Google Cloud e2-micro** (us-central1, sem keep-alive; MEI recusado). Executável `deploy/google/subir-google.command` + guia `docs/DEPLOY-GOOGLE.md`; comum em `deploy/vm/` (keep-alive só com `ATLAS_KEEPALIVE=1`). 🔶 IP externo da e2-micro: cobrança não confirmada em fonte oficial (alerta de 1 cobre). Não testado com conta real.

## Frente AI — conferência pós-VM (21/11, sem código)
- ✅ `ATLAS_PREPARE=1` ligado na VM (confirmado por SSH: variável no `/etc/atlas/atlas.env` e log de partida do serviço).
- ✅ Busca BR a partir da VM: comando, redetorrents e baixetorrent respondem (log) e a lista traz releases BR (AoT 1x5 dublado). Nyaa dublado (`[IceBlue] … [PT-BR][Dublado]`) aparece pela VM.
- ✅ 👤 21/11: tocou pela URL da internet no Windows e no celular. ✅ 👤 21/11: legenda PT no Windows.
- ❓ Limpeza do Black Clover (85802360): a VM não tem registro de preparados; o registro com os 2 itens de 14/11 é só do Mac e a 7100 está desligada. Não lido na conta (chave não é do agente). Se ainda estiver na conta, o usuário apaga à mão ou liga a 7100 uma vez (decisão 👤 pendente).

- 👤 21/11: depois da frente AI, projeto liberado só no Drive (`~/.local/bin/icloud liberar`) para economizar espaço; `dados.nosync/` e `node_modules.nosync` ficam no Mac.

## Frente AL — instalar igual Torrentio/Comet/Meteor (👤 01/12) ✅ feita na branch, falta juntar
- 👤 01/12 "Perfeito, vamos fazer assim,, igual as refewrencias": cada pessoa põe o **próprio TorBox** numa página pública de configurar; a página monta o link no navegador (config dentro do link) e o botão de instalar. A chave do TorBox do dono sai da VM.
- ❓ (a frente pergunta) manter senha da família no link (recomendação da mestre: sim, a VM é fraca) ou aberto como as referências; destino de `ATLAS_PREPARE`/limpeza por pessoa.
- 👤 01/12 (respostas à frente): link **aberto**, sem senha da família · `ATLAS_PREPARE`/registro/limpeza **desligados** no modo por link · modo antigo (chave na VM + chave de acesso) **sai**: todos instalam pela página.
- Sobras: `deploy/vm/finalizar.sh` ainda pergunta a chave do TorBox e o ATLAS_PREPARE (inofensivo: o cli ignora com aviso); `scripts/iniciar.sh`/`endereco.ts` (7100) ainda leem o Chaveiro e a chave de acesso.
- Frente grande (contrato com o Nuvio, `/play`, tokens): Opus alto, plano escrito + revisor antes do código; abrir depois que o limite semanal renovar (94% em 01/12, renova 09:00 UTC) e depois da AK.

## Frente AM — proteger a VM, sobras da AL, Torrent dos Filmes (👤 01/12 "Faz 1, 2 e 4") ✅ feita na branch, falta juntar
- 1 ✅ fila curta na busca (4 + 8; lotado = vazio na hora) e cache LRU com teto; memória medida (ESTADO).
- 2 ✅ `finalizar.sh`, `iniciar.sh`, `endereco.ts`, `DEPLOY-GOOGLE.md`, `CLAUDE.md` no modo por link (👤 01/12).
- 3 (sem o que fazer, 👤).
- 4 ✅ `/subtitles` malformado já dava 200 vazio (frente AF); Torrent dos Filmes implementada (só filme, `TDF_URL`).
- Sobra: `access.ts`/`loadAccessKey` e `config.accessFile` seguem no código (só valem com `ATLAS_ACCESS_KEY`; o teste da instância de teste cita o nome). Não tocado no Nuvio.

## Frente AO — lista rica, filtro de log, ícone (👤 01/12 "ficou top gostei" / "tOP BELEZA" / "waifu beleza") ✅ feita na branch, falta juntar
- 1 ✅ `techOf` (`src/tech.ts`): codec H.264/HEVC/AV1, HDR10/HDR10+/Dolby Vision/SDR, origem WEB-DL/WEBRip/BluRay/Remux/HDTV/DVDRip, serviço (NF, AMZN, DSNP, HMAX, ATVP, PCOK, HULU, CR, MAX só junto de WEB), canais 2.0 (só colado a codec de áudio)/5.1/7.1 e Atmos; nada do que não está escrito.
- 3 ✅ `scrubLog`/`installLogScrub` (`src/scrub.ts`), testes com casos reais em `test/frente-ao.test.ts`.
- ícone ✅ `logo` no manifest (PNG 256). 👤 01/12: nome "Atlas".
- ❓ Se o Nuvio/Stremio mostram o `logo` não foi conferido (só o usuário reinstalando). `background` não foi posto (sem arte pensada para fundo).

## Frente AP — JoJo T6 (Steel Ball Run) dublado pelo Nyaa ✅ feita na branch `claude/dreamy-gagarin-81d9b6` (03/12), falta juntar
- ✅ Busca `<nome do IMDb> SxxEyy` no Nyaa para anime com `asImdb`; casamento pelo nome do IMDb só com SxxEyy da temporada do IMDb; "A: B" invertido; lista "Audios (N):" do VARYG; +2 páginas de multi-áudio. Teste `test/nyaa-jojo.test.ts` (fixtures reais). Medição `docs/MEDICAO-JOJO-AP.md`.
- ⛔ Não conferido: VM, Nuvio, `/play` com TorBox nesses releases (`via: 'imdb'`).
- ✅ Stone Ocean (T5): frente AQ.

## Frente AQ — JoJo T5 (Stone Ocean) por pacote ✅ feita na branch `claude/zen-nash-a37af7` (03/12), falta juntar
- ✅ Part 1 com áudio PT (aKraa e Anime Time, pacotes; Aniraws e Nyaa), Part 2/3 com legenda PT (Erai, pacotes). Teste `test/stone-ocean.test.ts` (fixtures reais do Nyaa e do Aniraws). Medição `docs/MEDICAO-STONE-OCEAN-AQ.md`.
- ⛔ Part 2/3 dublada não existe publicada (Nyaa, Aniraws, fontes BR, TheRARBG, Knaben): só a Netflix tem.
- ⚠️ Nyaa ~1 s mais lento com a 4ª consulta (4–5,4 s numa rodada do Mac). Medir na VM depois de publicar; se passar do prazo com frequência, a consulta `Multi` pode ir só para anime com `asImdb`.
- ⛔ Não conferido: VM, Nuvio, `/play` com TorBox nesses pacotes (só `pickFile` com listas montadas das páginas).

## Autohost no Apple TV (03/12, só plano: `docs/PLANO-AUTOHOST-APPLETV.md`)
- 🔶 App separado com servidor não fica em segundo plano no tvOS; o caminho viável é o Atlas embutido no NuvioOS (JavaScriptCore).
- 👤 03/12: **"deixa de lado por enquanto"**. Não abrir frente sem novo pedido.

## Frente AS — episódio oficial no YouTube (👤 04/12 "Abre a frente") ✅ estudo feito, sem código
- Estudo e medição: `docs/ESTUDO-YOUTUBE-OFICIAL-AS.md`. Never Give Up `tt26743807` 1/20/40: os 3 episódios achados no canal oficial do iQIYI (busca 1,1–1,2 s, sem chave); legenda em faixa ar/zh/en/…, **sem pt**.
- Clientes: NuvioTV Android "full" toca `ytId` no app; Play Store e fork tvOS vatax3 abrem o app do YouTube; Orivio toca; fork tvOS bobsupra descarta. NuvioOS e Nuvio para Windows ❓.
- Achado: canais oficiais em português (WeTV Portuguese, iQIYI Portuguese, MangoTV Portuguese, Huace Croton TV Português, Crunchyroll Brasil) com "Dublado"/"PT DUB"/"Legendado PT-BR" no título.
- ❓ (pergunta da frente ao usuário) implementar a fonte "YouTube oficial" (lista fixa de canais, `ytId`, sem chave)?

## Frente AT — Telegram como fonte (04/12, só estudo: `docs/ESTUDO-TELEGRAM-AT.md`)
- 👤 04/12: teste real feito com a **conta principal** do usuário (recomendado era conta de teste); login rodado por ele no terminal; sessão só em `dados.nosync/telegram-sessao.local.json`.
- ✅ Fluxo inteiro funciona (busca no grupo → canal → `Never Give Up Ep 01` em ~2 s; Range/seek por ffprobe/ffmpeg). O link da moderação (`/11394`) aponta para outra obra: buscar `<título> Ep NN` no canal. Vídeo legendado (legenda queimada), não dublado. 0,44 MB/s sequencial, ~2 MB/s com 4 pedidos paralelos.
- Recomendação: não implementar na VM (1 GB/mês de saída; sessão = conta inteira; legendado + aviso da fansub). Se quiser: só uso pessoal na 7100 com a sessão em `dados.nosync/`.
- 👤 04/12 (respostas à recomendação): **banda** → tentar o TorBox no lugar da VM (o TorBox lista o hoster "Telegram", `t.me`, só canal/grupo público: ele baixa e dá o link dele, o vídeo não passa pela VM); **segurança** → só o usuário vai usar; login feito no site na hora, com os dados da própria pessoa, e a sessão fica **só no link** (a VM não guarda), se possível sem acesso de outras pessoas; **conteúdo** → legendado não é problema (o addon já aceita), só registrar.
- ✅ 04/12 TorBox baixa do Telegram: `webdl/createwebdownload` com `t.me/VariadosReservaRaposa/9035` → pronto em ~51 s, `checkcached` acha depois, link do CDN com Range a 17,9 MB/s, ffprobe ok. O `mylist?id=` pode vir velho ("downloading 0%"): decidir por `checkcached`. Recomendação revista: implementar só para o usuário (busca pela sessão no link + `/play` pelo `webdl`), Opus alto. 👤 04/12 "Pode abrir": frente de código aprovada (Opus 5.5 alto; base = branch da AT, que tem o estudo e os scripts; brief em `docs/ESTUDO-TELEGRAM-AT.md` §5).
- Revogar a sessão "Atlas teste AT" quando não for mais usar.

## Frente AW — Telegram como fonte (código, 04/12, branch `claude/frente-aw-telegram-03e3bc`)
- 👤 04/12 api_id/api_hash: **o da própria pessoa**, digitado na página, vai cifrado no link (VM não guarda).
- 👤 04/12 login: **telefone + código (+ 2FA) e QR**, os dois.
- 👤 04/12 canais: **lista no link** (padrão `VariadosReservaRaposa`), sem grupo e sem busca global.
- 👤 04/12 limite de 100 links/dia do TorBox: **sem contador nosso**; reaproveita o que já está na conta; recusa = aviso e 1 h sem pedir.
- 👤 04/12 cifrar a sessão no link com o segredo da VM: **sim** (o mesmo link vale em todos os aparelhos, que falam com a mesma VM).
- Falta: mestre juntar e publicar na VM (`npm ci`: dependências novas `telegram` e `qrcode`); teste real pelo usuário (login, busca, 1º `/play` adiciona 1 item no webdl da conta dele); conferir no 1º teste se o `webdl/mylist` traz `hash` ou o link (senão, reinício pode repedir o post).
- Sobras: trocar canais pede login de novo (não há "editar canais" sem a sessão); GramJS arquivado → `teleproto`.
- ✅ AW2 (04/12, branch `claude/frente-aw2-telegram-a1dbb5`): revisões corrigidas com testes (635); teste real do usuário: login, busca (1 achado, 2,6 s) e `/play` (302) ✅; `webdl/mylist` casa pelo `hash`/link (o post já na conta não foi pedido de novo) ✅.
- Falta: mestre juntar e publicar na VM (`npm ci`); tocar no Nuvio pela VM (o login lá faz uma sessão nova: o link da 7140 não abre na VM, outro segredo).
- 🔶 Lacuna: com a lista cheia, um ⏳ do Telegram pode empurrar para fora um legendado de torrent já ⚡ (escolha de ordem, não mexida).
- Revogar no Telegram (Configurações → Dispositivos) as sessões de teste "Atlas teste AT" e a da AW2 ("Atlas (addon)", criada na 7140) quando não forem mais usadas.
## Frente AV — recuo "sem PT" (👤 04/12) ✅ feita na branch `claude/frente-av-sem-pt-59b6d6`, falta juntar
- 👤 04/12 (na mestre): "Realmente, podemos optar por essa opção ai, so se realmente nao tiver as outras tlg?" → mostrar no fim os melhores releases em outra língua **só quando não houver nenhum** com áudio ou legenda PT; a legenda PT vem à parte pela rota `/subtitles`.
- 👤 04/12 (pergunta da frente AV): **CAM/TS/telesync com PT não conta como "tem PT"** ("CAM não conta"): o CAM fica primeiro e os bons sem PT entram abaixo dele.
- ✅ `rankAll` (`rank.ts`): até 3 (`NO_PT_MAX`), 720p+, nunca CAM/TS (`isCamRip`), dublagem estrangeira sem MULTi por último (`foreignDubOnly`), um por resolução + áudio; `noPt` no `Candidate`; `finalize` nunca deixa um 🌐 ⚡ subir acima de PT ⏳. Rótulo `🌐 Sem PT · áudio EN/FR…/MULTi/áudio original` (`otherAudioLabel`), `bingeGroup` `sem-pt`; mesmo `/play`/⚡. Teste `test/frente-av.test.ts`. Medição: `docs/MEDICAO-SEM-PT-AV.md`.
- 👤 04/12: "Podemos fazer assim Legenda PT (AtlasSubs) tlg?" → ✅ no recuo, o handler pergunta à própria rota `/subtitles` (teto 1,5 s, em paralelo com o checkcached) e, se achou legenda PT, o item diz `🌐 Sem PT · áudio … · 💬 Legenda PT (AtlasSubs)`; sem legenda ou demorou, não promete. Medido: Normal e Imaginary com o rótulo (Normal 4,1 s no total, local).
- ❓ (sobra, sem pedido) nome com lista de idiomas que inclui "Por" ("Interstellar 2014 Eng Fre Ger Ita Por Spa … Remux") não é lido como áudio PT (`language.ts`) e no recuo sai "Sem PT".
- 👤 04/12 (pergunta da frente AS): implementar a fonte "YouTube oficial" → **"Sim, medir VM antes"**: primeiro medir busca e `/watch` a partir da VM; o código só depois da medição.
- ✅ VM medida (04/12, §4b do doc): rajada de buscas → `google.com/sorry` a partir da 6ª (passa em ~2 min); 1 busca a cada 10 s passa; `/watch` da VM (EUA) não serve para dizer se toca no Brasil.
- ❓ (próxima pergunta da frente ao usuário) implementar com limite de 1 busca a cada ~10 s e cache de 24 h, sabendo que em uso simultâneo o YouTube pode só aparecer na 2ª abertura?
- ✅ Acréscimo (👤 04/12 pela mestre, "addons que já fazem legenda por IA"): §3b do doc. 7 addons lidos (SubMaker, luizsilva/ElfHosted, Guy-Builds, double-subtitles, Subtitle Translator V3, Subtito, llm-subtrans): fonte EN do OpenSubtitles, chave da IA **da pessoa no link**, Gemini Flash/Flash-Lite padrão (cota grátis), cache em disco por episódio, legenda "traduzindo…" e reescolher. Medido: o YouTube não entrega a faixa EN nem a `tlang=pt` ao servidor (0 bytes / 429, exige token do app); Never Give Up não tem EN no OpenSubtitles → para ele não há legenda PT por IA hoje.
- ❓ (depois da pergunta da fonte) legenda PT por IA com chave Gemini da pessoa no link, só onde houver EN no OpenSubtitles?
- 👤 04/12 (resposta à frente AS): **"Sim, implementa"** a fonte YouTube oficial (limite de 1 busca a cada ~10 s, cache 24 h) **e** a legenda PT por IA: "usa [as legendas que existem], mesmo que não seja em inglês, e traduz pra PT-BR" (Never Give Up: tcheco no ep. 1, tcheco/malaio no ep. 20).
- 👤 04/12 (pergunta da frente AS): tradução da legenda por **Gemini com a chave de cada pessoa no link** (junto do TorBox, mesmas regras da AL: nunca em log/arquivo/Git); sem chave, sem legenda por IA.
- ✅ Implementado na branch (04/12): fonte YouTube oficial + legenda PT por IA (doc §6). 572 testes. Medido na 7133: Never Give Up 1/20/40, The Untamed 1, Go Ahead 10, Fairy and Devil 1 com vídeo oficial em 1,2–2,9 s.
- ⛔ Falta (não feito pela frente): tocar no Nuvio Windows/Android/NuvioOS; tradução com o Gemini real (o usuário põe a chave dele na página); publicar na VM (mestre). ❓ A legenda do OpenSubtitles fica no tempo do vídeo do YouTube?

### Frente AX — YouTube trava no Nuvio para Mac (04/12)
- ✅ Causa (código do app lido): o Nuvio desktop 1.1.41 (Mac e Windows, mesmo app) extrai o vídeo do YouTube dentro dele e o player fica preso em "Iniciando stream…". Defeito do app, não do Atlas. Não dá para separar desktop de Android pelo pedido (os dois chegam como `okhttp/4.x`). Detalhes: `docs/ESTUDO-YOUTUBE-OFICIAL-AS.md` §1.
- 👤 04/12 (pergunta da frente AX): opções eram abrir no navegador (`externalUrl`), esconder o YouTube ou deixar como está → **"Deixar como está"**: continua só `ytId` (toca no Nuvio Android TV "full"; no computador trava). Nenhum código mudado.
- 🔶 O código público do Nuvio (`cmp-rewrite` de 04/12) já põe o desktop para abrir o YouTube fora (`EXTERNAL`): numa versão nova do app desktop isso pode passar a abrir no navegador sem mudar o Atlas. Conferir ao atualizar o app.
