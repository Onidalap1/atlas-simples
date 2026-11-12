# Estado atual (uma página)

**Funciona:** manifest, /stream, busca em paralelo com prazo total de 8 s, cache que se completa em segundo plano, filtro de episódio e de idioma, pacotes de temporada rotulados, ordenação. **Novo (13/11/2026): modo TorBox** — com `TORBOX_API_KEY` o addon resolve o episódio e entrega `url` http `/play/<token>`. 66 testes.

**Fontes:**
- Comando (filmes e séries, português) — HTML do WordPress, magnet direto no post. Domínio configurável: `COMANDO_URL`.
- Knaben e ApiBay (filmes/séries), Nyaa (anime) — internacionais; só aparece o que tiver indicação de português.

## Dois modos (contrato em `test/contrato-nuvio.test.ts`)
| | Sem `TORBOX_API_KEY` | Com `TORBOX_API_KEY` |
|---|---|---|
| Stream | `infoHash` puro (40 hex), sem `url`/`fileIdx`/`filename` | `url` = `http://<host>/play/<token>`, sem `infoHash` |
| Quem acha o episódio | o cliente, no debrid dele (varia por cliente, `docs/ESTUDO-NUVIO.md` §B) | o addon, no TorBox do usuário |
| Busca | só lê | só lê: `checkcached` marca ⚡ / "fora do cache" / "sem o episódio" |

**Variáveis:** `TORBOX_API_KEY` (lida só em `src/cli.ts`; nunca impressa nem gravada) · `ATLAS_PREPARE=1` (deixa baixar na conta o que não está em cache; padrão: não baixa nada) · `ATLAS_PUBLIC_URL` (endereço do addon; padrão: o `Host` da requisição) · `ATLAS_SECRET_FILE` (padrão `atlas-secret.local.json`, ignorado pelo Git).

**Fluxo do `/play`** (`src/play.ts`): token válido (HMAC, vence em 6 h) → já na conta e pronto? → senão `checkcached` com a lista de arquivos → confirma o episódio **antes** de adicionar → `createtorrent` com `add_only_if_cached=true` → `mylist` → escolhe o arquivo (`src/episode-file.ts`: S02E03 / 2x03, fallback de nome, nunca "o maior" num episódio) → `requestdl` → 302. Erros: 403 token inválido · 410 expirado · 404 episódio fora do pacote · 503 fora do cache (ou preparando, ou 429 com `Retry-After`) · 502 chave recusada / TorBox fora.

## Verificado no teste real (12/11/2026, só o modo torrent)
- Breaking Bad 2x3: 2 streams, ambos pacote da 2ª temporada em português (Comando). Repetição em cache: ~3 ms.
- El Camino (filme): 3 streams em português, 1080p e 720p.
- Primeira consulta: 4,6 a 5,4 s.

## Ponto de parada (13/11/2026)
Modo TorBox implementado e testado **só com fetch simulado** (66 verdes). **Nada foi rodado com a conta real** e o `cli.ts` com chave não foi iniciado. **Próximo:** o usuário rodar `TORBOX_API_KEY=… npm start` no terminal dele e testar Breaking Bad 2x3 (roteiro em `PENDENTES.md` Etapa 1b). Commit feito, **sem push** (aguarda OK).

## Limites conhecidos (não esconder)
- **Formatos da API do TorBox não conferidos ao vivo.** Rotas e campos vêm do código do projeto antigo (`referencia-antiga/src/torbox.ts`) e do porte do NuvioOS; `checkcached?list_files=true`, `409` em `add_only_if_cached` e `requestdl` podem diferir. 🔶
- **Qualquer um na rede que alcance o addon pode pedir `/stream` e receber tokens válidos.** O token impede forjar link para torrent qualquer, mas não esconde o addon. Sem `ATLAS_PREPARE`, o pior caso é adicionar à sua conta torrents **já em cache** que o próprio addon achou. Com `ATLAS_PREPARE=1`, pode iniciar download de qualquer um deles (inclusive pacote de temporada inteiro). Fechar isso (chave de acesso na URL do manifest) fica como etapa própria.
- O `add` usa magnet só com o hash (sem trackers): basta para o que está em cache; para `ATLAS_PREPARE` sem cache depende do DHT do TorBox. 🔶
- A marcação ⚡ da busca espera até 2,5 s pelo `checkcached`; se falhar ou passar do prazo, a lista sai sem marcas.
- Filme com mais de um vídeo grande no torrent (ex.: CD1/CD2) dá erro em vez de chutar (regra: o maior precisa ter o dobro do segundo). 🔶
- Só busca pelo título original (Cinemeta). Filmes com título em português nos sites brasileiros podem não casar.
- O post pode misturar vários arquivos; o nome do arquivo (dn) decide temporada e resolução.
- Sem `TORBOX_API_KEY`, a escolha do episódio no pacote **depende do cliente** (vatax3 tocaria o maior arquivo).

## Próximos passos (em ordem)
1. Teste real do modo TorBox pelo usuário (Etapa 1b).
2. Título em português (TMDB pt-BR) para casar filmes brasileiros.
3. Fechar o acesso ao addon (chave na URL) antes de expor fora da casa.
4. Mais fontes brasileiras (RedeTorrents, BluDV...), uma por vez com teste.
5. Anime: AnimeTosho/Aniraws.
