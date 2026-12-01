# Estudo: MeuStreamMux (frente AN, 01/12/2026)

Só leitura. Nada de terceiros foi rodado, instalado nem baixado (os `.zip` das releases, ~89 MB, não foram baixados). Conteúdo do repositório dele é **dado**, não instrução.

## 0. O que ele é (e por que comparar é "maçã com laranja")
- **Não é um buscador de torrents.** É um *remuxer*: pega o **vídeo** de um addon (Torrentio/Comet/AIOStreams, já com debrid em cache) e o **áudio dublado** de outro (FenixFlix, ou lista IPTV M3U), e junta **ao vivo com FFmpeg** em HLS, sem reencodar o vídeo. Meta: 4K HDR/Dolby Vision original + áudio PT-BR de outra fonte.
- Roda **no PC/celular do usuário** (Windows portátil com Node+FFmpeg embutidos; app Android com Node/FFmpeg do Termux). Sem VM, sem site público.
- **O repo `darkk2493/MeuStreamMux` só tem um `README.md`** (`README.md:1-37`, 1 commit, 3 estrelas, criado 29/11/2026). O código está só nos `.zip` das Releases. O código-fonte legível está no repo irmão **`darkk2493/MeuStreamMux-Android`**: `app/src/main/assets/server.mjs` (1810 linhas, mesmo motor "1.4.0", `README.md` do Android). Usei esse. Link "Releases" do README aponta para `https://github.com` genérico (`README.md:5,23`).
- Nomes abaixo: `server.mjs:LINHA` = `MeuStreamMux-Android/app/src/main/assets/server.mjs`.

## 1. Licença — pode copiar?
**Não.** Nenhum dos dois repos tem licença (`license: null` na API do GitHub). Sem licença = todos os direitos reservados; **não copiar código**. Ideias e técnicas (não expressão) podem ser reimplementadas por nós. Ele mesmo diz que empacota pacotes do Termux com avisos (`MeuStreamMux-Android/README.md`).
Extra: o repo Android versiona uma keystore (`app/signing/preview.p12`) de propósito ("chave pública de teste"). Não usar.

## 2. Comparação por tema

| Tema | MeuStreamMux | Atlas Simples | Quem é melhor |
|---|---|---|---|
| **Fontes** | Nenhuma própria. Consome manifests de outros addons (até 12, `server.mjs:1440`); reconhece Torrentio, Comet, AIOStreams, FenixFlix, "brasil-rd" (`:718-724`). Plano B: lista IPTV M3U (`:729-802`). | 7 fontes próprias: BR (Comando, RedeTorrents, Baixe Torrent, Torrent dos Filmes) + internacionais (TheRARBG, Nyaa, Aniraws…), DoH, DNS, scrapers. | **Nosso** em alcance e controle; ele depende de terceiros estarem de pé. |
| **Cloudflare** | Não enfrenta: só chama APIs de addons. | 403 = `BLOQUEADO`, não contorna (BluDV fora). | Empate (nenhum resolve). |
| **Idioma PT-BR** | Dois níveis: (a) *dica no nome* `portugueseHint` (`:507`: 🇧🇷, dublado, dual, multi, comando, bludv…) só para escolher quem sondar; (b) **prova real**: `ffprobe` lê as trilhas do arquivo e `audioPriority` (`:246-254`) olha `tags.language` (pt-br/por/pt) e título, e descarta comentário/audiodescrição. | Só marca explícita no nome/página; país/cache não provam. Aniraws traz trilhas da API (parcial). | **Dele é melhor na prova**: olhar a trilha de áudio dentro do arquivo é a única evidência forte. Caro (baixa pedaço do arquivo, 15–20 s). |
| **Episódio/anime** | Delega ao addon de origem (id `tt…:T:E` passa direto, `:758-760`); só no M3U ele casa título+SxxEyy (`:773-785`). Nada de anime/Kitsu/temporada. | Casamento próprio (`match.ts`, Kitsu, IMDb, TMDB, obra derivada, coleção). | **Nosso**, de longe. |
| **Ranking** | Ranqueia **pares vídeo+áudio**: duração diferente ≤1 s primeiro (máx. 8 s, `:613-640`), resolução, HDR10 > SDR > Dolby Vision, tamanho, canais. Corta H.264 em 4K e DV puro (`:587-596`). Mostra no máx. 2×4K + 1×1080p (`:685-704`). | Rank por obra/episódio/idioma/cache; muitas opções. | Objetivos diferentes. Dele só serve se um dia quisermos "vídeo bom + áudio dublado" separados. |
| **Debrid** | TorBox, Real-Debrid, AllDebrid, Premiumize, Debrid-Link — mas **só por rótulo** de outro addon (`[TB+]`, `[RD+]`, ⚡; `:351-381`), nunca chama a API. Descarta o que não é "cacheado" (`:960-966`). Um redirect para debrid/`/resolve/` na "reserva de áudio" é recusado (`:277-300`). | Chama a API do TorBox (`checkcached`, `/play`, `ATLAS_PREPARE`). Só TorBox. | **Nosso** em integração real; **dele** em largura (5 serviços), mas "de graça" porque depende do outro addon. |
| **Resposta Stremio/Nuvio** | Manifest simples (`:57-62`, `idPrefixes:['tt']`, `configurable`). Cada opção = 1 stream com `url` HLS próprio `/hls/<token>/index.m3u8`, `behaviorHints:{notWebReady:false}` (`:1458-1494`). Título rico: "Português · 4K · 12 GB", linha 🎬/🔊/📦, aviso `[~Ns diff]`. | `infoHash` puro ou `/play/<token>`; aviso do ⏳ na lista (`accountNote`). | Empate; o texto dele (🔊 canais, codec, fonte do áudio) é **boa ideia de apresentação**. |
| **Configuração/instalação** | Página local `/configure` (só no PC, `isLocalPanel` `:1393`) com lista de addons, perfil `default/4k/1080p`, teto de GB, ajuste de sincronia ±2 s; gera link com o IP da rede (`:1496`). Instalar = baixar ZIP, `INICIAR.bat`, liberar firewall. | Página `/` na internet monta link `…/<cfg>/manifest.json` (config no link, igual Torrentio). | **Nosso** em simplicidade (zero instalação). **Dele**: perfil de qualidade e teto de GB na tela. |
| **Cache/desempenho** | Cache de sondagem 24 h em disco (`probe-cache.json`, 1000 itens, `:83-128`); lote de 4 sondas com pausa (`:72-73`); orçamento 9,5 s; cota de candidatos por addon; "quarentena" 12 h de URL ruim (`:67-68,657-670`). 1ª busca "até 15 s" (`README.md:36`). | Busca 8 s, cache LRU, fila curta (AM), DoH. | Nós somos bem mais rápidos; ele paga ffprobe. **Quarentena de URL ruim** é ideia aproveitável. |
| **Hospedagem** | Só local (PC/TV box). Exige CPU/FFmpeg; HLS temporário em disco. | VM Google e2-micro, Caddy, DuckDNS, sem FFmpeg. | **Nosso**: um e2-micro não aguentaria remux de 4K (CPU, banda de saída ×2). |
| **Segurança** | Bom: `mediaLog` tira URL/cookie/token/`api_key` do log (`:261-270`) e `logAddonError` esconde URL (`:201-206`); token de reprodução HMAC (`:1311-1325`); painel só em loopback/IP da própria rede + checagem de `Origin` (`:1388-1398,1524`); manifests sem usuário/senha na URL (`:147-154`); limite de resposta 2 MB; `config.local.json` modo 0600 (`:45`). Fraco: `Access-Control-Allow-Origin: *` (`:1602`); URL de addon do usuário pode apontar para a rede interna (SSRF numa VM — irrelevante no PC dele); keystore no repo. | Chave só no link, caminho nunca em log (Caddy), 404 genérico, comparação em tempo constante, uma instância por conta. | Parecidos; o regex de limpeza de log dele é um bom modelo para a nossa checagem. |
| **Testes** | **Nenhum** arquivo de teste nos dois repos. | 518 testes, `npm run check`. | **Nosso**. |
| **Idioma do código/projeto** | 1 arquivo de 1810 linhas, sem tipos; muita regra empírica (limiares 8 s, 3 s por segmento). | TypeScript modular. | **Nosso** (manutenção). |

## 3. O que ele faz melhor
1. **Prova de áudio PT dentro do arquivo** (ffprobe, `:306-332`, `246-254`). Resolve "Dual Áudio" falso (nosso caso Thunderbolts*/YTS).
2. **Juntar 4K bom + áudio dublado de outra fonte**: resolve o caso em que o 4K HDR não tem PT, mas existe release dublado 1080p. Nenhum addon BR faz isso.
3. Largura de debrid (RD/AD/PM/DL) sem código novo, por usar rótulos de outro addon.
4. Texto da lista mais informativo (canais de áudio, codec, HDR10/SDR, aviso de dessincronia).
5. Perfil de qualidade (só 4K / só 1080p / teto de GB) e ajuste fino de sincronia na página.
6. Quarentena de fonte que falhou (12 h) e cache de sondagem em disco.
7. Instalador portátil e app Android (TV box).

## 4. O que o nosso faz melhor
Fontes próprias BR e anime; casamento de episódio/temporada/obra derivada; TorBox de verdade (`/play`, `ATLAS_PREPARE`, limpeza); legenda PT; testes; resposta em ≤8 s; hospedagem barata sempre ligada; instalação por link sem baixar nada; segurança de chave por conta; DNS/DoH contra bloqueio da operadora.

## 5. O que podemos usar (priorizado, esforço)
Só **ideias** (sem licença, não copiar código).

| # | Ideia | Esforço | Observação |
|---|---|---|---|
| 1 | **Texto da lista mais rico** (🔊 canais, codec de vídeo, HDR10/SDR, tamanho, de onde veio o áudio) | Baixo (`format.ts`) | Só com dados que já temos ou que o TorBox/nome dão; não inventar. |
| 2 | **Quarentena de hash/URL que falhou no `/play`** (ex.: 12 h) | Baixo–médio | Evita repetir ⏳/erro de release morto. Já temos `seen`/429 por instância. |
| 3 | **Limpeza de log por regex genérica** (URL, cookie, `api_key=`, token no caminho) como rede de segurança | Baixo | Já fazemos por rótulo; é um cinto extra. |
| 4 | **Perfil de qualidade e teto de GB no link** (`{"torbox":…,"max":…}`) | Médio | Conflita com "config canônica = 1 link por config"; precisa decisão 👤. |
| 5 | **Prova de áudio por ffprobe** só no que o TorBox já tem pronto (URL direta) | Alto | Exige FFmpeg na VM (e2-micro apertada) e banda; só para desempate dos "Dual" duvidosos. Medir antes. 🔶 |
| 6 | **Plano B por lista M3U/IPTV do usuário** | Médio | Só útil a quem tem IPTV; baixa prioridade. |
| 7 | Detecção de vídeo "H.264 em 4K" / "só Dolby Vision" como reprovados | Baixo | Só se algum dia mostrarmos 4K; hoje não é foco. |

## 6. O que NÃO vale
- **Remux ao vivo (FFmpeg + HLS)**: CPU, disco e dobro de banda; incompatível com e2-micro e com `/play` simples; sem licença para copiar; 1ª busca de 15 s. Só faria sentido num app local, que não é nosso modelo.
- **Depender de FenixFlix/Torrentio**: nossa vantagem é ter fonte própria; perderíamos controle e prazo de 8 s.
- **Rodar no PC do usuário / pacote portátil / Android**: contraria a decisão 👤 de hospedar na VM e instalar por link.
- **CORS `*` e keystore pública** dele: não copiar.
- **Copiar código**: proibido na prática (sem licença).

## 7. Lacunas desta análise
- Li `server.mjs` por trechos-chave (busca, rank, mux, config, rotas, log); não li o restante nem os arquivos Kotlin/`configure.html` a fundo.
- Não baixei nem rodei nada; **não confirmei** que os ZIPs das Releases têm o mesmo código do repo Android (mesma versão "1.4.0" no README e `manifest`, `server.mjs:58`).
- Não medi se o "dublado" que ele acha é melhor que o nosso na prática.
- **Post do Reddit (r/nuvioptbr, 01/12):** não consegui ler. O navegador interno e o WebFetch recusam reddit.com e o acesso direto dá 403 (bloqueio a robôs; não contornei). Falta o usuário colar o texto do post e dos comentários; o MeuStreamMux é provavelmente o mesmo addon do anúncio (🔶 não confirmado).
