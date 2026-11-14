# Estudo — ligar o `ATLAS_PREPARE` com eficiência (frente Y, 14/11/2026)

Pedido 👤 14/11: clicar num "⏳ fora do cache" faz o TorBox baixar. Até o usuário aprovar o fim desta frente vale "só o que está em cache" e a 7100 segue **sem** `ATLAS_PREPARE`.

## 1. O que se sabe do TorBox (fontes)
| Fato | Confiança | Fonte |
|---|---|---|
| `createtorrent` fora do cache: **60 por hora**; em cache: 300/min | ✅ | changelog oficial, torbox.featurebase.app/changelog |
| Plano com slots ativos cheios: o item vai para a **fila** (conferida de hora em hora para Usenet/Web; para torrent 🔶) | 🔶 | mesmo changelog |
| Fila mora em `/queued` (rotas `getqueued`/`controlqueued` saíram em jan/2025); `createtorrent` aceita `as_queued` | ✅ | changelog v62 |
| Resposta da fila traz `queued_id` em vez de `torrent_id` | 🔶 (SDK, não medido) | — |
| Semear ocupa um slot ativo; há ajuste para não semear | ✅ | changelog |
| Campos `progress` (0–1), `eta` (s), `seeds`, `download_state` ("downloading", "stalled (no seeds)", "metaDL"…) no `mylist` | 🔶 | não medido; o código só usa se vierem válidos |
| Quantos ativos cada plano permite, por quanto tempo o pronto fica, remoção de travados | ❓ | doc oficial não abriu sem navegador; medir com leitura do `mylist` |
| Magnet só com o hash (sem trackers) baixa pelo DHT | 🔶 | sem doc; torrent com poucos seeders pode travar em "metaDL" |

## 2. O que o Nuvio/Stremio faz com 503
- Nenhuma evidência de que o player **tente de novo sozinho** com `Retry-After` 🔶: ele mostra erro e o usuário reabre.
- Os addons de debrid conhecidos (Torrentio, Comet, StremThru) respondem **302 para um vídeo curto** ("baixando…") em vez de erro 🔶. Assim o player abre algo e a mensagem aparece na tela.
- Consequência: o texto do 503 talvez nem apareça no Nuvio para Windows. **Medir** com um clique real (precisa do OK 👤) e, se não aparecer, a frente seguinte faz o vídeo de aviso (gerado localmente, como `scripts/video-teste.swift`).

## 3. Proposta (o que está implementado ✅ com teste simulado, `test/preparar.test.ts`)
1. ✅ **Só GET age** (HEAD já não age; `server.ts`).
2. ✅ **Um add por hash**: depois de pedir, o addon lembra o hash por 6 h e não pede de novo, mesmo com a lista da conta velha.
3. ✅ **Limite de ativos**: antes de adicionar, conta os itens da conta baixando (não prontos, não expirados). No limite (`ATLAS_PREPARE_LIMIT`, padrão **2**) responde 503 "Já há 2 downloads…" sem adicionar. Protege o slot da conta e o limite de 60/h.
4. ✅ **Aviso com progresso**: "⏳ Baixando no TorBox 35% (preparando): volte em ~12 min e abra de novo."; `Retry-After` = eta (30 s–10 min). Sem seeders: "escolha outra fonte". Na fila: "Na fila do TorBox".
5. ✅ **Registro local** `atlas-preparados.local.json` (hash, id, hora; fora do Git): é a lista do que o *addon* adicionou. Nada é apagado.
6. ❓ **Limpeza**: proibido apagar/pausar/alterar item existente. Proposta para o usuário decidir: o addon apagar **só** o que ele mesmo adicionou (está no registro), **depois de assistido ou 7 dias** — só com OK 👤. Sem OK: o registro fica para o usuário apagar à mão.
7. 🔶 **O que baixar**: só o que o usuário clicou (nunca pré-baixar o próximo episódio). Pacote de temporada baixa inteiro (o TorBox não baixa um arquivo só): o aviso pode dizer o tamanho.
8. 🔶 **Trackers no magnet**: o token não leva trackers; acrescentar uma lista pública fixa melhora torrent pouco semeado. Frente pequena se a medição mostrar "metaDL" parado.

## 4. Teste real 1 (14/11, 13:59, OK 👤, porta 7122, nunca a 7100)
- Alvo: Ruptura S01E03 720p legendado (RedeTorrents, ⏳). Os ⏳ achados em títulos populares tinham 0–2 seeders (TPB); as fontes BR não informam seeders.
- Resultado: o GET respondeu **503 "Já há 2 downloads…" com `Retry-After: 300`** e **não adicionou nada** (sem `createtorrent`, registro vazio).
- Por quê: a conta tem **7 itens `incomplete` (present=false, finished=false)**, que a regra conta como ativos. Não se sabe se o TorBox conta esses como slot ocupado 🔶. Ninguém mexeu neles (proibido). 👤 14/11: não contam no limite; o usuário não os acha no site do TorBox.
- Não medido ainda: progresso/eta reais, tempo até pronto, o que o Nuvio mostra com o 503.

## 5. Testes reais 2 e 3 (14/11, OK 👤 para cada, porta 7122)
**Ruptura S01E03 720p (pacote RedeTorrents, hash d57fe661, id registrado):** pedido às 10:06. Estados no `mylist`: `metaDL` (~3 min) → `stalled (no seeds)` (~1 min) → `checking` → `downloading`. Progresso ~4%/min: 2% aos 4 min, 32% aos 15 min. `eta` do TorBox oscila muito (18 a 75 min). Campos `progress`/`eta` existem e foram lidos ✅. Não ficou pronto nos 15 min; segue na conta (o addon não apaga).
- Lição ✅: "stalled" logo após o pedido é passageiro. O aviso "sem seeders, escolha outra fonte" saiu errado no 3º min → agora, nos 10 primeiros minutos, diz "ainda procura quem compartilhe" (`STALL_GRACE_MS`).
- Lição 🔶: o tempo é instável; o aviso arredonda, mas pode pular. Uma média do progresso por minuto seria mais estável (frente pequena).

**Black Clover 1–26 Dual Áudio 1080p BluRay (pacote RedeTorrents, hash 85802360):** pedido às 10:08; `stalled (no seeds)` em todas as leituras por 12 min. Fica na conta parado (o addon não apaga). Mostra o risco de pacote BR grande sem seeders: ocupa a conta sem tocar.

Em nenhum dos dois o Nuvio foi testado (os cliques foram feitos pelo agente, por HTTP): o que o Nuvio para Windows mostra com o 503 continua ❓.

**Fim do Ruptura (14/11, ~10:49):** ficou pronto em ~40 min. Na lista do Nuvio (celular) virou ⚡ Em cache nas três qualidades e tocou (pela 7100, regra antiga: já em cache). Esse é o fluxo inteiro funcionando: ⏳ → pedido → baixa → ⚡ → toca. ✅

**O Nuvio com o 503 (14/11, 10:51, celular, Black Clover parado):** tela "Erro de reprodução · [ffmpeg] http: HTTP error 503 Service Unavailable · [mpv] loading failed" e botão Voltar. O texto do addon **não aparece** e não há nova tentativa sozinha ✅. Conclusão: aviso só funciona como vídeo curto (302 para um vídeo do próprio addon), como fazem os addons de debrid.

## Vídeo de aviso no lugar do 503 (feito, 14/11, 👤 "faz isso")
- `avisos/*.mp4`: 6 vídeos de 12 s, 1280×720, sem áudio, ~0,4–0,6 MB cada (gerados por `scripts/video-teste.swift`): `baixando`, `procurando`, `sem-seeders`, `fila-cheia`, `fora-do-cache`, `sem-episodio`.
- O `/play` responde **302 relativo** `../aviso/<nome>.mp4` (a chave de acesso não sai do servidor) com `X-Atlas-Status: 503|404`; o vídeo mora em `/<chave>/aviso/` e aceita Range (206). Erros de chave/token/TorBox fora do ar continuam com o status de antes.
- **Não conta como assistido** 🔶→ quase ✅: no Nuvio Android (estudo do NuvioOS, `Pacotes/NuvioDados/Sources/NuvioDados/Progresso.swift`, decisão P-PLA-14) o player **não salva progresso de vídeo de até 2 min** (`duracaoMinima` 121 s) e "assistido" é aos 90 % do progresso salvo. 12 s fica bem abaixo. Não conferido: Nuvio para Windows e Trakt (se ligado, um scrobble de vídeo curto até o fim poderia marcar) ❓.
- Sem porcentagem no vídeo (seriam vídeos gerados na hora); o texto do 503 continua para o painel e o log.
- Instância de teste com nome e id próprios no manifest (`ATLAS_LABEL`), para o Nuvio não juntar com a da 7100 (mesmo id = mesmo addon).

### ❌ Resultado no Nuvio (14/11, 11:04, celular, "Atlas Simples (Teste 7122)", Black Clover 1x1)
- O vídeo tocou e o texto apareceu, **mas a 1ª linha ficou cortada** (larga demais para a tela).
- Ao chegar aos 12 s o Nuvio **marcou T1E1 como assistido** e mostrou "Próximo episódio · Reproduzir" (com reprodução automática ligada, pularia). Também mostrou "Pular Recapitulação".
- Logo: a regra "vídeo ≤ 2 min não salva" do estudo do NuvioOS **não vale** para o Nuvio real (ou o "fim do vídeo" marca por outro caminho). Premissa errada; corrigida aqui.
- Ação: aviso em vídeo **desligado por padrão** (`ATLAS_AVISO_VIDEO=1` liga; `noticeVideo`). O `/play` volta ao 503. Os vídeos ficam em `avisos/` até a decisão.
- Saídas possíveis: (a) aviso **na lista** (o título do ⏳ diz "baixando 35% · ~12 min", lido do `mylist`, só leitura) e o clique continua 503; (b) vídeo **ao vivo** (HLS sem fim: não tem duração, não acaba, não oferece o próximo; o Android não salva progresso de ao vivo 🔶), mais trabalho e não testado; (c) vídeo muito longo (horas): não marca, mas entra no "Continuar assistindo".

## Aviso na lista (👤 14/11 "Aviso na lista") — feito
- A busca lê também o `mylist` (só leitura; só quando há algum ⏳) e o ⏳ diz o estado: "⏳ Baixando no TorBox 35% · volte em ~12 min", "⏳ TorBox preparando · volte em alguns minutos", "⏳ TorBox: sem seeders por enquanto (pode não baixar)". Com `ATLAS_PREPARE=1` e fora da conta: "⏳ Fora do cache · abrir manda o TorBox baixar". `accountNote` em `format.ts`.
- O clique continua 503 (tela de erro genérica do Nuvio): volta-se à lista para ler. Nada toca, nada marca assistido.
- Conferido na conta real (7122, 14/11): Black Clover 1x1 mostra "sem seeders por enquanto".

## 6. Testes reais pendentes (cada um com OK 👤, um por vez)
1. Clicar num ⏳ com bom número de seeders, com `ATLAS_PREPARE=1` numa porta de teste (não a 7100): mede campos do `mylist`, tempo até pronto e se o Nuvio mostra o texto do 503.
2. Só depois: decidir vídeo de aviso, limite e limpeza; aí trocar a regra no `CLAUDE.md` (decisão do usuário).
