# Estado atual (uma página)

**Funciona:** manifest, /stream, busca em paralelo com prazo total de 8 s, cache que se completa em segundo plano, filtro de episódio e de idioma, pacotes de temporada rotulados, ordenação. **Novo (13/11/2026): modo TorBox** — com `TORBOX_API_KEY` o addon resolve o episódio e entrega `url` http `/play/<token>`. 102 testes.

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

## Fontes e DNS (13/11/2026)
- **Causa real no Mac do usuário** (medida, não suposta): o `fetch` do Comando falhava com `TypeError`, `cause.code = ENOTFOUND` (`getaddrinfo`), isto é, o DNS da operadora não resolve o domínio. Agora o log mostra `comando:DNS_ERROR` (e `BLOQUEADO` para 403, `HTTP_503`, `TIMEOUT`, `ECONNREFUSED`…), sempre só o rótulo.
- **Recuperação** (`src/sources/network.ts`, ligada só em `src/sources/http.ts`): se a falha for de DNS (`ENOTFOUND`, `EAI_AGAIN`, `EAI_FAIL`), pergunta ao Google e depois à Cloudflare por DNS sobre HTTPS, aceita só IPv4 público (cache pelo TTL, 30 s a 10 min) e conecta ao IP mantendo URL, Host, SNI e certificado. Se até o nome do resolvedor falhar, usa o IP oficial dele (8.8.8.8 / 1.1.1.1). Linha no log: `dns: <host> recuperado via Google`.
- ✅ **Medido hoje:** `fetch` normal → `ENOTFOUND`; pelo caminho das fontes → recuperado via Google, 184 KB; Breaking Bad 2x3 no Comando → 12 releases, **2 streams** (pacote 720p, áudio PT), 4,5 s.

## Ponto de parada (13/11/2026)
DNS das fontes resolvido e medido de verdade. `scripts/torbox-inspect.mjs` pronto. HEAD no `/play` não age mais. **Próximo:** o usuário (1) reiniciar `npm start` e conferir `comando:` com números no log; (2) rodar o script num hash que deu "preparando" e colar a saída; só então corrigir a regra de "pronto" (teste vermelho antes). Commits feitos, **sem push**.

## Limites conhecidos (não esconder)
- **"Preparando" em item que está em cache — causa ainda desconhecida.** Regra atual (`src/torbox.ts`): pronto = `download_finished === true` **ou** `download_present === true` (estrito); `download_state` não entra. Comparação com `referencia-antiga/src/torbox.ts`: lá é a mesma ideia mas por valor "verdadeiro" (não estrito) e o estado só escolhe a mensagem (pausado / sem seeders / baixando). Três hipóteses: (a) a API manda as flags num formato que o `=== true` não aceita ou ainda `false` com estado `cached`; (b) o torrent não aparece na lista da conta depois do `add` (atraso, paginação, hash); (c) o TorBox de fato ainda prepara. O log do `/play` agora diz `preparando (conta=sim|nao estado=… finished=… present=…)`. **Não mudei a regra** sem o formato real: depende da saída do `scripts/torbox-inspect.mjs`.
- **HEAD no `/play` responde 200 vazio (só confere o token).** Não testado com um player real: se algum player exigir o redirecionamento já no HEAD, aparece como falha ao abrir. 🔶
- **Formatos da API do TorBox não conferidos ao vivo.** Rotas e campos vêm do código do projeto antigo (`referencia-antiga/src/torbox.ts`) e do porte do NuvioOS; `checkcached?list_files=true`, `409` em `add_only_if_cached` e `requestdl` podem diferir. 🔶
- **Qualquer um na rede que alcance o addon pode pedir `/stream` e receber tokens válidos.** O token impede forjar link para torrent qualquer, mas não esconde o addon. Sem `ATLAS_PREPARE`, o pior caso é adicionar à sua conta torrents **já em cache** que o próprio addon achou. Com `ATLAS_PREPARE=1`, pode iniciar download de qualquer um deles (inclusive pacote de temporada inteiro). Fechar isso (chave de acesso na URL do manifest) fica como etapa própria.
- O `add` usa magnet só com o hash (sem trackers): basta para o que está em cache; para `ATLAS_PREPARE` sem cache depende do DHT do TorBox. 🔶
- A marcação ⚡ da busca espera até 2,5 s pelo `checkcached`; se falhar ou passar do prazo, a lista sai sem marcas.
- Filme com mais de um vídeo grande no torrent (ex.: CD1/CD2) dá erro em vez de chutar (regra: o maior precisa ter o dobro do segundo). 🔶
- Só busca pelo título original (Cinemeta). Filmes com título em português nos sites brasileiros podem não casar.
- O post pode misturar vários arquivos; o nome do arquivo (dn) decide temporada e resolução.
- Sem `TORBOX_API_KEY`, a escolha do episódio no pacote **depende do cliente** (vatax3 tocaria o maior arquivo).

## Próximos passos (em ordem)
1. Saída do `scripts/torbox-inspect.mjs` → corrigir a regra de "pronto" (Etapa 1b).
2. Teste real do modo TorBox pelo usuário (Etapa 1b).
3. Título em português (TMDB pt-BR) para casar filmes brasileiros.
4. Fechar o acesso ao addon (chave na URL) antes de expor fora da casa.
5. Mais fontes brasileiras (RedeTorrents, BluDV...), uma por vez com teste.
6. Anime: AnimeTosho/Aniraws.
