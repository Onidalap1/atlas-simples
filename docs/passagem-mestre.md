**Status: lida em 04/12 13:55**

# Passagem do mestre (04/12/2026 ~13h50, 2ª versão)

## Ao receber o aviso ou ao assumir (limpo ou não)
1. Trocar a 1ª linha para `**Status: lida em <dd/mm HH:MM>**`.
2. `CronList`. Nenhum despertador próprio a recriar (§6).
3. Ler `CLAUDE.md`, esta passagem inteira, `ESTADO.md` ("Ponto de parada") e `PENDENTES.md`.
4. `list_sessions` com `linked: true`; conferir com a §4 (a mestre é a sessão `local_c3da800b-7ee7-436a-92f0-374d0f8bc2ec`, limpa).
5. Avisar o usuário em uma linha: "mestre de volta; despertadores ficaram; começando <trabalho>".
6. **Começar o trabalho combinado** (§10) agora.

## 6. Despertadores
- Nenhum (supervisor não está ligado neste projeto).

## 10. Primeiras ações do sucessor (trabalho combinado)
1. **AS + AV publicadas** (push e VM `7350fd0`, 04/12 ~13h55; ✅ pela VM: "Normal" = CAM + 3 🌐 Sem PT com Legenda PT (AtlasSubs); Never Give Up 1x1 = 2 streams YouTube iQIYI com `ytId`). Falta: usuário pôr a chave Gemini pela página `/` e testar no Nuvio (YouTube + legenda IA). Depois limpar a AS e a AV (com OK).
2. **AW** `local_8cf511f5-5f6e-495c-9593-ded786944186` (Telegram pelo TorBox, código, Opus alto) parou aos 25% e entregou: branch `claude/frente-aw-telegram-03e3bc` em `9e4e1a6` (busca pelo Telegram, `/play` pelo TorBox webdl, login por telefone ou QR, sessão cifrada no link; 572 testes na branch, sem push). **Revisão independente não voltou e teste real com a conta não foi feito.** Próximo: abrir **AW2** (Opus 5.5 alto, a partir dessa branch, brief novo com o que falta do `ESTADO.md`). Quando a frente terminar: revisar com cuidado (sessão do Telegram = conta inteira; nunca em log), juntar, OK de push, publicar.
3. `get_usage` em toda resposta; contexto da mestre na linha final. Avisar o usuário quando AS/AW perguntarem ou terminarem (👤 pediu).

## 1. Por que
Limpeza aos 25% de contexto (mestre em 23% em 04/12 ~13h45). Semanal 66%, 5 h 29%.

## 2. Checkpoint
- `main` local = merges da AV (`e6bb88c`), da AS (`a81b675`) e das correções da AS (`6b8d743`) + esta passagem, 594 testes, = origin = VM `7350fd0`. VM no código de `560b07f` (AU).
- VM: `https://atlas-nuviotv.duckdns.org`; app em `/opt/atlas-simples`. O DNS do Mac bloqueia as fontes BR: medir fonte BR pela VM.
- Git deste Mac sem identidade: `git -c user.name="Gustavo Wesley" -c user.email="gustavowesley@Mac-mini-de-Gustavo.local" …`.
- Conflitos de doc (`ESTADO.md`/`PENDENTES.md`) entre frentes: união dos dois lados, sem a linha "Agora" antiga do outro lado (script de uma linha em Python resolve).

## 3. Feito em 04/12 (esta mestre)
- **AS** estudo YouTube oficial + legenda por IA: 👤 "Sim, implementa" → código (`src/youtube.ts`, `src/ai-subtitles.ts`, chave Gemini no link). Juntado localmente, falta correção (§10.1).
- **AT** estudo Telegram (juntado e com push, `e4693e4`): fluxo funciona; TorBox baixa post de canal público (`webdl`). 👤 aprovou a frente de código → AW.
- **AU** "Normal" casava com "Loud House: Um Natal Fora do Normal" (título de uma palavra só no começo) e CAM "Legendado" saía Áudio PT: juntada, push, **publicada na VM `560b07f`** e conferida.
- **AV** 👤 recuo "sem PT": sem nada bom em PT (CAM com PT não conta, 👤), até 3 em outra língua no fim com "🌐 Sem PT" e "💬 Legenda PT (AtlasSubs)" só se existir. Juntada localmente.
- Telegram dos prints (Doramas Raposa): canais sem prévia na web; legendado pela Taled Fansub, que pede para não redistribuir (usuário ciente; legendado aceito 👤).
- AR e AQ limpas pelo usuário.

## 4. Em andamento
- AS/AV publicadas (§10.1) · AW parando aos 25% (§10.2).
- Sessão do Telegram "Atlas teste AT" na conta do usuário ainda ativa (revogar quando não usar).

## 5. Pendentes do usuário
- Responder a AW; pôr chave Gemini e testar YouTube/legenda IA no Nuvio depois da publicação; conferir "Normal" no Nuvio.
- Antigos: Stone Ocean `5:1` no Nuvio; Black Clover na conta TorBox; ideias sem decisão (cache curto do Comando, arcos em inglês, `cinemeta-live` no DoH).
