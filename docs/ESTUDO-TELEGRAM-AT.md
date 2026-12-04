# Estudo — Telegram como fonte de vídeo (frente AT, 04/12/2026)

Pergunta do usuário: o addon pode fazer sozinho a busca que ele faz à mão no celular (grupo `t.me/DoramasRaposaDorameira` → post da moderação → canal `t.me/VariadosReservaRaposa` → card da obra → "Never Give Up Ep 01"), mesmo que cada pessoa configure o próprio Telegram, como já faz com a chave do TorBox?

Legenda: ✅ confirmado · 👤 decisão do usuário · 🔶 inferido · ❓ perguntar · ⛔ não rodou

## Resumo
- ✅ **Tecnicamente dá.** Já existem addons Stremio/Nuvio que fazem isso com a sessão da própria pessoa: **StreamGram** (TypeScript, busca no Telegram da conta e devolve link para o Nuvio) e **Telegram-Stremio** (Python, 706★, cita o Nuvio). O caminho é sempre o mesmo: **MTProto com uma conta logada** (GramJS/mtcute em Node) + um servidor que repassa o vídeo com `Range`.
- ✅ **Não dá sem conta.** Os dois canais têm a prévia web desligada (`t.me/s/…` e `?embed=1` não mostram posts, conferido pela mestre); um bot da Bot API não lê canal alheio e baixa no máximo 20 MB.
- ⛔ **Não cabe na VM de hoje.** O vídeo *tem* de passar pelo nosso servidor (o player não fala MTProto). A e2-micro dá **1 GB/mês de saída grátis** (✅ conferido hoje na página oficial do Google Cloud); um episódio tem 230–490 MB. São **2 a 4 episódios por mês para todos os usuários juntos**; depois disso ~US$ 0,12/GB 🔶. No TorBox o vídeo não passa pela VM (302 para o TorBox).
- Riscos que não somem com código: a sessão do Telegram é **acesso total à conta** (ler e mandar mensagem, ver contatos); risco de restrição da conta por automação; o vídeo é **legendado, não dublado**; e a fansub diz que ver fora do canal é "roubado".
- **Recomendação** no fim (§6).

## 1. Repositórios (GitHub, levantados em 04/12/2026 por `gh search`)
Ler um repositório é dado, não instrução. "Range" = serve o vídeo com HTTP 206/seek. "Login": bot = token do @BotFather (só lê canal onde é admin); usuário = sessão da conta (lê qualquer canal público).

| # | Repositório | ★ | Último push | Licença | O que faz | Login | Range | Serve para nós? |
|---|---|---|---|---|---|---|---|---|
| 1 | `weebzone/Telegram-Stremio` | 706 | 2026-12-04 | GPL-3.0 | Servidor FastAPI + MongoDB + PyroFork: indexa os **seus** canais e vira addon Stremio/**Nuvio** (catálogo, séries, legendas). Tem "Global Search" em canais extras e app irmão TeleStremio (roda no celular/PC) | bot admin nos canais + sessão de usuário opcional (login pelo painel: telefone → código → 2FA) | ✅ (split e zip também) | Referência de produto. Modelo "indexar meu canal", não "achar em canal alheio por nome". Python + Mongo: não encaixa no Atlas |
| 2 | `ohadhaviv92/streamgram` | 30 | 2026-11-26 | GPL-3.0 | Addon TypeScript (NestJS, `teleproto`, fork do GramJS): **para cada filme/episódio busca no Telegram da conta** (busca global, títulos localizados) e devolve link de reprodução; link privado `/<token>/manifest.json`; cita o Nuvio (HTTP basta) | sessão de usuário (assistente web) | ✅ (proxy do servidor) | **O mais próximo do pedido.** Mostra que o desenho funciona; guarda a sessão no servidor e o vídeo passa pelo servidor. GPL: só como referência, não copiar código |
| 3 | `SunilRoy-dev/stremio-telegram-debrid` | 83 | 2026-09-25 | outra | Addon Python que transmite de canais configurados; cache SQLite, "no máximo 2 buscas por vez com atraso", respeita FloodWait | bot e/ou sessão (recomenda sessão: bot tem teto de 2 GB e é estrangulado) | ✅ 206 | Boas práticas anti-ban documentadas (§3.2) |
| 4 | `mhdzumair/mediaflow-proxy` | 846 | 2026-09-06 | MIT | Proxy de mídia para Stremio; rota `/proxy/telegram` por `t.me/<canal>/<id>` ou `chat_id+message_id`, download paralelo MTProto | `TELEGRAM_SESSION_STRING` (usuário ou bot) | ✅ "full HTTP range" | Peça pronta do "servir com Range", mas é Python e uma sessão por instância |
| 5 | `reuvengil/telegram-stremio-addon` | 0 | 2026-09-14 | — | NestJS + GramJS + Postgres: login por **QR** por pessoa, escolhe canais, cada um ganha seu manifest | sessão de usuário por pessoa (no banco) | 🔶 | Mostra o login por QR (sem digitar telefone no nosso site) |
| 6 | `EverythingSuckz/TG-FileStreamBot` | 1956 | 2026-03-07 | AGPL-3.0 | Bot em Go: manda um arquivo ao bot, recebe link de stream | bot (+ multi-bot) | ✅ | Não busca; só transforma arquivo em link |
| 7 | `weebzone/Surf-TG` | 192 | 2025-10-13 | GPL-3.0 | Web app que indexa **seu** canal e serve os arquivos | bot/sessão | ✅ | Não (índice do próprio canal) |
| 8 | `tgdrive/teldrive` | 3211 | 2026-12-02 | — | "Google Drive" em cima do Telegram (upload/stream) | sessão | ✅ | Não (armazenamento próprio) |
| 9 | `TechShreyash/TGDrive` | 98 | 2026-11-29 | MIT | Nuvem pessoal no Telegram, com stream | bot | ✅ | Não |
| 10 | `odysseusmax/tg-index` | 435 | 2023-01-24 | GPL-3.0 | Indexa chats e serve arquivos por HTTP | sessão | ✅ | Parado desde 2023 |
| 11 | `Aryan-mor/jellyfin-telegram` | 6 | 2026-11-17 | GPL-3.0 | Biblioteca Jellyfin a partir de canal privado | sessão | ✅ | Não |
| 12 | `Sante96/Tlex` | 2 | 2026-10-27 | MIT | Servidor de mídia do Telegram (FastAPI/Postgres) | — | 🔶 | Não |
| 13 | `aiskendi/pencarimovie-server` | 240 | 2026-12-03 | MIT | Servidor de busca de filmes com Telegram (indonésio) | — | 🔶 | Não lido a fundo |
| 14 | `VivxKumar07/Flixio` | 7 | 2026-11-11 | GPL-3.0 | App Android (Kotlin) estilo Stremio com Telegram | — | — | Não (é cliente) |
| 15 | `Kurdeus/tg-stream-cf-worker` | 5 | 2026-11-26 | MIT | Stream de arquivo do Telegram em Cloudflare Worker | bot | 🔶 | Bot: não lê canal alheio |
| 16 | `gram-js/gramjs` (npm `telegram`) | 1763 | 2026-07-14 | MIT | **Biblioteca MTProto em Node/TS**; `iterDownload` com `offset` | ambos | (bib.) | ✅ Usada no teste (2.26.22) |
| 17 | `mtcute/mtcute` | 598 | 2026-11-09 | MIT | Biblioteca MTProto TypeScript moderna (Node/Bun/Deno), `downloadAsIterable` com offset | ambos | (bib.) | ✅ Alternativa mais nova e tipada (0.32.8) |
| 18 | `tdlib/td` | 9353 | 2026-12-01 | BSL-1.0 | Biblioteca oficial (C++), binário nativo | ambos | (bib.) | Pesada para a e2-micro (1 GB) 🔶 |
| 19 | `LonamiWebs/Telethon` | 12064 | 2026-02-21 | MIT | Biblioteca Python de referência | ambos | (bib.) | Só Python |
| 20 | `kurigram-org/kurigram` (fork vivo do Pyrogram) | 862 | 2026-12-04 | LGPL-3.0 | Biblioteca Python | ambos | (bib.) | Só Python; o `pyrogram/pyrogram` original parou em 2024-12 |
| 21 | `nazar220160/TGConvertor` | 160 | 2026-10-31 | MIT | Converte sessões entre Telethon/Pyrogram/GramJS | — | — | Útil se a pessoa já tiver sessão de outro programa |
| 22 | `rohan-js/Telegram-Stremio`, `RISHAD-HASAN/telegram-stremio`, `deep12323/telegram-stremio` | 0–3 | 2026-11 | GPL | Cópias/variações recentes do nº 1 | — | — | Não acrescentam |

Fora do assunto, apareceram na busca e foram descartados: proxies MTProto (`9seconds/mtg`, `telemt`, `Flowseal/tg-ws-proxy`), clientes (Unigram).

Conclusão da tabela: **ninguém faz "achar em canal alheio por nome" sem uma conta logada**, e todos os que transmitem passam o vídeo pelo próprio servidor. Para o Atlas (Node/TS), a peça seria **GramJS ou mtcute**; o StreamGram é a prova de conceito mais próxima.

## 2. Desenho "config no link" (como o TorBox)
Hoje: `/<cfg>/`, cfg = base64url de `{"torbox":"…"}` (`src/userconfig.ts`), uma instância por conta (`createAccounts`), caminho nunca em log (`scrub.ts`, Caddy `output discard`).

Com Telegram ficaria `{"torbox":"…","tg":{"id":…,"hash":"…","s":"<StringSession>"}}`:
1. **Login:** a pessoa gera a sessão no próprio aparelho (script, como `scripts/telegram-at/login.cjs`, ou QR numa página nossa como o nº 5). O link passa a carregar a sessão (~350 caracteres em base64url).
2. **Busca (`/stream`):** `contacts.resolveUsername` do grupo (em cache longo) → `messages.search` pelo título (e título PT) → links `t.me/<canal>/<id>` → card → busca `"<título> Ep NN"` no canal **ou** leitura das mensagens logo depois do card → casar título + `Ep NN` (`match.ts` já sabe casar episódio) → stream com `url` = `/<cfg>/tg/<token>` e rótulo "🇧🇷 Legendado (Taled Fansub)". Nunca "Áudio PT": o nome não traz marca de dublagem (regra do produto).
3. **Reprodução (`/tg/<token>`):** o servidor conecta como a pessoa e repassa o arquivo com `Range` (`upload.getFile` em blocos de 512 KB alinhados; ver §4). HEAD não baixa nada.
4. Uma conexão MTProto por conta, fechada após alguns minutos parada.

### 2.1 Segurança (o ponto mais grave)
- A chave do TorBox dá acesso a uma conta de download. **A sessão do Telegram dá acesso total à conta da pessoa**: ler todas as conversas, mandar mensagem como ela, ver contatos, entrar em grupos. Não expira sozinha.
- No link, ela trafega em todo pedido do Nuvio, fica no histórico do app, na URL do manifest e (se a pessoa compartilhar o link) com quem receber. O `scrub.ts` e o Caddy evitam o log, mas o link é a credencial.
- Alternativa menos ruim: a sessão fica **só no servidor** (cifrada) e o link leva um token aleatório. Aí a VM passa a guardar segredos de terceiros — contra a decisão 👤 01/12 ("a VM não guarda chave").
- Mitigação que a pessoa controla: Telegram → Dispositivos → encerrar a sessão "Atlas" a qualquer hora.
- 👤 04/12: o usuário escolheu testar com a **conta principal** dele (eu recomendei conta de teste).

### 2.2 Risco de ban
- 🔶 O Telegram restringe contas que fazem muita chamada (FloodWait) e conta nova/virtual com uso automatizado. Buscar (`messages.search`) e resolver nomes (`resolveUsername`) têm limites baixos. Os projetos 3 e 2 tratam isso com cache, no máximo 2 buscas por vez e respeito ao FloodWait.
- 🔶 Os Termos de API do Telegram permitem clientes de terceiros com `api_id` próprio, mas proíbem uso abusivo; transmitir conteúdo pirata não é o uso previsto. Risco baixo por pessoa com uso pessoal; maior se muitas pessoas usarem o mesmo `api_id` (o nosso) num servidor só.

### 2.3 Banda
- ✅ e2-micro: **1 GB/mês** de saída (América do Norte → mundo, exceto China/Austrália), conferido em `cloud.google.com/free/docs/free-cloud-features` hoje. A frente AH já tinha anotado ~US$ 0,12/GB depois disso 🔶.
- O vídeo entra no servidor (entrada é grátis) e sai para o player (saída cobrada). Um episódio de 230–490 MB = 2 a 4 episódios por mês no total.
- Saídas: (a) rodar o Telegram **no aparelho da pessoa** (como o TeleStremio do nº 1: app local, o vídeo não passa por servidor) — não cabe no Nuvio sem app extra; (b) servidor com banda (Oracle tem 10 TB 🔶, mas exige CNPJ 👤 14/11); (c) a 7100 no Mac/PC de casa só para uso em casa.

### 2.4 Range/seek e casamento
- O player precisa de `Accept-Ranges: bytes` e 206 com `Content-Range`; o `/play` hoje faz 302. Para Telegram seria proxy de verdade, com memória limitada (blocos de 512 KB, sem guardar o arquivo).
- Casamento: o card dá a obra e o ano ("Never Give Up (2023)"); o episódio vem em "Never Give Up Ep 01" na legenda do vídeo. Dá para casar com `matchesWork` + "Ep NN"; o canal tem várias obras, então a leitura "depois do card" pode pegar episódio de outra obra se os posts se intercalarem — por isso exigir título **e** número.

### 2.5 Áudio
- Esses vídeos são **legendados** pela Taled Fansub (legenda embutida no vídeo, 🔶 pelo que o usuário descreveu), não dublados. No Atlas entram como "Legendado", abaixo de qualquer áudio PT.

### 2.6 Aviso da fansub
- O vídeo traz o aviso de que assistir fora do canal deles é "roubado". Ver pelo addon é **assistir fora do canal**, mesmo que o arquivo venha do próprio canal pela conta da pessoa. Também é distribuição de obra licenciada (o drama é do iQIYI, que publica oficialmente no YouTube — frente AS). Isso é para o usuário decidir; registro sem opinião técnica.

## 3. Teste real (04/12, Mac, conta principal do usuário 👤, só leitura)
Scripts: `scripts/telegram-at/login.cjs` (rodado **pelo usuário** no terminal dele: api_id/api_hash/telefone/código; o agente não digitou nada) e `scripts/telegram-at/fluxo.cjs` (GramJS 2.26.22, instalado fora do iCloud em `~/.cache/atlas-telegram-at`). Sessão só em `dados.nosync/telegram-sessao.local.json` (600). Não entrou em canal, não mandou mensagem.

| Passo | Resultado medido |
|---|---|
| Conectar | ✅ 0,57 s |
| Grupo `@DoramasRaposaDorameira`, busca "Never Give Up" (sem entrar no grupo) | ✅ 10 mensagens em 0,4 s; 2 com link `VariadosReservaRaposa/11394` (posts de 24/10/2024 e 11/03/2026) |
| Abrir `VariadosReservaRaposa/11394` | ⚠️ é um vídeo **"EP 01 - Her Private Life"**, outra obra: o link da moderação não leva ao card de Never Give Up (só leva ao canal). Ler "as mensagens depois do card" daria a obra errada |
| Canal: busca `"Never Give Up Ep 01"` | ✅ 1 resultado em 0,2 s: msg 9035, `TALED FANSUB - Never Give Up Ep 01.mp4`, 230 MB, `video/mp4`, 1398 s |
| Do zero até o arquivo escolhido | ✅ **~2,0 s** (5 chamadas MTProto) |
| HTTP `HEAD` | ✅ 200, `Accept-Ranges: bytes`, `Content-Length: 241404520` |
| Range no meio (1 KB em 120 MB) / no fim (`-2000`) | ✅ 206 em 2,7 s / 1,0 s |
| `ffprobe` pela URL | ✅ 4,6 s: H.264 1728×720, AAC estéreo, 23:19, 1,38 Mbit/s; **sem faixa de legenda** (ela é queimada na imagem: quadro de 10:00 mostra "AJOELHE-SE" e o selo "Taled"); áudio original (mandarim 🔶) |
| Seek a 15:00 + decodificar 10 s (`ffmpeg -ss 900`) | ✅ 6,6 s até terminar |
| 40 MB seguidos, um bloco de 512 KB por vez | ⚠️ 94 s = **0,44 MB/s** (o vídeo pede 0,17 MB/s: toca, com folga de 2,5×, mas sem margem para 1080p) |
| 4 pedidos de 10 MB em paralelo | ✅ 40 MB em 20 s = **~2 MB/s** (4,7×). Produção teria de baixar em paralelo (como o mediaflow-proxy) |

⛔ Não rodou: tocar no Nuvio (nem na instância `teste-nuvio`): o teste foi por ffprobe/ffmpeg no Mac; o `moov` do MP4 está no fim do arquivo (o player pede o fim antes de começar: +1 pedido, ~1 s). ⛔ Não medido pela VM (só o Mac, rede de casa). 🔶 Conta comum (não Premium): o Telegram limita a velocidade de download de conta grátis; Premium deve ser mais rápido.

Conclusão do teste: **o fluxo inteiro funciona e é rápido na busca (~2 s)**; o caminho certo é "buscar `<título> Ep NN` no canal", não seguir o link da moderação. Seek funciona. A velocidade só é confortável baixando em paralelo.

## 4. Recomendação
**Não implementar no addon público (VM) agora.** Por quê, em ordem de peso:
1. **Banda:** 1 GB/mês de saída na e2-micro = 2 a 4 episódios por mês para todo mundo; depois disso a conta do Google cobra. O TorBox não tem esse problema porque o vídeo não passa pela VM.
2. **Segurança:** pedir a sessão do Telegram no link é pedir a chave da conta inteira de cada pessoa; um link vazado expõe conversas e contatos, não só downloads.
3. **Conteúdo:** os vídeos são **legendados** (legenda queimada), não dublados — o foco do Atlas é áudio PT; e a fansub declara que ver fora do canal é "roubado". O mesmo drama tem canal oficial (iQIYI no YouTube, frente AS).

Se o usuário quiser mesmo assim, o caminho menos ruim é **uso pessoal na 7100 de casa** (Mac/PC na rede local, sem cota de saída), com a sessão só em `dados.nosync/` (nunca no link), uma conta, `match.ts` para casar `<título> Ep NN`, download em 4 blocos paralelos, rótulo "Legendado (Telegram)" e cache das buscas (anti-FloodWait). Estimativa 🔶: uma frente de Opus médio (fonte nova `sources/telegram.ts` + rota de proxy com Range + testes com Telegram falso).

Alternativa sem código: usar o **StreamGram** (nº 2) ou o **TeleStremio** (app local do nº 1) como addon separado no Nuvio, na máquina de casa; eles já fazem exatamente isto.

## 5. Depois da recomendação: respostas do usuário e caminho pelo TorBox (04/12)
👤 Respostas: **banda** → tentar o TorBox no lugar da VM; **segurança** → só o usuário vai usar, login no site na hora com os dados da pessoa, sessão **só no link**; **conteúdo** → legendado é aceito (só registrar).

✅ **O TorBox baixa do Telegram.** `GET /v1/api/webdl/hosters` (público, sem chave) lista o hoster **"Telegram"**, domínio `t.me`, `status: true`, nota "só canais e grupos públicos", 100 links/dia, até 100 GB por link. `VariadosReservaRaposa` é público.

Desenho novo (o vídeo não passa pela VM):
1. **Busca** (`/<cfg>/stream`): com a sessão do Telegram que vem no link, como no teste (§3): ~2 s, alguns KB. Devolve o stream com `url` = `/<cfg>/play/<token>`, rótulo "Legendado (Telegram)".
2. **`/play`** (só GET): `webdl/checkcached` (hash = md5 do link) → se não estiver, `webdl/createwebdownload` com `https://t.me/<canal>/<id>` → espera ficar pronto → `webdl/requestdl` → **302 para o TorBox**, igual ao torrent. Usa a mesma chave do TorBox que já vai no link.
3. A VM só passa JSON; a cota de 1 GB/mês deixa de importar.

Login no site (como pedido): a página `/` ganha "Entrar no Telegram": a pessoa digita api_id/api_hash (ou usamos um api_id do projeto 🔶), telefone, código e 2FA **no navegador**; a VM só repassa ao Telegram durante o login (ou o login roda todo no navegador com mtcute/GramJS, que funcionam em navegador ✅ pelos READMEs) e devolve a sessão para dentro do `cfg` do link. Nada gravado na VM. Alternativa sem digitar telefone: QR (como o nº 5 da tabela).

Teste real pelo TorBox: ver §5.1.

### 5.1 Teste do TorBox baixando o post (conta do usuário, 1 item adicionado com OK 👤)
Script `scripts/telegram-at/torbox-webdl.cjs`, rodado pelo usuário (chave digitada escondida no terminal dele).

| Passo | Resultado medido |
|---|---|
| `webdl/checkcached` (md5 do link) antes | `[]` (ninguém tinha pedido) |
| `webdl/createwebdownload` com `https://t.me/VariadosReservaRaposa/9035` | ✅ aceito (item 2550661) |
| TorBox baixar do Telegram (230 MB) | ✅ **~51 s** (painel do TorBox: "Initially Cached 51 seconds ago", "Download Ready") |
| `webdl/checkcached` depois | ✅ achado (nome, 241404520 bytes): o próximo pedido do mesmo link é instantâneo |
| `webdl/requestdl` | ✅ link no CDN do TorBox (`*.tb-cdn.cx`) |
| Range no meio | ✅ 206, `Accept-Ranges: bytes`, 0,7 s |
| 40 MB seguidos | ✅ 2,2 s = **17,9 MB/s** (40× o Telegram direto no Mac) |
| `ffprobe` no link do TorBox | ✅ H.264 1728×720, AAC, 23:19 |

⚠️ Armadilha achada: o `webdl/mylist?id=` ficou dizendo `downloading · 0%`, com `cached`/`download_finished`/`download_present` falsos e `files` vazio, por 139 s, enquanto o painel já mostrava pronto (a 1ª execução do script esperou à toa; o erro foi do script confiar só nesses campos). Na 2ª execução, a 1ª leitura ainda veio velha e a seguinte, 6 s depois, veio `completed`. Para o `/play`: decidir por `checkcached` (respondeu certo nas duas vezes) e, se precisar esperar, reler o `mylist` em vez de confiar na 1ª resposta.

⛔ Não rodou: tocar no Nuvio; login pelo site (só desenhado); busca rodando na VM (a VM teria de conectar ao Telegram com a sessão do link: ~2 s medidos no Mac).

**Recomendação revista (com as respostas 👤):** **implementar**, só para o usuário, nesse desenho: busca pelo Telegram com a sessão no link + reprodução pelo TorBox (`webdl`), sem vídeo na VM. Fica: (1) `src/sources/telegram.ts` (GramJS ou mtcute, busca `<título> Ep NN` no canal; grupo/canais configuráveis no link), casando por `matchesWork` + número do episódio, rótulo "Legendado (Telegram)"; (2) `/play` com o ramo `webdl` (checkcached → create → reler mylist → requestdl → 302); (3) login do Telegram na página `/` que devolve a sessão para o `cfg`; (4) testes com Telegram e TorBox falsos (`test/fake-torbox.ts`). Riscos que ficam: a sessão no link é a conta inteira (link só com o usuário); 100 links/dia no hoster do TorBox; risco de FloodWait/ban pequeno no uso de uma pessoa (cache das buscas); aviso da fansub registrado. Modelo e esforço sugeridos: Opus 5.5 alto (`/play`/TorBox + contrato com o Nuvio).

## 6. Arquivos
- `scripts/telegram-at/comum.cjs`, `login.cjs`, `fluxo.cjs` — teste, fora do `src/`.
- Sessão: `<repositório principal>/dados.nosync/telegram-sessao.local.json` (fora do Git e do iCloud). Para revogar: Telegram → Configurações → Dispositivos → "Atlas teste AT" → Encerrar, e apagar o arquivo.
