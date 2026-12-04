**Status: não lida**

# Passagem do mestre (04/12/2026 ~14h30)

## Ao receber o aviso ou ao assumir (limpo ou não)
1. Trocar a 1ª linha para `**Status: lida em <dd/mm HH:MM>**`.
2. `CronList`. Nenhum despertador próprio a recriar (§6).
3. Ler `CLAUDE.md`, esta passagem inteira, `ESTADO.md` ("Ponto de parada") e `PENDENTES.md`.
4. `list_sessions` com `linked: true`; conferir com a §4.
5. Avisar o usuário em uma linha: "mestre de volta; despertadores ficaram; começando <trabalho>".
6. **Começar o trabalho combinado** (§10) agora.

## 6. Despertadores
- Nenhum.

## 10. Primeiras ações do sucessor (trabalho combinado)
1. **AX** `local_eaab7b76-5581-4103-8b9c-3388a08cd78d` (Opus alto; branch a partir do `main`): YouTube trava em "Iniciando stream…" no **Nuvio para Mac** (print do usuário, Never Give Up 1x1, 2 itens iQIYI). A AX investiga, pergunta ao usuário a saída e implementa. Quando entregar: revisar, juntar, OK de push, publicar, arquivar.
2. `get_usage` em toda resposta; contexto da mestre na linha final. Avisar o usuário quando a AX perguntar ou terminar.

## 1. Por que
Limpeza aos 25% de contexto (mestre em ~23% em 04/12 ~14h30). Semanal 67%, 5 h 41%.

## 2. Checkpoint
- `main` = origin = VM `6b54d53` (código) + commits de doc depois; 635 testes.
- VM: `https://atlas-nuviotv.duckdns.org`; app em `/opt/atlas-simples`. Publicar: `ssh -i ~/.ssh/atlas_google ubuntu@35.255.168.235 'sudo bash ~/atlas-deploy/vm/instalar.sh'` (pelo **IP**: o nome DuckDNS não está no `known_hosts`); ver commit com `sudo git -c safe.directory=/opt/atlas-simples -C /opt/atlas-simples log --oneline -1`.
- Git deste Mac sem identidade: `git -c user.name="Gustavo Wesley" -c user.email="gustavowesley@Mac-mini-de-Gustavo.local" …`.
- `npm ci` aqui troca o atalho `node_modules` por pasta de verdade (armadilha no `CLAUDE.md`).
- Push/publicação: cada mudança nova pede OK próprio do usuário (o classificador barra push sem OK daquela mudança).

## 3. Feito em 04/12 (esta mestre)
- Página `/`: "Copiar" mostra o link numa caixa selecionada (antes `prompt()` bloqueado, não copiava) — `bccfdfa`.
- Chave do Gemini no formato novo do AI Studio ("AQ.…", mais longa) aceita na página e no servidor; erro esconde link velho; log esconde "AQ.…" e `x-goog-api-key` — `d68e378`. A página tem `max-age=300`: pedir ⌥⌘R ao usuário (sem cache ficou só oferecido, sem resposta).
- **AW + AW2 (Telegram pelo TorBox)** revisadas (2 revisões, 16 correções), juntadas e publicadas `6b54d53`. ✅ Usuário: item "💬 Legendado (Telegram)" ⚡ tocou no Nuvio Mac (Never Give Up 1x1).
- AS, AV, AT, AU, AW, AW2 arquivadas (👤 OK).

## 4. Em andamento
- AX (§10.1).
- Sessão do Telegram "Atlas teste AT" na conta do usuário ainda ativa (lembrar de revogar).

## 5. Pendentes do usuário
- Responder a AX; legenda por IA (Gemini) ainda não confirmada tocando; "Normal" no Nuvio.
- Pergunta aberta (sem resposta): tirar o cache de 5 min da página `/`.
- Antigos: Stone Ocean `5:1` no Nuvio; Black Clover na conta TorBox; ideias sem decisão (cache curto do Comando, arcos em inglês, `cinemeta-live` no DoH).
