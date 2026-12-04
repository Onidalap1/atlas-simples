# Medição: catálogo de anime próprio (AniList + TMDB + id do Kitsu) — frente AR

Data: 04/12/2026 · só leitura em APIs públicas · nenhum código do addon mudou.
Legenda: ✅ medido · 🔶 inferido · ❓ perguntar.

## Pergunta
Um catálogo de anime do Atlas (AniList para descobrir, TMDB para o visual em pt-BR, Kitsu só como id)
traria ganho real sobre o catálogo Anime Kitsu (`anime-kitsu.strem.fun`) que o Nuvio já usa?

## Recomendação (uma linha)
**Não fazer o catálogo; se quiser algo, fazer só uma parte: textos em pt-BR do TMDB (sinopse e títulos de episódio) para os ids `kitsu:` que já existem** — porque o Kitsu já tem 140 de 141 obras com episódios, títulos e miniaturas, e o único que falta (AniList 220558) só estreia em 07/2027 e não tem torrent para achar; o ganho real é a língua, não a descoberta. Os 100 anunciados mais populares (2027 e sem data) não mudam isso: o Kitsu tem 92, e os 8 que faltam são continuações sem torrent possível (seção "Anunciados").

## Amostra ✅
141 obras do AniList: 60 de outono/2026 e 60 de verão/2026 (TV/ONA, as mais populares de cada temporada),
15 conhecidas do projeto e 6 anunciadas (as 5 mais populares "ainda não lançadas" + a 220558).
País: 137 JP, 3 CN, 1 KR. Episódio "já exibido" = pelo `nextAiringEpisode` do AniList (ou total, se terminou).

## Tabela-resumo ✅

| Medida | Outono 26 (60) | Verão 26 (60) | Conhecidos (15) | Anunciados (6) | **Total (141)** |
|---|---|---|---|---|---|
| **Kitsu** tem id | 60 | 60 | 15 | 5 | **140** |
| Kitsu addon devolve meta | 60 | 60 | 15 | 5 | **140** |
| … sem vídeo ou com menos vídeos que episódios exibidos | 0 | 0 | 0 | — | **0 de 135** |
| … títulos de episódio reais (≥50%) | 58 | 60 | 15 | 0 | **133 de 135** |
| … miniatura (≥50%) | 59 | 60 | 15 | 0 | **134 de 135** |
| … logo / fundo / `imdb_id` | 59/59/60 | 60/60/60 | 15/15/15 | 0/3/0 | **134/137/135** |
| **AniList** capa / banner / sinopse | 60/39/60 | 60/52/60 | 15/15/15 | 6/0/6 | **141/106/141** |
| AniList próximo episódio (no ar) | 56 | 3 | 1 | 1 | 61 |
| **Mapeamento** (Fribb) tem a obra | 60 | 60 | 15 | 5 | **140** |
| … com Kitsu / IMDb / TMDB | 59/56/56 | 60/58/58 | 15/15/15 | 5/4/4 | **139/133/133** |
| **TMDB** achado (Fribb ou busca) | 58 | 59 | 15 | 4 | **136** (3 pela busca) |
| … sinopse pt-BR (série) | 57 | 59 | 15 | 4 | **135 de 135** |
| … fundo / logo qualquer / logo **pt** | 57/57/7 | 59/59/3 | 15/15/6 | 4/4/3 | **135/135/19** |
| … títulos de episódio pt-BR ≥50% (eps exibidos) | 21 de 54 | 38 de 59 | 15 de 15 | 1 de 1 | **75 de 129** |
| … todos os títulos de episódio em pt-BR | 11 | 31 | 13 | 1 | 56 de 129 |
| … sinopse de episódio pt-BR ≥50% | 20 | 38 | 15 | 1 | 74 de 129 |
| **Visual pt-BR completo** (sinopse + fundo + logo + títulos de ep ≥50%) | 24 | 38 | 15 | 4 | **81 de 135 (60%)** |

### Tempo típico ✅ (deste Mac, sequencial/4 em paralelo)

| API | pedidos | p50 | p90 | máx |
|---|---|---|---|---|
| AniList GraphQL (lotes de 30) | 6 | 300 ms | 494 ms | 494 ms |
| Kitsu addon `/meta/series/kitsu:<id>.json` | 140 | 274 ms | 391 ms | 3,4 s |
| Kitsu API (`/mappings`) | 4 | 443 ms | 528 ms | 528 ms |
| TMDB (detalhe + temporada, pt-BR) | 280 | 329 ms | 369 ms | 773 ms |
| Lista Fribb `anime-list-full.json` (7,5 MB, uma vez) | 1 | 16,5 s | — | — |

O AniList pede no máximo ~30/min (modo degradado); usei 2,5 s entre pedidos e não levei 429.

## O que os números dizem

1. **Descoberta: ganho de 1 em 141.** O Kitsu não tem só a AniList 220558 ("Koudo ni Hattatsu Shita Igaku wa Mahou
   to Kubetsu ga Tsukanai", estreia 07/2027). Nem a Kitsu API (busca por texto), nem o catálogo do `anime-kitsu`,
   nem o Cinemeta, nem o TMDB, nem a lista Fribb a têm ✅. As outras 5 anunciadas já estão no Kitsu (com vídeos
   futuros sem título) ✅. Uma obra que só estreia daqui a 7 meses não tem torrent: o Atlas não acharia nada para ela 🔶.
   Quando estrear, o Kitsu tende a cadastrá-la como fez com as outras anunciadas 🔶.
2. **Episódios: o Kitsu não fica para trás.** Nenhuma das 135 obras com episódio exibido veio sem vídeo ou com menos
   vídeos que o exibido no AniList; 133 têm títulos reais e 134 miniaturas ✅. O TMDB, ao contrário, ficou atrás em
   6 das 58 de outono (menos episódios exibidos que o AniList) ✅.
3. **Visual pt-BR: é aqui que o TMDB ganha.** Sinopse da série em pt-BR em 135/135, fundo e logo em 135/135 ✅.
   Mas títulos de episódio em pt-BR só em 75/129 (58%), e na temporada em curso só 21/54 (39%) ✅: justo o anime
   novo, que seria o motivo do catálogo, é o que menos tem tradução. Logo **em português** só 19 ✅ (o resto é inglês,
   igual ao que o Kitsu addon já mostra).
4. **Mapeamento: cobre bem.** Fribb tem 140/141, com Kitsu em 139 (a 140ª veio pela Kitsu API por MAL), IMDb e TMDB
   em 133 ✅. Falhas: obras novas de 2ª/3ª parte (Dandadan 3ª, Steel Ball Run 2nd & 3rd STAGE) sem TMDB, e 2 chinesas ✅.
   Em 20 obras a Fribb não diz a temporada do TMDB; o script supôs a 1 (ex.: Frieren 3ª → temporada 1), então os números
   de títulos de episódio dessas podem estar errados 🔶.
5. **Temporadas/Parts:** 33 das 135 séries são temporada > 1 no TMDB, e o Kitsu separa cada temporada/Part num id
   próprio (Stone Ocean, Steel Ball Run) ✅. Um catálogo próprio herdaria exatamente o mapeamento Kitsu→temporada que o
   addon já faz hoje com `asImdb` (frentes M, AP, AQ); não some trabalho, troca de lugar 🔶.

## Exemplos
- Só no AniList: [AniList 220558](https://anilist.co/anime/220558) (MAL 65613) — sem Kitsu, Cinemeta, TMDB, Fribb.
- Visual pt-BR completo na temporada atual: Cyberpunk: Edgerunners 2 ([TMDB 105248](https://www.themoviedb.org/tv/105248),
  [Kitsu 50016](https://kitsu.app/anime/50016)), Black Clover 2ª ([TMDB 73223](https://www.themoviedb.org/tv/73223)),
  Tempal: Item no Chikara ([TMDB 324502](https://www.themoviedb.org/tv/324502)).
- Temporada atual sem nenhum título de episódio pt-BR no TMDB (o Kitsu tem os títulos em inglês):
  Hotaru no Yomeiri ([TMDB 320909](https://www.themoviedb.org/tv/320909), [Kitsu 50471](https://kitsu.app/anime/50471)),
  Tensei Shitara Ken Deshita 2ª ([TMDB 134667](https://www.themoviedb.org/tv/134667)), Tantei wa Mou, Shindeiru. 2ª
  ([TMDB 117061](https://www.themoviedb.org/tv/117061)).
- Mapeamento sem TMDB: Dandadan 3rd Season ([AniList 198966](https://anilist.co/anime/198966)), Steel Ball Run
  2nd & 3rd STAGE ([AniList 210482](https://anilist.co/anime/210482)).
- Conhecidos: os 15 têm tudo nos três (Frieren, One Piece, Jujutsu, AoT, Apotecária, Mushoku, Shippuden, Demon Slayer,
  Stone Ocean, Steel Ball Run, Dr. STONE, Chainsaw Man, Spy x Family, My Hero Academia, Solo Leveling).

## Anunciados (2027 e sem data) — continuação, 04/12 ✅

Pergunta do usuário: "você mediu só de 2026, e os de 2027 não? aí valeria a pena?".
Amostra: os 100 anunciados mais populares do AniList (`status: NOT_YET_RELEASED`, TV/ONA, por popularidade).
Saíram 53 com estreia em 2027 e 47 sem data; nenhum ainda de 2026 (os de dez/2026 já estão no ar). 99 JP.
A 220558 não está entre os 100 mais populares (foi medida acima).

**Lembrete:** anunciado não tem torrent. O catálogo só ajudaria a **ver e seguir** a obra antes da estreia, nunca a achar vídeo.

| Medida | 2027 (53) | Sem data (47) | **Total (100)** |
|---|---|---|---|
| Kitsu tem id (Fribb; a Kitsu API por AniList/MAL não achou nenhum a mais) | 50 | 42 | **92** |
| Addon `anime-kitsu` devolve meta | 50 | 42 | **92** |
| … com lista de episódios (futuros, sem título) | 45 | 42 | 87 |
| … com `imdb_id` / fundo | 1 / 9 | 0 / 2 | **1 / 11** |
| TMDB tem | 27 | 11 | **38** |
| … sinopse pt-BR | 23 | 7 | 30 |
| Fribb tem a obra | 53 | 47 | 100 |

**Só no AniList (8 de 100):** todos são continuação de série que o Kitsu já tem. Exemplos: Boushoku no Berserk 2ª
([AniList 211495](https://anilist.co/anime/211495), 04/2027), Isekai de Cheat Skill… 2ª ([AniList 209980](https://anilist.co/anime/209980), 01/2027),
Hell Mode 3ª ([AniList 217333](https://anilist.co/anime/217333)), Mato Seihei no Slave 3, Katainaka no Ossan III, Hitoribocchi 2ª,
Kanan-sama 2, The Boxer. Só 1 dos 8 está no TMDB (The Boxer).

**Antecedência do cadastro no Kitsu** (estreia no AniList − `createdAt` na Kitsu API), nas 120 obras de verão e outono de 2026:
mediana **292 dias antes** (p25 97 dias, p10 22 dias); 97 de 120 (81%) entraram 30+ dias antes da estreia; 1 entrou depois
(Dawang Raoming 3, chinês, 23 dias depois); as mais justas entraram 1–9 dias antes (vários cadastrados juntos em 25/06/2026).
Ou seja: quando a obra estreia, o Kitsu quase sempre já tem o id 🔶 (a data de estreia do AniList pode variar alguns dias).

**Leitura:** os de 2027 não mudam a recomendação. O ganho do AniList para anunciados é 8 de 100 (8%), todos continuação, e
o Kitsu costuma cadastrar meses antes da estreia. O que é fraco no Kitsu para anunciado é o **visual**: só 11 têm fundo e 1 tem
`imdb_id`; o TMDB também só tem 38. Ninguém tem visual bom de anunciado; o AniList é quem tem capa e sinopse (em inglês).

Tempo nesta continuação ✅: Kitsu API p50 304 ms (227 pedidos, nenhum recusado), addon p50 304 ms, TMDB p50 322 ms, AniList 2 lotes de 50.

## Se for fazer "só uma parte" (🔶, não medido)
Um recurso `meta` do Atlas para `kitsu:<id>` que pega o meta do `anime-kitsu` e troca sinopse e títulos de episódio
pelos do TMDB em pt-BR quando existirem (Fribb dá o TMDB e a temporada). Não é preciso catálogo nem AniList.
❓ Não medido: qual addon o Nuvio usa para o meta quando dois declaram o mesmo prefixo `kitsu:` (ordem de instalação?);
isso decide se a parte vale. Custo: um arquivo de 7,5 MB da Fribb atualizado de tempos em tempos + 2 pedidos ao TMDB por obra.

## Lacunas
- ✅ Medido: tudo da tabela, nas 141 obras, em 04/12/2026.
- 🔶 Episódio "exibido" vem do AniList; o Kitsu pode listar episódios futuros (anunciados têm vídeos sem título).
- 🔶 "Título real" = não é "Episode N"/"Episódio N"; não conferi se o título pt-BR do TMDB é tradução boa.
- 🔶 TMDB pela busca (3 obras) aceita só nome igual; temporada suposta = 1 em 20 obras sem `season.tmdb` na Fribb.
- Não medido: o que o Nuvio mostra de fato (logo, fundo, títulos) com cada fonte; Cinemeta para anime; filmes de anime.
- Scripts descartáveis fora do repositório (scratchpad da sessão). Chave do TMDB lida do Chaveiro só para o ambiente do processo; nunca impressa nem gravada.
