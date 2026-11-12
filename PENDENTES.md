# Pendentes (fonte única do que falta)

Legenda: ✅ confirmado · 👤 decisão do usuário · 🔶 inferido · ❓ perguntar

## Etapa 1 — Tocar no Nuvio (a mais importante) — código pronto, falta o teste real
Estudo completo com fonte de cada fato: `docs/ESTUDO-NUVIO.md`.
- ✅ O Nuvio **não reproduz torrent sozinho**: stream só com `infoHash` toca se houver debrid (Torbox ou Premiumize) ligado no próprio Nuvio. Sem debrid, o torrent não toca (P2P local só existe no fork bobsupra, opcional).
- ✅ O Nuvio toca `url` http direta; torrent sem URL é resolvido por ele no debrid (checa o cache por hash; o que não está pronto some).
- ✅ **Escolha do arquivo no pacote diverge por cliente** (`docs/ESTUDO-NUVIO.md` §B). Android/NuvioOS: `filename` → S/E → `fileIdx` → maior. bobsupra: S/E → `fileIdx` → maior. Orivio: `fileIdx` (só Real-Debrid) → S/E → maior. **vatax3: `fileIdx` (só Real-Debrid) → `filename` exato → maior, sem S/E.**
- 👤→🔶 Decisão tomada pelo código, a confirmar: **o addon não resolve nem guarda chave**; manda `infoHash` e deixa o Nuvio achar o episódio. Por isso o pacote sai **sem** `filename`/`fileIdx` (travado em `test/contrato-nuvio.test.ts`). Se o usuário não usa debrid no Nuvio, a etapa vira "resolver no addon" (ver ESTADO, passo 2).
- ✅ Feito: contrato do stream testado (25 testes verdes).
- ❓ Qual cliente você usa (Android, vatax3, bobsupra, Orivio) e com qual debrid? — no vatax3 o pacote sem `filename` toca o episódio errado.
- ⛔ Não verificado: se o player da versão instalada passa temporada/episódio ao resolvedor (no código do NuvioOS o player ainda não está ligado; no Android sim, 🔶).
- **Teste real (feito pelo usuário, uma captura):** `npm start`; no Nuvio adicionar `http://<IP-do-Mac>:7100/manifest.json` (Apple TV precisa do IP da rede, não 127.0.0.1); abrir Breaking Bad 2x3.
- **Pronto quando:** um episódio de série com pacote toca no Nuvio, no episódio certo, com áudio PT. Se tocar o episódio errado → bug novo: teste vermelho (mandar `filename`/`fileIdx`) e depois corrigir.

## Etapa 2 — Título em português
- ❓ Chave gratuita do TMDB (pt-BR) para casar filmes que os sites publicam com nome em português.
- **Pronto quando:** "O Poderoso Chefão" (ou outro filme só com nome PT) é achado no Comando.

## Etapa 3 — Mais fontes brasileiras
- RedeTorrents, BluDV... uma por vez, com teste de fixture e teste real.

## Etapa 4 — Anime
- AnimeTosho/Aniraws; legenda PT para anime.

## Etapa 5 — Legendas
- Rota `/subtitles` (o Nuvio consulta e normaliza por/pt/ptbr). 🔶 Extras enviados pelo cliente não verificados.
