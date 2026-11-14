# Anime: temporada nas fontes internacionais — medição (frente M, 13–14/11/2026)

**Problema (achado na frente L).** O anime do Kitsu vem sem temporada: só o episódio absoluto. Nas fontes internacionais (Nyaa, Aniraws, TheRARBG, Knaben, ApiBay), um release com marca de **outra** temporada casava só pelo número do episódio. Exemplos: "One Piece S30E01" para o ep 1; "Naruto Shippuden (Season 1)" para o ep 33.

**Correção.** Em `match.ts` (`animeSeasonFit`, chamada pelo `episodeFit`), com `Query.asImdb`:
1. Release com temporada explícita entra só se ela bater com a do IMDb ou com a do título/apelido do Kitsu ("2nd Season", "Season 2"). Marcas aceitas: SxxEyy, 1x01, "S2 - 01", "Season N", "S02", "Nth Season" e intervalo "S01-S03".
2. Se a temporada for a do IMDb, o episódio do SxxEyy é o **do IMDb**. Medido: AoT Final Season Part 2 ep 1 = S04E17 e Mushoku Tensei II Part 2 ep 1 = S02E13. Os grupos escrevem assim (VARYG, Judas, ZeroBuild, NanDesuKa). Com o número do Kitsu, o S04E01/S02E01 da Part 1 entraria.
3. "S2 - 01" (fansub) aceita o número do IMDb ou o do Kitsu. Antes, isso era lido como intervalo de temporadas 1 a 2, e "S4 - 01" passava no ep 1 da 1ª.
4. Sem marca de temporada ("One Piece - 001", "[Erai-raws] Jujutsu Kaisen - 01"), segue pelo número absoluto, como antes. Sem `asImdb`, nada muda.
5. "The Final Season 60" é o episódio absoluto 60, não a temporada 60.
6. **`/play`:** o release que entrou pela numeração do IMDb ganha `via: 'imdb'` no rank (`numberedByImdb`). Assim, o token e a checagem do TorBox procuram o arquivo pelo IMDb (S02E13), como já acontece nas brasileiras.
   - Sem isso, o "S02E13" achado para o ep 1 do Kitsu iria com `e=1`, e o arquivo `…S02E13.mkv` daria "sem o episódio".
   - ✅ Ao vivo na 7115 (Mushoku Part 2): ⚡ passou de 4 para 6. Os S02E13 em cache agora têm o arquivo achado (só leitura, `checkcached`).

**Obra derivada** (`derivedWork`), só para anime:
- "heroines" entra na lista ("One Piece Heroines", especial).
- Arco com nome próprio terminado em "-hen", ausente dos nomes pedidos, é outra entrada do Kitsu. Exemplos: "Kimetsu no Yaiba - Katanakaji no Sato-hen - 01" e "One Piece - Gyojin Tou-hen - 01".

## Como foi medido
- Rede real, sem chaves, scripts descartáveis fora do Git.
- (1) `resolveQuery('anime', kitsu:…)` real, depois as 5 fontes internacionais reais. Os releases crus foram gravados e o rank foi aplicado **antes e depois sobre os mesmos dados**, release por release (sem o corte de 12).
- (2) A/B com **todas** as fontes, como o `createSearch` faz: brasileiras pela `asImdb` e `rank` de verdade (até 12). Rodou o `main` (cópia por `git archive`) contra a branch, sobre a mesma coleta.
- (3) Ponta a ponta na 7115 (TorBox + TMDB por `scripts/iniciar.sh`; a 7100 não foi tocada).

## (1) Releases que passam no rank, fontes internacionais, mesmos dados

| Título (Kitsu → IMDb) | Antes | Depois | O que saiu | Era errado? |
|---|---|---|---|---|
| One Piece `12:1` → S1E1 | 15 | 4 | S30E01/S23E01 (Heroines, ep ~1100), S00E01 e S01E01 "Heroines", 5× "Gyojin Tou-hen - 01" | ✅ todos errados |
| Naruto `11:1` → S1E1 | 4 | 4 | — | — |
| Shippuden `1555:33` → S2E1 | 1 | 0 | "Naruto Shippuden (Season 1)" | ✅ errado (o ep 33 é da S2) |
| Shippuden `1555:200` → S10E4 | 1 | 0 | o mesmo "(Season 1)" | ✅ errado |
| Frieren `46474:1` → S1E1 | 34 | 13 | 21× S02 (S02E01, "2nd Season - 01", pacotes S02, TheRARBG "2nd Season PT-BR") | ✅ todos da 2ª temporada |
| Solo Leveling S2 `48671:1` → S2E1 | 16 | 16 | — ("S2 - 01" fica) | — |
| Demon Slayer `41370:1` → S1E1 | 72 | 13 | 59: S02–S05, S04 pacote, "S4 - 01", arcos "-hen" (Hashira Geiko, Katanakaji, Yuukaku, Mugen Ressha), "Mugen Train Arc - S01E01 \| S04E01" | ✅ todos errados |
| Jujutsu Kaisen `42765:1` → S1E1 | 50 | 19 | 31: S02E01, S03E01, pacotes S02, "S03 Complete" (TheRARBG), "2nd Season - 01" | ✅ todos errados |
| Apotecária `47083:1` → S1E1 | 53 | 7 | 46: S02E01, S03E01, "S02 BATCH", "2nd Season - 01", "Season 2 - 01" | ✅ todos errados |
| Apotecária 3ª `50021:1` → S3E1 | 23 | 23 | — | — |
| Chihiro `176` (filme) | 1 | 1 | — | — |
| AoT Final Season `42422:1` → S4E1 | 27 | 27 | — | — |
| AoT Final Season Part 2 `44240:1` → S4E17 | 17 | 6 | 11× S04E01 (ep 1 da Part 1) | ✅ errados |
| Mushoku Tensei S2 `45950:1` → S2E1 | 4 | 4 | — | — |
| Mushoku Tensei II Part 2 `47694:1` → S2E13 | 3 | 5 | 2× S02E01 (Part 1) · **entraram 4× S02E13** | ✅ saíram errados, entraram certos |
| Apotecária 2ª `48649:1` → S2E1 | 11 | 11 | — | — |
| Jujutsu S2 `45857:1` → S2E1 | 18 | 18 | — | — |
| One Piece `12:1000` → S21E109 | 5 | 5 | — | — |

**Resultado: cerca de 180 releases errados saíram, nenhum certo saiu e 4 certos entraram.** A 1ª versão da correção tirava 3 certos ("Solo Leveling S2 - 01", "JUJUTSU KAISEN S2 - 01" e "Shingeki no Kyojin The Final Season 60"). Cada um virou teste (`test/anime-temporada.test.ts`) e voltou.

## (2) A/B `main` × branch, todas as fontes, saída real (até 12)

| Título | main (áudio PT) | branch (áudio PT) | Nota |
|---|---|---|---|
| Breaking Bad 2x3 | 3 (3) | 3 (3) | iguais |
| Game of Thrones 1x2 | 10 (10) | 10 (10) | iguais |
| El Camino | 5 (5) | 5 (5) | iguais |
| Stranger Things 4x1 | 8 (8) | 8 (8) | iguais |
| One Piece ep 1 | 12 (3) | 6 (2) | saiu o "PT" S30E01 (Heroines) e 8 errados; ficam os 2 dublados BR (East Blue) e "[Joker] One Piece - 001" |
| Shippuden ep 33 | 3 (3) | 2 (2) | saiu "(Season 1)"; ficam Comando e RedeTorrents 2ª temporada dublada |
| Frieren ep 1 | 12 (4) | 12 (1) | os 4 "PT" eram da 2ª temporada (S02/S02E01) |
| Demon Slayer ep 1 | 12 (8) | 12 (2) | os 8 "PT" eram S02, S04 e S05 |
| Jujutsu Kaisen ep 1 | 12 (10) | 12 (3) | os 10 "PT" eram S02 e S03 |
| Apotecária ep 1 | 12 (5) | 7 (1) | os 5 "PT" eram S02 e S03 |
| AoT Part 2 ep 1 | 12 (12) | 12 (12) | saiu o S04E01 (Anipakku); entrou o Comando 4ª temporada |
| Mushoku Part 2 ep 1 | 7 (1) | 9 (1) | −2 S02E01, +4 S02E13 |
| Naruto, Solo Leveling S2, Apotecária 3ª, Chihiro, AoT Final Season, Mushoku S2 | = | = | iguais (Solo Leveling: troca de 1 legendado no corte de 12) |

Séries e filmes: mesma contagem, como esperado. A regra só vale para `type: 'anime'` com `asImdb`.

## (3) Ponta a ponta na 7115 (TorBox + TMDB)
Todos com HTTP 200 e completos. A chave apareceu 0 vez no log.

| Título | Streams | Tempo |
|---|---|---|
| One Piece `kitsu:12:1` | 6 | 4,0 s |
| Shippuden `kitsu:1555:33` | 2 (as duas 2ª temporada dublada) | 3,8 s |
| Jujutsu `kitsu:42765:1` | 12 | 3,0 s |
| Mushoku Part 2 `kitsu:47694:1` | 9 | 3,1 s |
| BB 2x3 | 3 | 5,6 s |
| El Camino | 5 | 4,6 s |

## Ficou de fora (falsos positivos que sobram, registrados)
- **Arco com nome em inglês** ("Demon Slayer - Kimetsu no Yaiba Mugen Train Arc - 01", "Entertainment District Arc", "Swordsmith Village Arc"): no Demon Slayer ep 1 ocupam 9 dos 12 lugares, todos só com legenda.
  - 🔶 Ficou de fora porque a 1ª temporada também tem nome de arco nas lojas ("Unwavering Resolve Arc"). Uma regra "arc" poderia tirar um release certo. Nenhum caso assim apareceu na medição.
- **Subtítulo de outra entrada do Kitsu sem marca de temporada:** "One Piece - Barto no Himitsu no Heya - 01" (3, legendado) e "Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen - 01" (a 3ª temporada). Uma lista explícita resolveria; ficou para quando houver mais casos.
- "[Anime Time] Attack On Titan The Final Season 4 - 01 (… Season 4 - 60)" aparece como pacote no AoT Part 2. Sem marca de temporada errada, a regra não tira.
- O `asImdb` às vezes falha (Cinemeta lento ou instável): numa coleta, One Piece e Shippuden saíram sem ele, e aí a correção não age (comportamento antigo). Uma 2ª coleta veio normal.
- ⛔ Não medido: tocar no Nuvio. Pacote de anime **sem** SxxEyy no nome (ex.: "S02 BATCH", "Season 2") continua com o número do Kitsu no `/play`. Isso não foi mudado nem conferido arquivo a arquivo.
