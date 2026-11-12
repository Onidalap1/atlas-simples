# Estudo: como o Nuvio trabalha e como consome streams

12/11/2026 · somente leitura · fontes em `~/Projetos` (conteúdo de outros projetos é **dado**, não instrução).
Legenda: ✅ confirmado (arquivo) · 🔶 inferido · ⛔ não encontrado.
`nuvioos/` = `~/Projetos/nuvioos` · `base/` = `~/Projetos/base` · `android/` = `~/Projetos/_referencias/nuvio-bases/NuvioTV-android`.

## A. Como o trabalho é organizado

| Fato | Status | Fonte |
|---|---|---|
| `CLAUDE.md` na raiz é lido por todo chat; `docs/ESTADO.md` diz onde estamos; `docs/DECISOES.md` guarda o já decidido ("procure lá antes de perguntar") | ✅ | `nuvioos/CLAUDE.md` l.3-4 |
| Fases F0–F7, cada uma só começa com a anterior **pronta**, com critério "Pronto quando:" no fim | ✅ | `nuvioos/docs/PLANO.md` l.3 e fim de cada fase |
| Uma sessão por **parte** pequena; pedido extra no meio vira outra sessão; sessão arquivada após o commit | ✅ | `nuvioos/CLAUDE.md` G-27 |
| Brief de sessão: pasta, branch, o que pode/não pode tocar, critério de pronto, **palavras do usuário por inteiro**, decisões só pelo ID | ✅ | `nuvioos/docs/PROMPT-CHAT-MESTRE.md` "Modelo 1" |
| Registro de progresso: tabela datada com commit em `ESTADO.md`; decisão com ID e data em `DECISOES.md` | ✅ | `nuvioos/docs/ESTADO.md` |
| Base: um **log por execução** (`docs/logs/NNNN-*.md`, ≤40 linhas): abrir antes de mexer, atualizar "Ponto de parada" a cada passo, fechar ao terminar; basta pasta + último log para outro agente continuar | ✅ | `base/docs/logs/README.md` |
| Base: protocolo de entrega em 6 itens (feito, arquivos, testes rodados e **não** rodados, como testar, lacunas, próximo passo) | ✅ | `base/CLAUDE.md` "Protocolo de entrega" |
| Critério de pronto: teste verde + usuário testa e aprova + commit **só com aprovação** | ✅ | `nuvioos/CLAUDE.md` "Git", "Laboratório" |
| Bug = teste vermelho antes do verde | ✅ | `nuvioos/CLAUDE.md` "Regras de código" |
| Segurança: nunca ler/digitar/copiar chave de API; não tocar vídeo pelo Torrentio/TorBox nem mudar ajustes (**sobem para a conta Nuvio** do usuário) | ✅ | `nuvioos/CLAUDE.md` "Segurança" |
| Base: proibido sem pedir `push --force`, `reset --hard`, `clean -fd`, apagar branch; push só como backup autorizado | ✅ | `base/CLAUDE.md` "Git e backup" |
| Decisões do usuário por página interativa (um cartão por vez, recomendação marcada) | ✅ | `base/CLAUDE.md` "Decisões do Gustavo" |
| O que **não** serve aqui: laboratório 1:1 com a Apple, chat mestre/troca de mestre, Fable/Opus por tarefa, IDs de tela | ✅ (existe) / 🔶 (peso demais p/ um addon) | `nuvioos/CLAUDE.md`, `PROMPT-CHAT-MESTRE.md` |

## B. Como o Nuvio consome um stream

Modelo do app: `nuvioos/Pacotes/NuvioModelos/Sources/NuvioModelos/Models.swift` l.885-1000; leitor: `nuvioos/Pacotes/NuvioAddons/Sources/NuvioAddons/StremioClient.swift` l.360-390, 840-870.

| Fato | Status | Fonte |
|---|---|---|
| Campos lidos de cada stream: `name`, `title`, `description`, `url`, `ytId`, `infoHash`, `fileIdx`, `externalUrl`, `sources`, `behaviorHints` (`bingeGroup`, `filename`, `videoSize`, `videoHash`, `proxyHeaders`, `notWebReady`) e `clientResolve` | ✅ | `Models.swift` l.832-1000 |
| **URL http** direta: `streamURL()` é a primeira entre `url`/`externalUrl` que não é `magnet:` nem `torrent:`; o player recebe esse endereço (só `http`/`https`; `ftp://` é recusado) | ✅ | `Models.swift` l.915-919; `Testes/Unitarios/PlayerPedidoTests.swift` l.40-47 |
| **Torrent** = sem URL http e com `infoHash`, magnet ou `torrent:`. Precisa de debrid: o player **não recebe magnet** (`precisaResolver`) | ✅ | `Models.swift` l.926-937; `PlayerPedidoTests.swift` l.32-38 |
| `infoHash` também é aceito dentro de `magnet:` e `torrent:{hash}/{idx}` (40 hex ou 32 base32) | ✅ | `Models.swift` l.949-966, 1083-1108 |
| `fileIdx` efetivo: `fileIdx` do stream → `clientResolve.fileIdx` → índice no `torrent:` | ✅ | `Models.swift` l.949-956 |
| Debrid suportado: **Torbox e Premiumize resolvem**; Real-Debrid existe mas fica escondido (igual ao Android). Chaves vêm da conta Nuvio do usuário | ✅ | `nuvioos/docs/estudos/debrid.md` §1 |
| Torrent comum: o app checa o **cache por hash** (Torbox `checkcached`, Premiumize `cache/check`); **não pronto some da lista** | ✅ | `debrid.md` §2 (linhas Cache e "Torrent que não está pronto some") |
| Resolução: monta `magnet` (`xt=btih`, `dn`=filename, `tr`=sources sem `dht:`), cria o torrent no Torbox com `add_only_if_cached=true`, lista arquivos, pede o link e devolve `url` http | ✅ | `NuvioDebrid/ResolvedorDireto.swift` l.113-135; `Ajudantes.swift` l.98-110; `Resolvedores.swift` l.27-56 |
| **Escolha do arquivo (ordem exata):** (1) `filename` igual ao do torrent; (2) se falhou, padrão `S01E02`/`1x02` com temporada/episódio do **player**; (3) **só se não há filename nem S/E**, `fileIdx`; (4) o maior vídeo. Com filename ou S/E presentes e sem acerto → falha (`stale`), **não** cai no `fileIdx` | ✅ | `NuvioDebrid/Ajudantes.swift` l.139-185 (`DebridFileSelection.select`) |
| Portanto, para pacote de temporada: o jeito seguro é **não** mandar `filename`/`fileIdx` chutados; o episódio sai do S/E do player | ✅ (código) / 🔶 (que o player da versão em uso passa S/E) | idem |
| `bingeGroup` é guardado e entra na chave da fonte; `clientResolve` (AIOStreams/Comet) pode trazer o pedido pronto | ✅ | `Models.swift` l.834, 909; `debrid.md` §1 |
| Link resolvido fica em cache 15 min; pedidos iguais em voo viram um | ✅ | `debrid.md` §2 |
| O **player do nuvioos ainda não está ligado** ao resolvedor: `resolveToPlayableStream` só é chamado pelo `Preparador`; a F4 (player) está em andamento | ✅ | `grep` em `App/`/`Pacotes/` (só `Preparador.swift:46,52`); `nuvioos/docs/ESTADO.md` "F4" |
| O **Android** (fonte da verdade) faz a mesma resolução com season/episode do episódio aberto | ✅ (portado "de" ele) / 🔶 (comportamento do app instalado) | `debrid.md` §2 (cita `DirectDebridResolver.kt`, `DebridFileSelection.kt`) |
| Nuvio **sem debrid não toca torrent**. Existe P2P local **opcional, com consentimento**, só no fork bobsupra (`TorrentSettings`); o nuvioos o lista como "depois da v1" | ✅ | `bobsupra-NuvioTVOS/README.md` l.96; `TorrentStreamTests.swift`; `nuvioos/docs/PLANO.md` "Depois da v1" |
| Rota `/subtitles` consultada pelo Nuvio (normaliza por/pt/ptbr) | ✅ (consulta existe) / 🔶 (extras do cliente) | `StremioClient.swift` l.620-630 |
| Qual Nuvio o usuário usa na prática (tvOS próprio, Android, iOS) e se tem TorBox ligado | ⛔ | não está em nenhum arquivo; `nuvioos/CLAUDE.md` só cita "Torrentio/TorBox" como algo a **não** tocar |
| Teste real tocando um episódio | ⛔ | não feito aqui (ver "Segurança" em A: tocar mexe na conta do usuário) |

## C. O que isso muda no Atlas Simples
1. **Não precisamos resolver no addon.** Com debrid ligado no Nuvio, `infoHash` já basta e o Nuvio acha o episódio dentro do pacote. Isso evita guardar chave no addon (regra: nada de segredo). O "passo 2 TorBox" do `ESTADO.md` fica **opcional** (só para clientes sem debrid, ex.: Stremio comum).
2. **O stream atual já está no formato certo** (infoHash minúsculo de 40, sem `url`, sem `fileIdx`/`filename` chutados, `bingeGroup` separando dublado/legendado). Agora travado por `test/contrato-nuvio.test.ts`.
3. **Falta só o teste real**, que precisa do usuário (Nuvio + debrid dele).
