# Medição de fontes BR candidatas — frente AE (14/11/2026)

Só leitura, GET normal. Referência: lista do `felipemarinho97/torrent-indexer` (só como lista de sites; nenhum código copiado).

## 1. Abre? busca? magnet? idioma?
| Site | Resultado | Veredito |
|---|---|---|
| Torrent dos Filmes `torrentdosfilmes.se` | 301 → `torrentdosfilmes-v2.xyz`, 200 sem desafio (0,6–0,8 s). Busca `?s=` (cards `.post .title a`) e `wp-json/wp/v2/posts?search=` funcionam. Magnet no HTML do post (hash 40 hex, `dn`). Idioma: título "Dublado/Dual Áudio" + bloco "Áudio : Português / Legenda : S\|L". | ✅ abre |
| Starck Filmes `starckfilmes.fans` | DNS não resolve. `starckfilmes-v30.com` abre (200), mas o magnet do post fica atrás do encurtador `filmedl.com` (já visto na frente K). `.net` dá 403. | ⛔ sem magnet direto |
| Vaca Torrent `vacatorrentmov.com` | 403 com `cf-mitigated: challenge` (desafio Cloudflare, como o BluDV). | ⛔ não insistir |

## 2. Hashes exclusivos (só Torrent dos Filmes)
Protótipo fora do repo: busca `?s=` + até 4 posts por consulta, comparado com os hashes crus de Comando + RedeTorrents + Baixe Torrent (mesma consulta, título EN + PT-BR). "PT" = título Dublado/Dual ou "Áudio : Português".

| Obra | atuais (3 fontes) | TDF hashes | TDF PT | **exclusivos PT** | TDF ms |
|---|---|---|---|---|---|
| Interestelar (filme) | 14 | 8 | 6 | **1** | 3382 |
| Oppenheimer | 12 | 2 | 2 | 0 | 2413 |
| Deadpool & Wolverine | 17 | 11 | 10 | 0 | 2767 |
| Cidade de Deus | 7 | 5 | 5 | 0 | 2447 |
| Coringa (2019) | 10 | 5 | 5 | **3** (Coringa 2020 Dual 5.1, versões do filme) | 2908 |
| Breaking Bad S2E3 | 12 | 11 | 11 | 0 | 2382 |
| Game of Thrones S1E2 | 11 | 0 | 0 | 0 | 1752 |
| Stranger Things S4E1 | 13 | 8 | 8 | 0 | 2524 |
| The Last of Us S1E3 | 66 | 65 | 65 | 0 | 2421 |
| La Casa de Papel S1E1 | 10 | 5 | 5 | 0 | 2815 |
| Jujutsu Kaisen S1E5 / Naruto S1E3 / Dr. Stone S1E2 (anime) | 2 / 2 / 1 | 0 / 0 / 0 | 0 | 0 | ~1800–2400 |
| **Total** | | 120 | 117 | **4 (3,4 %)** | mediana ~2,5 s |

Leitura: o catálogo é quase todo espelho do Comando/RedeTorrents (mesmos hashes). Os 4 exclusivos são 2 filmes (1 e 3 variantes). Série: 0 exclusivos; anime: o site não tem. Custo: +1 busca +2–4 posts por consulta (~2–3,4 s, dentro do prazo mas mais uma fonte lenta).

## 3. Recomendação
Nenhuma vale agora. Torrent dos Filmes é a única viável, mas dá ~3 % de hashes novos só em filme (já confirmado na frente K: "0 hash novo") e pesa 2–3 s. Starck e Vaca estão fora (encurtador / Cloudflare). Se quiser, TDF fica como reserva barata de implementar (a estrutura é igual à do Comando: `parsePost` quase reaproveitável).
