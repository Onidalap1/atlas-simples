# Anime nas fontes brasileiras — medição (frente L, 13/11/2026)

Só medição: o comportamento do addon não mudou. Rede real, este Mac, GET simples pelo caminho das fontes (`sourceFetch`, DoH quando o DNS da operadora falha). Nenhum 403 nem desafio do Cloudflare. Scripts descartáveis fora do Git.

**Como foi medido.** (1) Busca crua nos três sites com nomes em inglês, romaji e português (14 termos), lendo os cards pelo `parseSearch` de cada fonte. (2) As fontes de verdade (`searchWith` + `rank`) com as consultas que o addon montaria:
- `kitsu`: `resolveQuery('anime', kitsu:…)` real. Título romaji, apelidos do Kitsu, episódio **absoluto e sem temporada**. É o que aconteceria se `types` passasse a incluir `anime`.
- `imdb`: `resolveQuery('series'|'movie', tt…)` real (Cinemeta). **Esse caminho já roda hoje** quando o Nuvio abre o anime pelo catálogo do Cinemeta.
- `+pt`: o mesmo com `altTitles` = o título pt-BR que o TMDB daria. 🔶 Escrito à mão, sem chamar o TMDB: a chave fica no Chaveiro.

Legenda: ✅ episódio/temporada certa · ⚠️ falso positivo (obra ou temporada errada) · ⛔ o site tem e o addon perde · — o site não tem.

## O que os sites têm (cards da busca)

| Título | Comando | RedeTorrents | Baixe Torrent |
|---|---|---|---|
| One Piece (anime 1999) | "One Piece Completo – Dual Áudio / Dublado"; filmes Dual | "One Piece - Completo [1999] {Dual Áudio}"; filmes Dual; "One Piece [1997] Legendado" | só filmes e a série live action |
| Naruto / Shippuden | Shippuden 1ª–5ª "Dual"/"Dublado"; Naruto Clássico 1ª Dual | Naruto 1ª/3ª Dual, Clássico 1ª–9ª "Dublado"; Shippuden 1ª–2ª Dual, 9ª Dublado, 8ª e 10ª–18ª Legendado | — |
| Frieren | — | "Frieren e a Jornada para o Além [2023] {Dublado}", "Sousou no Frieren [2023] {Dublado}" (magnet por episódio, ToonsHub "Portuguese Dubs") | "Frieren e a Jornada para o Além 1ª Temporada" (pacote Dual Áudio) e 2ª (por episódio, "Multi Áudio") |
| Solo Leveling | — | 1ª e 2ª Temporada Dual; "Solo Leveling [2024] {Dublado}" | 1ª (Multi Áudio) e 2ª (por episódio) |
| Diários de uma Apotecária | — | só "Kusuriya no Hitorigoto - Legendado" | "Diários de uma Apotecária" 1ª e 2ª Temporada (nome PT, sem "Os") |
| Demon Slayer | "Kimetsu no Yaiba 1ª Temporada Completa Dual/Dublado"; filmes | "Demon Slayer - Kimetsu no Yaiba - 1ª Temporada" Dual; filmes | só o filme Castelo Infinito |
| Jujutsu Kaisen | só o filme 0 | 2ª Temporada (Dual/Dublada, por episódio) e o filme 0 | 1ª (pacote), 3ª (por episódio, "Multi-Audio") e o filme 0 |
| A Viagem de Chihiro (filme) | "A Viagem de Chihiro BD 1080p Legendado" | "A Viagem de Chihiro [2001] {Dublado}" (rótulo "Dual Audio pt-BR jp") | — |

**Como é o nome.** Quase sempre em português ou no nome mais conhecido no Brasil ("Frieren e a Jornada para o Além", "Diários de uma Apotecária", "Naruto Clássico"), por **temporada** ("2ª Temporada") e raramente com SxxEyy no título do post. O romaji só aparece às vezes ("Kimetsu no Yaiba", "Sousou no Frieren"). A marca de dublagem é a dos filmes: "Dual Áudio", "Dublado", "Dublada" no card ou no rótulo do magnet. ✅ No Brasil, "Dual Áudio" de anime é PT-BR + JP (Chihiro: "pt-BR jp"). A Baixe Torrent usa "Multi Áudio/Multi-Audio" nos animes recentes. O `language.ts` não conta isso como PT (certo: pode não ter PT).

## O que o addon faria (`searchWith` + `rank`, streams com áudio PT)

| Título (episódio) | kitsu | kitsu+pt | imdb (já roda hoje) | imdb+pt |
|---|---|---|---|---|
| One Piece E1 / S1E1 | ⚠️ C 8 · R 8 · B 3, **todos a série live action da Netflix e "LEGO One Piece"** | ⚠️ igual | ⚠️ C 5 · R 3 · B 2, live action e LEGO | ⚠️ igual |
| Naruto Shippuden ep 33 = S2E1 | ⚠️ C 2 (1ª ⚠️ e 2ª ✅) · R 2 (idem) | ⚠️ C 4 (+4ª e 5ª ⚠️) | ✅ C 1 · R 1 (2ª temporada) | ✅ igual |
| Naruto S1E1 | ⚠️ C 1 (Shippuden 5ª) · R 5 (1ª ✅; 3ª, 8ª, 9ª ⚠️) | ⚠️ igual | R 2: 1ª ✅ + **Shippuden 1ª ⚠️**; C 0 | C 1 ✅ ("Naruto Clássico") · R 2 (idem) |
| Frieren S1E1 | ⛔ 0 | ⛔ 0 | ⛔ 0 | ⛔ 0 |
| Solo Leveling S2E1 | 0 (título "Ore dake Level Up na Ken: Season 2 - …") | ⚠️ R 2 (2ª ✅, 1ª ⚠️) | ✅ R 1 (2ª); B ⛔ | ✅ R 1; B ⛔ |
| Apotecária S1E1 | ⛔ 0 | ⛔ 0 | ⛔ 0 | ⛔ 0 |
| Demon Slayer S1E1 | ✅ C 1 · R 1 (mesmo hash `2f829a`) | ✅ igual | ✅ R 1; C 0 (busca "Demon Slayer: Kimetsu…", card "Kimetsu no Yaiba…") | ✅ R 1 |
| Jujutsu Kaisen S1E1 | ⚠️ **R 4, todos da 2ª temporada** | ⚠️ igual | 0 (R não tem a 1ª; B ⛔) | 0 |
| A Viagem de Chihiro | ⛔ 0 | ⛔ 0 | ⛔ 0 | ⛔ 0 (R tem o dublado) |

C = Comando, R = RedeTorrents, B = Baixe Torrent. Tempo de cada fonte: 0,1–5,3 s (Comando 1,1–5,3 s; RedeTorrents 0,1–2,5 s; Baixe Torrent 0,6–2,9 s). É o mesmo das séries.

## Por que erra ou perde (causa medida em cada caso)

1. **Kitsu não tem temporada.** A consulta `kitsu` vem só com o episódio absoluto. O `episodeFit` aceita **qualquer** "Nª Temporada" como pacote (Jujutsu S1E1 recebeu 4 pacotes da 2ª; Naruto ep 33 recebeu a 1ª, 4ª e 5ª). ✅ O próprio Kitsu dá `imdb_id` + `imdbSeason`/`imdbEpisode` em **9 de 9** casos medidos (One Piece 1→S1E1, Shippuden 33→S2E1, Solo Leveling S2 1→S2E1, Chihiro → `tt0245429` filme). A frente J já usa isso nas legendas.
2. **Obra errada que começa com o mesmo nome** (já acontece hoje no caminho IMDb): "ONE PIECE: A Série" (live action), "LEGO One Piece: A Série", "Naruto Shippuden" para "Naruto". O `titleMatches` aceita o título contido no nome.
3. **Baixe Torrent: "Título original" em japonês** (呪術廻戦, 葬送のフリーレン, 俺だけレベルアップな件). O `sameOriginal` (frente K, que filtra derivados) descarta **todo post de anime**. Por isso Frieren, Solo Leveling e Jujutsu dão 0 nela, mesmo com o card certo aberto.
4. **RedeTorrents: card de anime sem marca de temporada** ("Frieren e a Jornada para o Além [2023]"). O `episodeFit` do card dá `unknown`, o post não é aberto, e dentro dele há magnet por episódio (S01E01 … com "DUAL ÁUDIO").
5. **Filme: ano do Cinemeta ≠ ano brasileiro.** Spirited Away tem 2003 no Cinemeta e 2001 no site; a regra de ±1 ano derruba o post. No Kitsu o ano é 2001, mas a consulta é `anime` com episódio 1 e o card do filme dá `unknown`.
6. **"Episódio 01" por extenso** (Baixe Torrent) não é lido: cada magnet de episódio vira "pacote" da temporada. Hoje isso não aparece porque esses posts são "Multi Áudio" (não contam como PT).

## O pt-BR do TMDB e os apelidos do Kitsu ajudam?

- **TMDB pt-BR:** é essencial na Baixe Torrent e ajuda no Comando (o romaji "Sousou no Frieren" dá 0 card na Baixe Torrent; "Frieren e a Jornada para o Além" acha). Ele achou "Naruto Clássico" no Comando e "Solo Leveling" a partir do título do Kitsu. 🔶 Não conferido qual nome exato o TMDB devolve para cada anime ("Os Diários…" ou "Diários…"). Hoje o `meta.ts` só busca o pt-BR para id IMDb, e o caminho Kitsu → IMDb da causa 1 já resolveria isso.
- **Apelidos do Kitsu:** ajudaram em um caso ("Demon Slayer: Kimetsu no Yaiba" é apelido, "Kimetsu no Yaiba" é título). No resto são em inglês ("The Apothecary Diaries", "Frieren: Beyond Journey's End"), e os sites brasileiros não usam o nome em inglês. Ganho pequeno.

## Recomendação

**Vale ligar, mas não do jeito simples.** Pôr `anime` em `types` de hoje dá mais falsos positivos que acertos. Na medição: Jujutsu S1E1 só com 2ª temporada, One Piece só com live action/LEGO, Naruto com 3–4 temporadas erradas. O caminho com pouco risco é:

1. **Kitsu → IMDb** para as três brasileiras. Usar `imdb_id` + `imdbSeason`/`imdbEpisode` do Kitsu e buscar como `series`/`movie` (com o pt-BR do TMDB). Isso resolve a falta de temporada e o episódio absoluto. Com isso, o resultado fica igual ao da coluna `imdb+pt`: ✅ Naruto Shippuden S2, Naruto S1, Solo Leveling S2, Demon Slayer S1.
2. **Casar a obra sem derivados**: release que é a obra pedida **seguida** de "A Série", "LEGO", "Shippuden", "Live Action"… não casa. Corrige One Piece e Naruto, e **já é falso positivo hoje** no caminho IMDb.
3. **Baixe Torrent: original sem letra latina não reprova** o post (o card e o título PT já casaram). Recupera Frieren 1ª (Dual Áudio) e outros.
4. **RedeTorrents: abrir também o card sem temporada** quando a obra casa (série/anime). O episódio sai do rótulo do magnet (S01E01). Recupera Frieren dublado por episódio. Custa um post a mais.

Fontes: **RedeTorrents** é a melhor (mais anime dublado, rótulo por episódio, 0,1–2,5 s). **Comando** tem clássicos (Naruto, Shippuden, Demon Slayer, One Piece Completo) e é lento (até 5 s). **Baixe Torrent** só ajuda com as correções 3 e TMDB, e quase tudo nela é "Multi Áudio", que não conta como PT.

**Risco de falso positivo** depois de 1–4: baixo, igual ao das séries de hoje. Sobra o pacote enorme ("One Piece Completo", "Naruto Shippuden – Todas as Temporadas"), que só aparece como pacote rotulado, e a temporada brasileira que não bate com a do IMDb. No Shippuden, "9ª Temporada" do site pode não ser a S9 do IMDb: não conferido episódio a episódio 🔶. Sem a correção 1, o risco é **alto**.

⛔ Não medido: tocar no Nuvio; Chihiro continua perdido pelo ano (causa 5, que vale para filmes em geral).
