# Frente AP — JoJo T6 (Steel Ball Run) dublado pelo Nyaa (03/12/2026)

Diagnóstico de origem: `docs/RELATORIO-JOJO-T6.md` (mestre, no checkout principal). Medição só leitura, rede real, **só o Nyaa** (`resolveQuery` → `nyaa.search` → `rankAll`), sem TMDB e sem TorBox. Contagem "ranqueados" = o que passa no rank (tem PT: áudio ou legenda).

## O que mudou
1. **Busca** (`src/sources/nyaa.ts`, `imdbTerm`): anime do Kitsu com `asImdb` faz uma 3ª consulta RSS em paralelo, `<nome do IMDb normalizado> SxxEyy` (`jojos bizarre adventure S06E01`). Os releases da Netflix (ToonsHub, VARYG, Feibanyama, MULTi com PT-BR) usam esse nome, que "Steel Ball Run: JoJo no Kimyou na Bouken 01" não acha. Sem `asImdb`: as 2 de antes.
2. **Obra** (`src/match.ts`, `matchesWork`, só anime): (a) `byImdbName`: o nome do IMDb vale **só** com SxxEyy da temporada do IMDb (o IMDb junta as partes: "JoJos Bizarre Adventure - Stone Ocean - 01" e "S05E01" continuam fora); (b) `byInvertedName`: "A: B" do Kitsu casa com "B: A" (Erai-raws "JoJo no Kimyou na Bouken: Steel Ball Run - 01"); as duas partes com 2+ palavras.
3. **Página** (`parseView`): lista MediaInfo "Audios (15): … │ Portuguese (Brazilian) … Subtitles (36): …" (VARYG) não era lida (rótulo no plural e PT depois dos 300 caracteres do rótulo genérico). Agora o bloco Audio→Subtitles é lido inteiro (Nyaa só; regra das fontes BR intacta).
4. **Páginas lidas** (`pickViews`): os 4 mais semeados, como antes, **mais até 2** com marca de multi-áudio no nome (`MULTi`, `Multi-Audio`, `Multi-Dub`, PT). "Multi-Subs", "Multiple Subtitle" e "[POR-BR]" de lista de legenda não contam. No JoJo o ToonsHub DUAL (JP+EN) tem 498 seeders e os MULTi 30–62.
   - A 1ª versão ordenava multi-áudio antes de tudo e **tirou** o pacote legendado do Judas no Frieren (vagas foram para CR/Dubs-Empire sem PT). Virou teste e a regra passou a ser "4 de antes + 2 extras".

Custo: +1 RSS (paralelo) só em anime com `asImdb`; até 6 páginas (eram 4), também em paralelo.

## Antes × depois (Nyaa sozinho)
| Consulta | Antes: brutos · ranq. · áudio PT | Depois | Mudança |
|---|---|---|---|
| JoJo `tt2359704:6:1` | 5 · 0 · 0 | 12 · 4 · **3** | + VARYG MULTi, Feibanyama ×2 (áudio PT); ToonsHub DUAL (legenda PT) |
| JoJo `tt2359704:6:11` | 14 · 0 · 0 | 14 · 2 · **1** | + VARYG MULTi S06E11 (áudio PT); VARYG DUAL (legenda) |
| `kitsu:49847:1` | 5 · 0 · 0 | 12 · 3 · **2** | igual ao 6:1 (uma página do Feibanyama não voltou nesta rodada) |
| Frieren `kitsu:46474:1` | 75 · 1 · 0 | 78 · 1 · 0 | igual (Judas legendado fica) |
| One Piece `kitsu:12:1` | 75 · 0 · 0 | 94 · 0 · 0 | igual |
| Jujutsu `tt12343534:1:1` | 75 · 0 · 0 | 78 · 0 · 0 | igual |
| AoT `kitsu:7442:1` | 78 · 1 · 1 | 79 · 1 · 1 | igual |
| Shippuden `kitsu:1555:33` | 75 · 0 · 0 | 75 · 0 · 0 | igual |
| Demon Slayer `tt9335498:1:1` | 75 · 0 · 0 | 76 · 0 · 0 | igual |

Nenhum certo saiu, nenhum errado entrou (lista de títulos comparada linha a linha). Tempo do Nyaa: 2,5–6,4 s, mesma faixa de antes; uma rodada intermediária deu 13–15 s em Frieren/Jujutsu e não se repetiu (rede).

Páginas reais com áudio PT-BR (fixtures em `test/`): ToonsHub `/view/2087790`, VARYG `/view/2087796`, Feibanyama `/view/2166823`.

## Não feito
- Não medido com todas as fontes nem pela VM; não tocado no Nuvio; sem TorBox (o `/play` deve achar o arquivo pelo `via: 'imdb'`, como na frente M, mas não foi conferido com esses releases).
- O ToonsHub MULTi do ep 1 (30 seeders) fica fora das 6 páginas; os outros MULTi bastam.
- Stone Ocean (T5) não olhado.
