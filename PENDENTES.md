# Pendentes (fonte única do que falta)

Legenda: ✅ confirmado · 👤 decisão do usuário · 🔶 inferido · ❓ perguntar

## Etapa 1 — Tocar no Nuvio (a mais importante)
- ✅ O Nuvio **não reproduz torrent sozinho**. Stream só com `infoHash` só toca se houver debrid (TorBox etc.) configurado no próprio Nuvio. Fonte: estudo do código do Nuvio (`StreamsView.swift`, `Models.swift`).
- ✅ O Nuvio toca `url` http direta. O caminho mais seguro é o addon devolver URL já resolvida.
- 🔶 Para pacote de temporada, mandar `fileIdx` e `behaviorHints.filename` (o Nuvio repassa ao debrid). Não confirmado em todos os provedores.
- ❓ O usuário usa TorBox no Nuvio ou prefere que o addon resolva com a chave dele?
- **Pronto quando:** um episódio de série com pacote toca no Nuvio, no episódio certo, com áudio PT. Teste feito pelo usuário (uma captura).

## Etapa 2 — Título em português
- ❓ Chave gratuita do TMDB (pt-BR) para casar filmes que os sites publicam com nome em português.
- **Pronto quando:** "O Poderoso Chefão" (ou outro filme só com nome PT) é achado no Comando.

## Etapa 3 — Mais fontes brasileiras
- RedeTorrents, BluDV... uma por vez, com teste de fixture e teste real.

## Etapa 4 — Anime
- AnimeTosho/Aniraws; legenda PT para anime.

## Etapa 5 — Legendas
- Rota `/subtitles` (o Nuvio consulta e normaliza por/pt/ptbr). 🔶 Extras enviados pelo cliente não verificados.
