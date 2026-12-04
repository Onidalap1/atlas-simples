# Frente AS: episódio oficial no YouTube (estudo + medição, 04/12/2026)

Pedido (👤 04/12, "Abre a frente"): "Never Give Up" (今日宜加油, 2023, `tt26743807`, 40 ep.) não tem torrent em
nenhuma fonte, mas o iQIYI publica os 40 episódios completos no próprio canal do YouTube. Estudar uma fonte "YouTube
oficial": o addon devolve `ytId` e o cliente toca pelo YouTube. Fora: baixar vídeo, contornar proteção, canal não
oficial, iQ.com.

Legenda: ✅ confirmado (código lido ou medido) · 🔶 inferido · ❓ perguntar/testar · 👤 decisão do usuário.
Medição: Mac, rede de casa, 04/12, `fetch` do Node 22 sem cookie, só GET de páginas públicas (scripts descartáveis no
scratchpad, fora do repositório). Nada foi baixado além do HTML das páginas.

## Resumo em 5 linhas
1. **Cabe e é barato:** uma busca do YouTube (HTML público, `ytInitialData`) leva 0,9–3,0 s e acha o episódio
   certo do canal oficial em 12 de 14 consultas; a página do vídeo (legendas/áudio) leva mais 0,5–2,3 s. Cabe nos 8 s.
2. **Quem toca é o cliente, e não são todos:** NuvioTV Android "full" toca dentro do app; a versão da Play Store e o
   fork tvOS vatax3 abrem o app do YouTube; o fork tvOS bobsupra **descarta** o stream; o Nuvio para Windows ❓
   (código não está nas referências); NuvioOS: ver §1.
3. **Achado maior que o pedido:** há canais oficiais **em português** com episódio completo e marca explícita no
   título: WeTV Portuguese ("【DUBLADO PT】", "【Português DUB】"), iQIYI Portuguese ("【PT DUB | EP01 FULL】"),
   MangoTV Portuguese ("[PT-BR]"), Huace Croton TV Português ("[Legendado PT-BR]") e Crunchyroll Brasil
   ("Episódio 1 (Dublado)"). Isso cumpre a regra do produto (marca explícita no nome) sem truque.
4. **Never Give Up não tem versão PT oficial no YouTube** (busca medida): só o canal principal do iQIYI, com legendas
   ar/zh/en/es/id/ja/ko/ms/th/vi como faixa (sem `pt`; tradução automática para pt existe, mas é do YouTube, não do
   iQIYI). Na lista ficaria "💬 Legenda EN (YouTube oficial)", não "Legenda PT".
5. **Risco real:** o YouTube alterna dois formatos de página (medido: `videoRenderer` e `lockupViewModel`), deu 1
   laço de redirecionamento em ~25 pedidos seguidos, e a VM é IP do Google Cloud (YouTube costuma pedir "confirme que
   não é um robô" a IP de datacenter; ✅ medido na §4b: 6ª busca seguida cai na página de robô, 1 a cada 10 s passa).

## 1. Os clientes tocam `ytId`?

| Cliente | Stream só com `ytId` | Prova |
|---|---|---|
| NuvioTV Android, sabor `full` | ✅ toca **dentro do app**: extrai a URL do vídeo no aparelho (`InAppYouTubeExtractor.extractSingleUrl`) e põe em `url` | `NuvioTV-android/app/src/main/java/com/nuvio/tv/core/streams/YouTubeStreamResolver.kt:31-37`; `app/src/full/.../AppFeaturePolicy.kt:6` (`inAppTrailerPlaybackEnabled = true`) |
| NuvioTV Android, sabor `playstore` | ✅ vira `externalUrl = https://www.youtube.com/watch?v=<id>` (abre o app/navegador) | mesmo arquivo, linha 34; `app/src/playstore/.../AppFeaturePolicy.kt:17` (`false`) |
| NuvioTV Android, regra de uso | ✅ só resolve o `ytId` quando não há `url`, torrent nem debrid no mesmo stream | `domain/model/Stream.kt:119-122` (`youTubeIdToResolve`) |
| Fork tvOS vatax3 | ✅ abre o **app do YouTube** (tvOS) e só mostra o stream como tocável se o app estiver instalado; autoplay não escolhe | `vatax3-NuvioTVOS/Sources/Features/Player/InPlayerPanel.swift:574-576`; `docs/PARITY-AUDIT.md:1467` |
| Orivio (tvOS) | ✅ toca no app: `TrailerService.resolve(yt)` → URL | `orivio/OrivioTV/Core/Sources/StreamResolver.swift:21-25`; `StreamModels.swift:89` (`isPlayable` aceita `ytId`) |
| Fork tvOS bobsupra | ⛔ **ignora**: o decodificador do stream nem lê `ytId` (só trailer) e o stream sem `url`/`infoHash` vira `nil` | `bobsupra-NuvioTVOS/tvosApp/NuvioTV/Sources/Data/Repository/StreamsRepository.swift:1025` (CodingKeys sem `ytId`) e `:1129-1133` (`guard … else { return nil }`) |
| NuvioOS (app do usuário) | ❓ não lido: os arquivos (e o `.git`) estão só na nuvem do iCloud ("dataless") e não baixaram em 5 min. 🔶 Tem extrator de YouTube próprio para trailer (`Pacotes/NuvioTrailers/Sources/NuvioTrailers/ExtratorYouTube.swift`, nome visto no `git ls-files`), então dá para ligar ao `ytId` se ainda não estiver | `git ls-files` do `nuvioos` (`d5fd8b4`, 02/12) |
| Nuvio para Mac/Windows (app desktop "Nuvio" 1.1.41 = `NuvioMedia/NuvioDesktop` 0.1.41-alpha, Kotlin/Compose, mesmo código do `NuvioMedia/NuvioMobile`) | ⛔ **trava** (frente AX, ✅ visto pelo usuário no Mac 04/12: "Iniciando stream…" para sempre). O app compilado está em modo `IN_APP` (`AppFeaturePolicy.class` só cita `IN_APP`): extrai o vídeo no próprio app (`InAppYouTubeExtractor.extractSingleUrl`, clientes VISIONOS/ANDROID/IOS do YouTube) e entrega a URL do googlevideo/HLS ao player do desktop, que não abre e não dá erro. O código-fonte público de hoje (`cmp-rewrite` `c03674b`) já põe o desktop em `EXTERNAL` (vira `externalUrl` = página do YouTube); 🔶 a próxima versão do desktop pode abrir no navegador sozinha. O pedido ao addon vem do OkHttp sem `User-Agent` próprio (`okhttp/4.12.0`), igual ao Android: não dá para separar o cliente pelo pedido | `YouTubeStreamResolver.kt`, `StreamDestination.kt:854`, `AppFeaturePolicy.desktop.kt` (NuvioMobile); jar instalado `/Applications/Nuvio.app/Contents/app/composeApp-desktop-*.jar` |

**`externalUrl` como plano B:** 🔶 no Android ele abre fora do app (mesmo caminho do `playstore`); no bobsupra o
`externalUrl` entra no parser de URL direta (`StreamsRepository.swift:1129`) e tentaria tocar a página do YouTube no
player (não toca). **Recomendação: mandar só `ytId`** (o Android `full` só usa o extrator quando não há `url`), e não
pôr `externalUrl` junto.

**Qualidade:** 🔶 `extractSingleUrl` pede "uma URL só" (formato com áudio e vídeo juntos, em geral até 360p/720p no
YouTube); o modo de trailer tem escada de qualidade, o de stream não. ❓ a qualidade real só se vê tocando.

## 2. Achar o episódio sem chave do Google

**Como (✅ medido):** `GET https://www.youtube.com/results?search_query=<consulta>` com `User-Agent` de navegador e
`Accept-Language: en-US`. O HTML traz `ytInitialData = {…};`. Cada vídeo vem em **um de dois formatos** (o YouTube
alterna de um pedido para o outro):
- `videoRenderer`: `videoId`, `title.runs`, `ownerText.runs[0].navigationEndpoint.browseEndpoint.browseId` (id do
  canal), `ownerBadges` (`VERIFIED`), `lengthText`.
- `lockupViewModel` com `contentType: LOCKUP_CONTENT_TYPE_VIDEO`: `contentId`, `metadata.lockupMetadataViewModel.title.content`,
  `thumbnailBadgeViewModel.text` (duração), `browseId` do canal dentro do metadata, `CHECK_CIRCLE` = verificado.

Na 1ª bateria 3 de 14 buscas voltaram "vazias" porque só li o 1º formato; repetidas, vieram no 2º. O código tem de
ler os dois (e testar os dois com fixture).

**Consulta:** `"<título EN> EP<nn> full"` para o canal internacional; para os canais PT, `"<título EN> <título
PT-BR do TMDB> Episódio <n>"` (eles escrevem "O Indomável | Episódio 01 Completo (The Untamed)", "Go Ahead | Vá em
frente Capítulo 10"). As listas de reprodução do canal são o plano B (🔶 mais estáveis, mas uma página por canal e
paginação por `continuation`; não medido).

**Casar (regra proposta, conferida à mão nos 14 casos):**
1. canal na **lista fixa de ids** (abaixo). O selo "verificado" **não basta**: na medição ele aprovou um canal de
   *reaction* (IPOND TV, The Untamed EP30) e uma *reaction* de Frieren (Alana Misako);
2. o título contém o título da obra (EN, original ou PT-BR do TMDB, os mesmos `altTitles` do `meta.ts`);
3. um número de episódio só: `EP\s*0*N`, `Episode N`, `Episódio N`, `Capítulo N`, `第N集`; **fora** intervalo
   ("EP15-16", "EP1-24 Collection", "Episódio 01-10 completo"), "Preview", "Highlight", "精華版", "CLIP", "Reaction",
   "Recap", "Explained", "Special Edition";
4. duração ≥ 15 min e ≤ 2 h (o resumo do Youku "EP15-16" tem 28 min e é highlight);
5. temporada: os canais escrevem só o número do episódio; série com mais de uma temporada no IMDb só com a temporada
   no título ("Season 2", "2ª Temporada") ou quando o IMDb tem uma só. ❓ não medido com série de 2+ temporadas.

**Canais oficiais medidos (id do canal, ✅ visto nos resultados de 04/12):**

| Canal | Id | O que publica | PT |
|---|---|---|---|
| iQIYI 爱奇艺 | `UCUhpu5MJQ_bjPkXO00jyxsw` | "【FULL】<título> EPnn" | legenda faixa sem pt |
| iQIYI Portuguese | `UCWLVZijmLOoNaxwEu1_m9Mw` | "【PT DUB \| EP01 FULL】", "- EP1" com faixa `pt-BR` | **áudio PT / legenda PT** |
| iQIYI Philippines / Indonesia / TW, 爱奇艺华语剧场, iQIYI Animation | `UC0HGAvtBGdvD9fKG_hH-uqA` / `UCvtfzGRjCwvMzd3NL8w8wLQ` / `UCgWD0gHPDM_lCf0PSYDnTIg` / `UCvNzI_xPIHhB3Vfstj4PMWw` / `UCQe8YEJaNoqWQCiw0p6XjXg` | cópias/regionais | não |
| WeTV English, 腾讯视频 (2 canais) | `UCiu3bj4rR8KOYcUA4KNkOAA` / `UCQatgKoA7lylp_UzvsLCgcw` / `UCRABdhiBHX4Bie-jfPCd2pg` | "ENG SUB … EPnn" | não |
| WeTV Portuguese | `UCkL4o7ICEGyo047Zohhf7FA` | "Episódio 01 Completo", "【DUBLADO PT】", "【Português DUB】" | **áudio PT** (com marca) ou legenda queimada (sem faixa) |
| YOUKU English / ROMANCE / Indonesia | `UCI70JGG0hJS306Q-hGWfB7Q` / `UCzWUqYV4pst04ekfnJq0AOQ` / `UCxB_Xn1GFVatKNX9gjb1WSw` | EP01 completo; depois, muito "EP15-16" resumido | não |
| MangoTV Portuguese | `UCDM0sqD_9Ri2I-8GHv3A2SA` | "[PT-BR] … Episódio 1 Completo" | legenda PT 🔶 |
| 华策 China Huace TV Official / Huace Croton TV English | `UCAMrnDQlsPnrScHun5PgrXw` / `UCcLEMsxL1UYqz_CI8Y6Wrvg` | "[ENG SUB] … EPnn" | não |
| Huace Croton TV Português | `UCtQXuz6TyNYEbm2RPMj6qtg` | "[Legendado PT-BR] … Capítulo N" (legenda queimada, sem faixa) | **legenda PT** |
| Crunchyroll | `UC6pGDc4bFGD1_36IKv3FnYg` | ep. 1 de vários animes, **faixas de áudio múltiplas com "Portuguese"** | áudio PT só como faixa (ver §3) |
| Crunchyroll Brasil | `UCVc-JLY3Db6-O48y7TS4N7Q` | "<Anime> - Episódio 1 (Dublado)" / "(Legendado)" / "(Dublado e Legendado)" | **áudio PT** |
| HIDIVE | `UCeFzTMpr7ik6oU5MT_YAYzg` | "Full DUB Episode 1" | não |

Fora da lista (vistos e **não oficiais**): "99 Romance Theater" (reposta iQIYI, sem selo), "小小追剧社", "C-Drama
Heaven", "AD-CENTER" (dublagem hindi), "Pipoca com Novelas chinesas" (Go Ahead PT-BR, reposta), "优酷台灣" sem
selo, canais de *reaction*. Ficam de fora mesmo com conteúdo igual.

**Como confirmar que é oficial:** id do canal numa lista curta, escrita à mão e conferida uma vez (nome "Get the
iQIYI/WeTV APP" no canal, selo, link para o site do serviço). Nunca por nome do canal nem por selo sozinho. Canal
novo entra na lista por pedido, não automático.

**Tempo (✅, 33 buscas + 14 páginas de vídeo):**

| | mín. | típico | máx. |
|---|---|---|---|
| Busca (`/results`) | 0,79 s | 1,1–2,1 s | 3,0 s |
| Página do vídeo (`/watch`, legendas/áudio) | 0,53 s | 0,7–1,1 s | 2,3 s |
| HTML | — | 1,4–1,6 MB por busca | — |

Uma busca + uma página do vídeo cabe nos 8 s em paralelo com as outras fontes. 1,5 MB por busca pesa na VM e2-micro:
cache de 24 h por (obra, temporada, episódio), e a página do vídeo só para o escolhido.

**Risco de mudar/bloquear:**
- ✅ formato da página já alterna (2 formatos); o código lê os dois e falha "vazio + rótulo no log" se nenhum vier.
- ✅ 1 laço de redirecionamento (`redirect count exceeded`) em ~25 pedidos seguidos do Mac sem cookie; no pedido
  seguinte voltou ao normal. 🔶 era a página de consentimento/cookie; guardar o cookie `VISITOR_INFO1_LIVE`/`YSC` da 1ª
  resposta resolve em geral.
- ✅ IP da VM (Google Cloud, EUA): medido na §4b. Busca em rajada cai em `google.com/sorry` (não sou robô) a partir
  da 6ª; em ritmo de 1 a cada 10 s passa. A `/watch` não pediu login, mas a VM está nos EUA e vê "indisponível" em
  vídeo liberado no Brasil.
- 🔶 Não é API oficial: os termos do YouTube não permitem raspar. A chave da YouTube Data API (cota grátis de 10 000
  unidades/dia; busca = 100 unidades → 100 buscas/dia) seria o caminho "limpo", mas é chave do Google (o pedido diz
  sem chave). ❓ para o usuário.

## 3. Legenda e áudio (sem baixar o vídeo)

✅ A página `/watch` traz `ytInitialPlayerResponse` com:
- `captions.playerCaptionsTracklistRenderer.captionTracks`: faixas de legenda (`languageCode`, `kind: "asr"` = gerada
  automaticamente) e `translationLanguages` (tradução automática do YouTube para qualquer língua, inclusive pt);
- `streamingData.adaptiveFormats[].audioTrack.displayName`: faixas de áudio ("Portuguese", "Portuguese (BR)",
  "Japanese original"…);
- `playabilityStatus` (`OK`, `playableInEmbed`) e `microformat…availableCountries` (todos os medidos incluem `BR`).

Medido: Never Give Up EP01/20/40: ar, zh, zh-TW, en, id, ja, ko, ms, es, th, vi (**sem pt**). Go Ahead (Huace):
inclui `pt-PT`. Love Between Fairy and Devil (iQIYI Portuguese): `pt-BR`. My Dress-Up Darling (Crunchyroll Brasil):
áudio "Portuguese (BR)" + "Japanese original" e legenda `pt-BR`. WeTV Portuguese e Huace PT: **sem faixa** (legenda
queimada na imagem; o título diz).

**Rótulo na lista (proposta):**
- Linha 1: `▶ YouTube oficial · <canal>` (ex.: `▶ YouTube oficial · iQIYI`).
- Idioma, mantendo a regra: **áudio PT só com marca explícita no título** ("Dublado", "DUBLADO PT", "PT DUB",
  "Português DUB", "Dublado e Legendado") → `🇧🇷 Áudio PT`. Legenda PT por título ("Legendado PT-BR",
  "Legendado - PT") ou por faixa `pt`/`pt-BR`/`pt-PT` não automática → `💬 Legenda PT`. Senão `💬 Legenda EN` (faixa
  `en`) e o stream vai para o fim da lista.
- ❓ Faixa de áudio "Portuguese" (Crunchyroll global) é metadado do canal oficial, mas o cliente toca a faixa
  padrão (inglês ou japonês) e não há como escolher pelo `ytId`. Proposta: **não** marcar áudio PT por faixa.
- ❓ Faixa de legenda do YouTube: o extrator do Android/Orivio entrega só a URL do vídeo; 🔶 a legenda em faixa
  **não aparece** no player do Nuvio. Só a legenda **queimada** (canais PT) ou o app do YouTube mostram. Por isso
  "legenda PT" por faixa precisa de teste antes de prometer.
- Tradução automática (`translationLanguages`) nunca conta como legenda PT.

## 3b. Legenda PT por IA (👤 04/12, pedido pela mestre: "aprender com os addons que já fazem")

Duas opções para dar legenda PT ao vídeo do YouTube que só tem faixa EN: (A) tradução automática do próprio YouTube
(`tlang=pt`), (B) traduzir com IA uma legenda EN, guardar e servir pela rota `/subtitles`. Rótulo sempre
"(tradução automática)" ou "(IA)".

**Medido aqui (04/12, Mac):**
- ✅ **As duas esbarram na mesma parede: o servidor não consegue a legenda do YouTube.** A URL da faixa
  (`captionTracks[].baseUrl`, já assinada) devolveu **200 com 0 bytes** para `en` (`fmt=vtt`) e **429** para
  `tlang=pt`, em 2 vídeos (Never Give Up EP01 e Fairy and Devil EP01). 🔶 Desde 2025 o YouTube exige um token de
  origem (`pot`) que o app oficial gera; sem ele a legenda vem vazia. Gerar esse token é contornar proteção: fora.
  Logo **(A) não dá pelo addon**; só o app do YouTube mostra a tradução automática (quem abre pelo `externalUrl`).
- ✅ **A fonte que os addons de IA usam (OpenSubtitles) não tem Never Give Up em inglês:** `tt26743807:1:1` só
  tcheco, `1:20` tcheco e malaio. Fairy and Devil ep. 1 tem 2 `eng` e 2 `por`; Go Ahead ep. 1 tem `eng` e `pob`
  (esses dois já têm PT humano, IA nem precisa).
- 🔶 Mesmo com EN do OpenSubtitles, o **tempo** pode não bater com o vídeo do YouTube (o upload do canal pode ter
  abertura/corte diferente do release da legenda). ❓ só testando.

**Addons que já traduzem legenda por IA** (páginas lidas em 04/12; datas de commit não visíveis):

| Addon | IA | Chave, de quem | Custo | Cache | Entrega |
|---|---|---|---|---|---|
| [StremioSubMaker](https://github.com/xtremexq/StremioSubMaker) (Node, AGPL-3.0, ~756 commits) | Gemini padrão (sugere Flash-Lite); também OpenAI, Claude, DeepL, DeepSeek, Grok, Mistral, OpenRouter, Google Translate não oficial, local | **do usuário**, no config | addon grátis; Gemini tem cota grátis | **compartilhado** entre todos ("traduz uma vez") | botão "Make <língua>" na lista de legendas; espera 1–3 min e escolhe de novo |
| [luizsilva-dev/stremio-ai-subtitles](https://github.com/luizsilva-dev/stremio-ai-subtitles) (Node 20, MIT, sem dependências) e a versão hospedada [ElfHosted AI Subtitles](https://docs.elfhosted.com/app/aisubtitles/) | OpenAI, Anthropic, Gemini, Groq, OpenRouter, DeepSeek, Mistral, xAI | **do usuário**, cifrada **dentro do link** de instalação | addon grátis; paga a IA (ElfHosted: teste de 7 dias) | disco, **por usuário**, nunca compartilhado; apaga 24 h após o último uso; teto 2 GB | traduz ao abrir o título; a legenda mostra o progresso; reabrir |
| [Guy-Builds/stremio-ai-subtitles](https://github.com/Guy-Builds/stremio-ai-subtitles) (Node, AGPL-3.0) | só Gemini (`gemini-flash-latest`, cai para `flash-lite`) | do servidor (`GEMINI_API_KEY`) ou, no modo público, de cada pessoa no link | "nada": Render grátis + cota grátis do Gemini | **disco, um arquivo por episódio/língua, compartilhado** no servidor | traduz ao abrir o episódio, ~1 min na 1ª vez; mantém os tempos |
| [awerks/stremio-double-subtitles](https://github.com/awerks/stremio-double-subtitles) (Node, MIT) | sem IA: Google Translate não oficial ou DeepL | nenhuma (Google) | grátis | não diz | VTT duplo (original em cima, tradução embaixo) |
| [Subtitle Translator V3](https://translatoraddon.duckdns.org/) (código não publicado) | OpenRouter, modelos pagos | chave OpenRouter opcional no formulário | doações | guarda prontas | **cita NuvioTV** explicitamente |
| [Subtito](https://subtito.com) (fechado) | modelos próprios; ou OpenRouter próprio | nenhuma no grátis | 3 traduções/semana grátis; ~US$ 0,08 por tradução | não diz | ao escolher a legenda, < 30 s; reescolher |
| [llm-subtrans](https://github.com/machinewrapped/llm-subtrans) (Python, MIT; não é addon) | OpenRouter, Gemini, OpenAI… | do usuário | só a IA | — | arquivo; diz que Gemini Flash foi o mais rápido e fluente |

**Padrão comum (o que aprender):** (1) fonte = legenda EN do OpenSubtitles (a mesma API v3 pública que o Atlas já
usa em `subtitles.ts`); (2) **chave da IA é da pessoa**, dentro do link (igual ao TorBox na frente AL) — ninguém usa
chave do dono para o público, salvo o Guy-Builds em servidor pessoal; (3) Gemini Flash/Flash-Lite é o padrão por ter
cota grátis; (4) a tradução leva ~0,5–3 min, então aparece uma legenda "traduzindo…" e a pessoa escolhe de novo
depois; (5) cache em disco por episódio+língua, com prazo; (6) entrega como legenda do addon (`subtitles` com `url`
para `.srt`/`.vtt`).

**Custo 🔶 (não medido; ordem de grandeza):** um episódio de ~40 min tem ~600–900 falas, ~10–20 mil tokens de
entrada e o mesmo de saída. Na cota grátis do Gemini (Google AI Studio) isso cabe às dezenas por dia; pago, em
modelos "Flash-Lite", fica em frações de centavo de dólar por episódio. Conferir preço e cota na página do Google
antes de decidir; o agente não cria conta nem digita chave.

**O que dá para reaproveitar aqui:**
- ✅ A rota `/subtitles` e o cliente do OpenSubtitles v3 já existem (`src/subtitles.ts`); o caminho "EN do
  OpenSubtitles → IA → `.vtt` servido por `/subtitles`, rótulo `pt (IA)`" encaixa sem mudar o contrato.
- ✅ A chave da IA iria no link como a do TorBox (`userconfig.ts`, cfg base64url), com as mesmas regras: nunca em
  log (`scrub.ts`), nunca em arquivo nem Git; uma instância por chave.
- 🔶 Ideia do Guy-Builds/SubMaker para a VM fraca: cache em disco por (imdb, temporada, episódio, id da legenda
  fonte) com teto de tamanho, e a tradução em segundo plano (a 1ª abertura mostra "traduzindo…").
- ⛔ Não serve para o caso que motivou a frente: **Never Give Up não tem EN no OpenSubtitles e o YouTube não
  entrega a faixa EN ao servidor.** Para ele, legenda PT por IA hoje não tem de onde sair.
- Licenças: MIT (luizsilva, awerks, llm-subtrans) pode ser lido e adaptado com aviso; AGPL (SubMaker, Guy-Builds)
  obrigaria abrir o código do Atlas se copiado: só ler as ideias.

## 4. Medição (episódio pedido → o que a regra escolheria)

| Obra (IMDb) | Ep. | Busca | Escolhido (canal oficial) | Legenda/áudio |
|---|---|---|---|---|
| Never Give Up `tt26743807` | 1 | 1,2 s | `fXcGERGhToU` iQIYI, 23:19 | faixas sem pt |
| | 20 | 1,1 s (1ª vazia, 2º formato) / 1,2 s | `KN4tGy-Y7j8` iQIYI, 36:21 | idem |
| | 40 | 1,2 s | `blqNF6V1cXQ` iQIYI, 37:48 | idem |
| Hidden Love `tt28076458` | 1 | 0,9 s | `guO5E88iiYA` YOUKU English, 44:36 | en |
| | 15 | 0,9 s | ⛔ só "EP15-16" resumido (28–30 min) nos canais Youku | — |
| The Untamed `tt10554898` | 1 | 2,6 s (2º formato) | `AmtfTBY9n1U` 腾讯视频; PT: `R9Qm5SAXKvU` WeTV Portuguese "O Indomável Episódio 01 Completo" | PT queimada 🔶 |
| | 30 | 2,1 s | `-iD8OY1FAkg` WeTV English, 44:36 | — |
| Love Between Fairy and Devil `tt14922556` | 1 | 2,5 s | `2KdPiLT9MwE` iQIYI; PT: `iICd46NemRg` iQIYI Portuguese | **pt-BR** (faixa) |
| | 20 | 2,1 s | ⛔ nenhum na 1ª página com "EP20" + ≥15 min (a regra ficou vazia) | — |
| Story of Yanxi Palace `tt8865016` | 50 | 2,5 s | `wJ-o0_oW280` 欢娱影视 (produtora, sem selo; fica fora da lista até conferir) | — |
| Go Ahead `tt12477960` | 1 | 3,0 s | `kqxzTZ6Jp-M` 华策 Official | **pt-PT** (faixa) |
| | 10 | 1,2 s | PT: `UqZofJsagOA` Huace Croton TV Português "[Legendado PT-BR] … Capítulo 10" | **PT queimada** (título) |
| Frieren `tt22248376` | 1 | 2,5 s | ⛔ só *reaction*; com "verificado" a regra erraria (por isso lista de ids) | — |
| Jujutsu Kaisen (Crunchyroll Brasil) | 1 | 1,5 s | `iVmcufvaO3M` "Episódio 1 (Dublado)" | **🇧🇷 Áudio PT** |
| My Dress-Up Darling (Crunchyroll Brasil) | 1 | — | `RwrRr3NJ4gs` "(Dublado e Legendado)" | áudio Portuguese (BR) + pt-BR |

Resumo: o pedido original (Never Give Up 1/20/40) acha os 3 ✅. Nos outros, o canal oficial existe, mas a cobertura
varia: Youku corta para resumos depois do 1º episódio, a busca "EPnn" nem sempre traz o episódio na 1ª página
(Fairy and Devil 20), e anime oficial completo no YouTube é quase só **ep. 1** (Crunchyroll/HIDIVE). Não houve falso
positivo com a regra de lista fixa.

## 4b. Medição a partir da VM (👤 04/12 "Sim, medir VM antes")

VM `us-central1-a` (EUA, Google Cloud), Node 22, mesmo script (só GET, sem cookie), apagado de `/tmp` no fim. Nada
mudou na VM nem no addon.

- ✅ **Rajada bloqueia:** 12 buscas com 1 s entre elas: as 5 primeiras 200 em 0,6–0,9 s (só formato
  `videoRenderer`, 1,4 MB); da 6ª em diante **302 para `www.google.com/sorry/index`** (página "não sou robô"),
  inclusive a de Never Give Up EP33. Não há como passar dali sem resolver o desafio (e não vamos contornar).
- ✅ **Passa sozinho:** ~2 min depois, uma busca voltou a dar 200 (0,8 s).
- ✅ **Ritmo calmo passa:** 6 buscas com 10 s entre elas: 6 × 200, 0,67–0,84 s.
- ✅ **`/watch` da VM não serve para julgar se toca no Brasil:** Never Give Up EP20 e EP40 e "O Indomável" (WeTV
  Portuguese) deram `UNPLAYABLE` "Video unavailable" na VM (EUA), mas tocam do Brasil (`availableCountries` com `BR`,
  §3). EP01, Fairy and Devil PT, Go Ahead PT, Jujutsu dublado e Dress-Up Darling deram `OK`, com as mesmas legendas e
  áudios do Mac. A página de vídeo não pediu login em nenhum dos 8.

**Consequência para o plano:** a busca na VM tem de ser **rara e espaçada**: no máximo 1 busca a cada ~10 s no addon
inteiro (fila própria, fora da fila das outras fontes), cache de 24 h por episódio (e de 6 h para "não achou"),
e ao primeiro 302 para `/sorry` o YouTube fica desligado por 15 min (log `youtube:BLOQUEADO`), sem repetir. A página
`/watch` não pode decidir "toca/não toca" (a VM está nos EUA): só ler legendas/áudio e, se vier `UNPLAYABLE`,
manter o vídeo com o rótulo tirado do título. 🔶 Com o link aberto e várias pessoas ao mesmo tempo, muitos episódios
ficarão sem o resultado do YouTube na 1ª abertura (vem na 2ª, do cache).

## 5. Plano curto de implementação (só com OK 👤)

1. `src/youtube.ts`: `searchYouTube(q, signal)` (GET `/results`, lê os dois formatos), `officialChannels` (lista de
   ids da §2, com o tipo de idioma do canal), `matchEpisode(video, query)` (regra §2), `videoInfo(id)` (GET `/watch`
   só do escolhido; faixas de legenda/áudio, `playabilityStatus`, `BR` em `availableCountries`). Rede por
   `sources/network.ts` (mesmo limite de DNS, `describeFailure` no log). Cache 24 h por (imdb, temporada, episódio),
   inclusive o "não achou" (6 h).
2. Quando roda: só `series`/`anime` (e filme, se o usuário quiser), em paralelo com as fontes, dentro do mesmo prazo.
   🔶 Sugestão: sempre, mas no fim da lista quando houver torrent com áudio PT; no topo quando for a única opção PT.
3. `format.ts`: `toYouTubeStream(v)` → `{ name: "Atlas\n▶ YouTube", title: "<título do vídeo>\n▶ YouTube oficial ·
   <canal>\n🇧🇷 Áudio PT | 💬 Legenda PT | 💬 Legenda EN", ytId, behaviorHints: { bingeGroup: "atlas-yt-<canal>" } }`.
   Sem `url`, `infoHash`, `externalUrl`. Igual nos dois modos (com e sem TorBox).
4. Testes (`test/youtube.test.ts`, fixtures reais salvas das páginas de 04/12, cortadas): os dois formatos de busca;
   regra de casamento (EP15-16, Preview, reaction verificada, canal fora da lista, duração curta); rótulo de idioma
   (Dublado no título = áudio; faixa "Portuguese" ≠ áudio; tradução automática ≠ legenda); página vazia/consentimento
   = lista vazia com rótulo no log.
5. Contrato (`test/contrato-nuvio.test.ts`): novo `describe('contrato — YouTube oficial')`: `ytId` de 11 caracteres
   `[A-Za-z0-9_-]`, sem `url`/`infoHash`/`externalUrl`/`sources`, mesmo formato com e sem TorBox, e o `/play` nunca é
   usado para YouTube.
6. Log: só `youtube <ms>ms <n> achados` ou `youtube:BLOQUEADO`/`youtube:FORMATO`, nunca a consulta nem o id.
7. Limite da §4b: 1 busca a cada ~10 s no addon todo, desliga 15 min ao ver `/sorry`, `/watch` nunca decide se toca.

Esforço 🔶: um arquivo novo + formato + testes; Opus médio (fonte nova com teste claro), contrato com o Nuvio → revisar.

## O que ficou ❓
- **NuvioOS** toca `ytId`? (§1). Nuvio para Mac/Windows: ⛔ trava (frente AX, §1); 👤 deixar como está.
- ~~VM no Google Cloud~~ ✅ medido (§4b): responde em ritmo calmo; rajada de 6+ buscas em segundos vai para
  `/sorry` por ~2 min. Falta saber o ritmo exato que o YouTube tolera ao longo de horas.
- **Termos:** raspar o HTML (sem chave) ou usar a YouTube Data API com chave do usuário (100 buscas/dia grátis)?
- Legenda em **faixa** aparece no player do Nuvio? (provável que não; a queimada sim).
- Faixa de **áudio** "Portuguese" (Crunchyroll global): o cliente consegue tocar nela? (proposta: não marcar).
- Série com **2+ temporadas** e episódio numerado só por "EPnn".
- Qualidade da imagem pelo extrator do Android (`extractSingleUrl`).
- Legenda por IA (§3b): vale fazer só para os casos com EN no OpenSubtitles (filmes/séries em geral, não o YouTube
  oficial de Never Give Up)? Com chave da pessoa no link? O tempo da legenda do OpenSubtitles bate com o vídeo do
  YouTube?

## 6. Implementado (👤 04/12 "Sim, implementa" + "traduz pra PT-BR" + "Gemini no link")

**Fonte YouTube oficial** (`src/youtube.ts`, ligada em `cli.ts`, usada em `handler.ts`, formato `toYouTubeStream` em `format.ts`):
- Uma busca por episódio: `"<título> EPnn Episódio nn"` (medido: acha os canais internacionais e os brasileiros na mesma
  página; duas buscas por episódio deixavam a 1ª abertura sem vídeo por causa da fila de 10 s).
- Lista fixa `OFFICIAL` (19 canais da §2), episódio único no título, 15 min–2 h, temporada só se escrita (sem ela,
  só a 1ª), um vídeo por canal, no máximo 3. Idioma pelo título (`languageOf`).
- Fila global: 1 busca a cada 10 s; `google.com/sorry` ou 429 → YouTube desligado 15 min (`youtube:BLOQUEADO`).
  Cache 24 h (achou) / 6 h (não achou). O handler espera o YouTube no máximo 1,5 s depois das fontes: nunca atrasa a
  lista dos torrents.
- Ordem: torrent com áudio PT, YouTube com áudio PT, resto dos torrents, YouTube com legenda PT, YouTube sem PT.
- Stream: `{ name: "Atlas\n▶ YouTube", title, ytId, behaviorHints.bingeGroup }`, igual com e sem TorBox.
- Só série com episódio (anime do Kitsu pela série do IMDb). Filme fica fora.

**Legenda PT por IA** (`src/ai-subtitles.ts`, `subtitles.ts`, rota `/<cfg>/ia/<token>.srt` em `server.ts`):
- Chave Gemini da pessoa no link (`userconfig.ts`: `{"torbox","gemini"}` nessa ordem; formato `AIza` + 35); campo novo
  na página `/`. Sem chave, nada muda.
- `/subtitles` sem legenda PT: oferece uma `pob` (id `atlas-ia-<id>`) da melhor legenda do OpenSubtitles em qualquer
  língua (inglês primeiro; Never Give Up = tcheco/malaio). Token HMAC (30 dias) que só aceita o provedor público.
- A rota traduz com Gemini (`gemini-flash-latest`, cai para `flash-lite` em 429/404), 120 falas por chamada, tempos
  preservados; a 1ª fala diz "Legenda traduzida por IA (Gemini) do <língua>. Pode ter erros." (o Nuvio só mostra a
  língua). Espera 8 s; depois disso entrega o aviso "⏳ Traduzindo… escolha de novo em ~1 min" e termina em segundo plano.
- Cache em disco `<dados>/legendas-ia/<sha256 da fonte>.srt` (teto 400 arquivos, apaga os mais antigos), 2
  traduções ao mesmo tempo. Chave recusada / cota: aviso na própria legenda, `ia:CHAVE_RECUSADA`/`ia:COTA` no log.
- A chave só vai no cabeçalho `x-goog-api-key` do Google; `scrub.ts` apaga `AIza…` de qualquer linha de log.

**Testes:** `test/youtube.test.ts` (15, com 5 páginas reais reduzidas em `test/fixtures/youtube-*.html`, os dois
formatos), `test/legenda-ia.test.ts` (8, Gemini e OpenSubtitles falsos), `test/contrato-nuvio.test.ts` (+4: só
`ytId`; igual nos dois modos; YouTube parado não atrasa). `npm run check`: 572 testes.

**Medido de verdade (04/12, Mac, instância de teste na 7133 sem TorBox nem TMDB, 11 s entre pedidos):**

| Pedido | Resposta | YouTube |
|---|---|---|
| Never Give Up 1:1 | 2,2 s | iQIYI `fXcGERGhToU` + iQIYI Philippines (sem PT) |
| Never Give Up 1:20 | 1,2 s | iQIYI `KN4tGy-Y7j8` |
| Never Give Up 1:40 | 1,6 s | iQIYI `blqNF6V1cXQ` |
| The Untamed 1:1 | 2,9 s | **WeTV Portuguese** `R9Qm5SAXKvU` (💬 Legenda PT) + 2 em inglês |
| Go Ahead 1:10 | 2,6 s | **Huace Croton TV Português** `UqZofJsagOA` (💬 Legenda PT) + 2 |
| Love Between Fairy and Devil 1:1 | 2,3 s | iQIYI Portuguese `iICd46NemRg` (sem marca no título → "sem PT oficial") + Philippines |
| Breaking Bad 2:3 | 2,8 s | nenhum (certo); 2 torrents como antes |

Nenhum `youtube:BLOQUEADO`. **Não testado:** tocar no Nuvio (Windows, Android, NuvioOS); a tradução com o Gemini
real (só o usuário, com a chave dele); a VM com o código novo; se a legenda do OpenSubtitles fica no tempo do vídeo
do YouTube.

**NuvioOS:** ✅ o modelo do stream decodifica `ytId` (`Pacotes/NuvioModelos/Sources/NuvioModelos/Models.swift:900`);
❓ o caminho de tocar não foi lido (arquivos presos no iCloud).
