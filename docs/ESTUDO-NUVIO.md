# Estudo: como o Nuvio trabalha e como cada cliente consome streams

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

## B. Fatos do Nuvio por cliente

**Clientes** (a base do NuvioOS, segundo `nuvioos/CLAUDE.md` l.8; clones em `_referencias/nuvio-bases`):
Android original `8f31126` · Fork Apple 1 = **vatax3/NuvioTVOS** `c6cf8a7` · Fork Apple 2 = **bobsupra/NuvioTVOS** `701075d` · Fork Apple 3 = **Orivio** `dc8e691` · **NuvioOS** (esqueleto em desenvolvimento, não é o cliente em uso).
✅ = confirmado **lendo o código** (não tocando). Nenhum cliente foi executado. Caminhos abreviados: `A/` = Android `app/src/main/java/com/nuvio/tv/`; `V/` = vatax3 `Sources/`; `S/` = bobsupra `tvosApp/NuvioTV/Sources/`; `O/` = Orivio `OrivioTV/`; `N/` = `nuvioos/Pacotes/`.
**⚠️ = clientes divergem.**

| Fato | Android original | Fork 1 · vatax3 | Fork 2 · bobsupra | Fork 3 · Orivio | NuvioOS |
|---|---|---|---|---|---|
| **Toca `url` http** | ✅ `A/domain/model/Stream.kt:38-40` (primeira de `url`/`externalUrl` que não é magnet nem `torrent:`) | ✅ `V/Domain/Models.swift:597-600`; `V/Features/Streams/StreamsView.swift:391-393` | ✅ `S/Models/CatalogModels.swift:1693-1694` (`directURL`) | ✅ `O/Core/Sources/StreamResolver.swift:16-19` | ✅ pedido montado: `N/NuvioModelos/.../Models.swift:915-919`; `Testes/Unitarios/PlayerPedidoTests.swift:21-23`. 🔶 player real ainda em construção (F4) |
| **Toca `infoHash` só com debrid** | ✅ torrent sem URL vira `needsLocalDebridResolve` (`Stream.kt:50-57`). ⛔ motor de torrent local: não achei | ✅ sem debrid → `DebridError.notConfigured` (`V/.../StreamsView.swift:395-398`). ⛔ torrent local: não achei | ⚠️ ✅ debrid **ou** P2P local opcional com consentimento (`S/Core/Torrent/TorrentSession.swift`; `bobsupra/README.md:96`) | ⚠️ ✅ debrid (`StreamResolver.swift:26-35`) **ou** TorrServer externo opcional (`:37-40`). 🔶 `orivio/README.md:101` diz que torrent é filtrado: está desatualizado (`StreamsView.swift:697` mantém torrent com debrid) | ✅ `precisaResolver` sem debrid (`PlayerPedidoTests.swift:32-38`). ⛔ torrent local fora da v1 (`docs/PLANO.md` "Depois da v1") |
| **Ordem de escolha do arquivo no pacote** | ✅ **1) `filename` → 2) S/E → 3) `fileIdx` → 4) maior.** Se houve nome ou S/E e nada casou, **falha** (não cai no `fileIdx`). `A/core/debrid/DebridFileSelection.kt:19-44` | ⚠️ ✅ **1) `fileIdx` → 2) `filename` exato (nome base, sem caixa) → 3) maior. Não há S/E** (0 ocorrências de season/episode em `V/Data/Debrid/DebridClient.swift`). `:380-410`. Torbox e Premiumize chamam com `fileIndex: nil` (`:324`, `:363`) | ⚠️ ✅ **1) S/E (primeiro que casa) → 2) `fileIdx` (idx, idx-1, por id) → 3) maior.** `filename` não entra. `S/Core/Debrid/DebridProvider.swift:152-190` | ⚠️ ✅ **1) `fileIdx` (só Real-Debrid, com mapa do índice) → 2) S/E (3 padrões fixos de 2 dígitos, por substring) → 3) maior.** `filename` não entra. `O/Core/DebridService.swift:731-765`; RD `:816`; Torbox `:907` e Premiumize `:849` ignoram `fileIdx` de propósito | ✅ igual ao Android (porte): `N/NuvioDebrid/.../Ajudantes.swift:139-185` |
| **De onde vem S/E** | ✅ do episódio aberto no player: `A/ui/screens/player/PlayerRuntimeControllerStreams.kt:932,1592` | ⛔ não usa | ✅ `S/UI/Details/DetailsScreen.swift:1310,1670` | ✅ `video?.season/episode` (`StreamResolver.swift:30`) | 🔶 o resolvedor recebe S/E, mas o player do app ainda não o chama (só `Preparador.swift:46,52`) |
| **Uso de `behaviorHints.filename`** | ✅ 1º critério (`DirectDebridResolver.kt:231` → seletor `:19-26`) e `dn` do magnet | ⚠️ ✅ 2º critério, comparação exata do nome base (`StreamsView.swift:376,413` → `pickFile`) | ⚠️ ✅ lido e repassado (`S/Core/Debrid/DebridResolver.swift:41`), **mas não usado na escolha** (nenhum uso em `Core/Debrid` além do rótulo, `DebridStreamPresentation.swift:88`) | ⚠️ ✅ **não usado na escolha**; só rótulo (`O/Core/Models/StreamModels.swift:232,239`) | ✅ 1º critério e `dn` do magnet (`Ajudantes.swift:98-110,139-185`) |
| **Uso de `fileIdx`** | ✅ 3º critério, só sem nome/S-E (`DebridFileSelection.kt:38-40`); efetivo inclui `torrent:{hash}/{idx}` (`Stream.kt` `getEffectiveFileIdx`) | ⚠️ ✅ **1º**, mas só o campo `stream.fileIdx` (não lê `torrent:…/idx`) e **só o Real-Debrid** o aplica (`DebridClient.swift:251-269`; Torbox/Premiumize passam `nil`) | ⚠️ ✅ 2º, tolerante a erro de 1 (`DebridProvider.swift:176-183`); efetivo inclui URL `torrent:` (`CatalogModels.swift:1887`) | ⚠️ ✅ 1º, **só Real-Debrid** (`DebridService.swift:739-743,816`) | ✅ 3º (igual ao Android): `Models.swift:949-956` |
| **Legendas pela rota `/subtitles`** | ✅ `A/data/repository/SubtitleRepositoryImpl.kt:184-186` (extras no caminho) | ✅ `V/Data/StremioClient.swift:119-130`; chamada em `StreamsView.swift:68` | ✅ `S/Core/Addons/AddonTransportUrls.swift:94-130` (extras: `videoHash`, `videoSize`, `filename`); `S/Data/Repository/StreamsRepository.swift:657` | ✅ `O/Core/StremioAPI.swift:319-323` (sem extras) e `O/Core/Networking/AddonClient.swift:124` (com extras) | ✅ `N/NuvioAddons/.../StremioClient.swift:132-139` |

### Qual debrid cada cliente usa

| Debrid | Android | vatax3 | bobsupra | Orivio | NuvioOS |
|---|---|---|---|---|---|
| **TorBox** | ✅ visível (`DebridProvider.kt:32-48`) | ✅ `V/Data/Debrid/DebridClient.swift:331`; `Domain/SettingsModels.swift:931` | ✅ `S/Core/Debrid/TorboxResolver.swift` | ✅ `DebridService.swift:8-9,907` | ✅ `N/NuvioDebrid/.../Resolvedores.swift:27` |
| **Premiumize** | ✅ visível (`DebridProvider.kt:33,50`) | ✅ `DebridClient.swift:308` | ✅ `PremiumizeResolver.swift` | ✅ `DebridService.swift:849` | ✅ `Resolvedores.swift:75` |
| **Real-Debrid** | ⚠️ no código, **escondido** (`visibleInUi = false`, `DebridProvider.kt:66`) | ✅ `DebridClient.swift:250` | ✅ `RealDebridResolver.swift` | ✅ `DebridService.swift:785,816` | ⚠️ escondido (igual ao Android; `docs/estudos/debrid.md` §1) |
| Outros | — | — | AllDebrid e Debrid-Link só na lista, **sem resolvedor** (`DebridProvider.swift:28-32`) | ⚠️ **AllDebrid** também (`DebridService.swift:9,441`) | — |

### Divergências que importam (resumo)
1. **Pacote de temporada sem `filename`:** Android, bobsupra, Orivio e NuvioOS acham o episódio pelo S/E. O **vatax3 não tem S/E**: com TorBox ou Premiumize ele toca o **maior arquivo do pacote** (episódio errado), a menos que `behaviorHints.filename` bata exatamente com o nome do arquivo dentro do torrent.
2. **`fileIdx`:** é o 1º critério no vatax3 e no Orivio, mas só o Real-Debrid o aplica; com TorBox/Premiumize é ignorado. No Android e no NuvioOS é só o 3º critério.
3. **`filename`:** 1º critério no Android e no NuvioOS, 2º no vatax3, **ignorado** no bobsupra e no Orivio.
4. **Real-Debrid:** escondido no Android e no NuvioOS; ativo nos 3 forks. AllDebrid só no Orivio.
5. **Torrent sem debrid:** só o bobsupra (P2P próprio, com consentimento) e o Orivio (TorrServer externo) têm alternativa.

## C. O que isso muda no Atlas Simples
1. **Depende do cliente que o usuário usa** (❓ aberto, `PENDENTES.md`). Hoje o stream sai com `infoHash` de 40 hex minúsculo, sem `url`, sem `filename`, sem `fileIdx`: isso escolhe o episódio certo no Android, bobsupra, Orivio e NuvioOS, e **o episódio errado no vatax3 (+ TorBox/Premiumize)**.
2. **Nenhum cliente exige chave no addon.** O debrid fica no cliente; o passo 2 do `ESTADO.md` (TorBox no addon) continua opcional.
3. **Não há um valor de `filename`/`fileIdx` que sirva a todos sem saber o nome do arquivo dentro do torrent.** Mandar um `filename` exato resolveria o vatax3 e não atrapalha o Android (se não casar, cai no S/E), mas o addon hoje não conhece esse nome (só o do pacote). Decisão de produto depois de saber o cliente.
4. **Não verificado:** nenhum cliente foi executado; "toca" aqui é "o código aceita e entrega ao player". O teste real continua com o usuário.
