# Instância de TESTE para o simulador do NuvioOS (frente N)

Para testar **Nuvio → Atlas → link → player** no simulador de Apple TV deste Mac, sem tocar o TorBox nem a conta Nuvio do usuário.

## Ligar
```bash
export PATH=/opt/homebrew/opt/node@22/bin:$PATH
npm run teste-nuvio
```
- Endereço (fixo, a chave `teste` é pública: não há conta nenhuma atrás): **`http://127.0.0.1:7120/teste/manifest.json`**. O simulador usa a rede do Mac, então `127.0.0.1` funciona nele.
- Manifest: nome **"Atlas Simples (TESTE)"**, id `org.atlas.simples.teste` (a real é `org.atlas.simples`, na 7100).
- Parar: `lsof -nP -iTCP:7120 -sTCP:LISTEN` → `kill <pid>` (só esse processo).
- Na 1ª partida o `swiftc` do Xcode compila `scripts/video-teste.swift` (~3 s) em `.teste-nuvio/` e faz um vídeo de conferência; o log diz `video: gerador pronto (avc1 1280x720 20s tocável=true)`.

## Travas (com teste em `test/teste-nuvio.test.ts`)
- Recusa partir se `TORBOX_API_KEY` existir no ambiente (mesmo vazia): `Não parti: TORBOX_API_KEY está no ambiente…`.
- Escuta **só em 127.0.0.1** (nunca na rede); recusa a porta **7100** (`ATLAS_TESTE_PORT` troca a 7120, menos para 7100).
- Não lê o Chaveiro (não usa `scripts/iniciar.sh`), nem `TMDB_API_KEY`, nem `atlas-acesso.local.json`/`atlas-secret.local.json`. O segredo dos tokens fica só na memória.

## O que é real e o que é falso
| | |
|---|---|
| Metadados (Cinemeta, Kitsu), busca nas fontes, rank, idioma, legendas (OpenSubtitles v3) | **reais** (sem TMDB: só o título original) |
| TorBox | **falso** (`src/teste/torbox-falso.ts`): só conhece os hashes que a busca devolveu; ~2 em cada 3 saem ⚡ (fixo por hash); os arquivos são inventados a partir do release e do pedido (pacote = `S02E01…E24`; anime sem temporada = `Nome - 01…`; episódio único = 1 arquivo; filme = 1 vídeo grande + sample) |
| `/play` | o fluxo do addon de verdade (`src/play.ts`: token, conta, cache, `pickFile`, add, link) contra o TorBox falso. HEAD só confere o token; o GET dá **302 para `/teste/video/<n>.mp4`** |
| Vídeo | MP4 H.264 1280×720, 10 fps, 20 s, sem áudio, `moov` no começo, servido com `Range` (206). Na tela: **obra, tipo, temporada/episódio do token, arquivo escolhido, 8 caracteres do hash**, um contador de segundos e uma barra que anda |
| "Fora do cache" | 503 com a mensagem real do addon (nada é "baixado") |

## Log (o que a mestre cruza com o relatório do NuvioOS)
Na tela e em **`teste-nuvio.log`** (zerado a cada partida, ignorado pelo Git). Uma linha por pedido, `HH:MM:SS` em UTC:
```
GET manifest -> 200 0ms ua=curl/8.7.1
  Breaking Bad 2x3 -> 3/60 parcial [metadados:355ms … baixetorrent:2 1720ms] torbox:⚡2 3ms total 6314ms
GET stream series tt0903747 2x3 = 3 streams (2 ⚡) -> 200 6317ms ua=…
HEAD play aedddc14 series 2x3 (pacote) -> 200 0ms ua=…
  play aedddc14 series 2x3 -> ok
GET play aedddc14 series 2x3 (pacote) = vídeo local /video/3.mp4 -> 302 399ms ua=…
GET video 3.mp4 range=0-1/1256973 -> 206 1ms ua=…
GET subtitles series tt0903747 2x3 videoHash=0123456789abcdef videoSize=123456 filename="Breaking.Bad.S02E03.mkv" = 13 legendas -> 200 1349ms ua=…
GET play 7fb815cd series 3x1 (release exato) -> 503 1ms ua=…
GET play token invalid -> 403 0ms ua=…
GET sem a chave /teste/ -> 404 0ms ua=…
```
- Rota (`manifest`, `stream`, `subtitles`, `play`, `video`), tipo, id, temporada×episódio (`kitsu:50021 ep1` no anime).
- `stream`: quantos streams e quantos ⚡. Linhas com dois espaços na frente são o log normal do addon (fontes, `play … -> ok|sem cache|sem episódio`).
- `play`: **HEAD × GET**, o pedido dentro do token (hash curto, tipo, `SxE`, pacote ou release exato) e o que saiu (302 para o vídeo local, 503, 404, 403/410). O token e endereços de fora nunca vão para o log.
- `video`: cada pedido do player com o `Range` (o AVPlayer pede `0-1` primeiro e depois pedaços): mostra se o player chegou a buscar o vídeo.
- `subtitles`: `videoHash`/`videoSize`/`filename` quando o cliente manda (`-` quando não).
- `ua=`: os dois primeiros "produto/versão" do User-Agent, sem o que está entre parênteses.

## O que este teste NÃO prova
- **TorBox real:** formato, atrasos (a lista velha depois do add), 409/429, link do CDN e o tempo dele. Isso foi medido à parte (frente B/E, `ESTADO.md`).
- **Cache de verdade:** o ⚡ aqui é sorteio fixo por hash, não o cache do TorBox; os arquivos do pacote são inventados (o `pickFile` real escolhe, mas sobre nomes que nós fizemos). Um pacote real com nomes estranhos (`T01E02`, pasta "2 Temporada/3 - Título") não aparece aqui.
- **Áudio português no player:** o vídeo não tem áudio. Idioma continua sendo só o que o nome/MediaInfo dizem.
- **Rede da casa / Windows:** só 127.0.0.1 deste Mac; o Nuvio do Windows segue testando a 7100.
- **Título pt-BR (TMDB):** desligado aqui; filmes que só aparecem pelo nome em português podem vir com menos streams que na 7100.
