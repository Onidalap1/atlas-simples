**Status: lida em 04/12 12:49**

# Passagem do mestre (04/12/2026 ~13h30)

## Ao receber o aviso ou ao assumir (limpo ou não)
1. Trocar a 1ª linha para `**Status: lida em <dd/mm HH:MM>**`.
2. `CronList`. Recriar o que faltar com o texto exato da §6 (os de uma vez que já passaram não se recriam).
3. Ler `CLAUDE.md`, esta passagem inteira, `ESTADO.md` ("Ponto de parada") e `PENDENTES.md`.
4. `list_sessions` com `linked: true`; conferir com a §4 (a mestre é a mesma sessão `local_c3da800b-7ee7-436a-92f0-374d0f8bc2ec`, limpa).
5. Avisar o usuário em uma linha: "mestre de volta; despertadores <ficaram | recriados>; começando <trabalho>".
6. **Começar o trabalho combinado** (§10) agora.

## 6. Despertadores
- Nenhum despertador próprio da mestre (supervisor não está ligado neste projeto).
- Avisos da limpeza (de uma vez, criados pelas sessões paradas): AR `local_eeb552b2-0b48-47c7-bcd0-60408b52bf05` em +3 min e AQ `local_947b368b-e064-46e6-bc43-5e09d058052c` em +15 min, a partir de 04/12 ~12:40.

## 10. Primeiras ações do sucessor (trabalho combinado: acompanhar a frente AS, a partir de agora)
1. `list_sessions` linked: ver o estado da AS `local_7e811d7d-8f12-4f0c-9bba-bc975110a1c6`. Se perguntou algo ao usuário, avisar em uma linha e mandar responder lá.
2. Quando a AS terminar: revisar o diff (`git show --stat`), conferir `docs/ESTUDO-YOUTUBE-OFICIAL-AS.md`, juntar no `main` com `--no-ff`, perguntar o push.
3. Limpar AR e AQ depois dos avisos (podem recusar com "live work": tentar uma vez por turno digitado).
4. `get_usage` em toda resposta; contexto da mestre na linha final.

## 1. Por que
Limpeza aos 25% de contexto (mestre em 24% em 04/12). Semanal 64%, 5 h 17%.

## 2. Checkpoint
- `main` = origin/main = `2fdf43e` (frente AR) + o commit desta passagem (só docs). VM no código de `8c619ec` (AQ): depois disso só docs, nada a publicar.
- VM: `https://atlas-nuviotv.duckdns.org`, ssh `-i ~/.ssh/atlas_google ubuntu@35.255.168.235`, publicar com `sudo bash ~/atlas-deploy/vm/instalar.sh`. O DNS do Mac bloqueia as fontes BR: medir fonte BR pela VM (Comando `comando1.com`, Rede `redestorrents.com`, Baixe `www.baixetorrent.org`).
- Git deste Mac sem identidade: `git -c user.name="Gustavo Wesley" -c user.email="gustavowesley@Mac-mini-de-Gustavo.local" …`.

## 3. Feito em 03–04/12
- 👤 **Autohost no Apple TV:** plano em `docs/PLANO-AUTOHOST-APPLETV.md` (app separado não fica em segundo plano no tvOS; viável só embutido no NuvioOS). "Deixa de lado por enquanto".
- **Frente AR (juntada):** `docs/MEDICAO-CATALOGO-ANIME-AR.md`. Kitsu tem 140/141 de 2026 e 92/100 anunciados (os 8 que faltam são continuações), cadastra ~292 dias antes da estreia. Recomendação aceita: **não fazer catálogo AniList**. Sobra opcional: meta pt-BR do TMDB para `kitsu:` (❓ não medido se o Nuvio usa o meta de outro addon com o mesmo prefixo).
- Consultas do usuário (sem código): "Koudo ni Hattatsu…" só estreia 07/2027 (AniList 220558). "Never Give Up" (今日宜加油, `tt26743807`, iQIYI) sem torrent em nenhuma fonte; iQ.com tem o vídeo atrás de player fechado/VIP (não contornar); **o canal oficial "iQIYI 爱奇艺" no YouTube tem os 40 episódios completos** → frente AS. O link Netflix 81594857 que ele mandou é outra série (coreana 2022); aparece em GB/IE/NZ.
- Sessões AJ–AR limpas (`clear_session`), não arquivadas (👤 "limpa, não arquiva").

## 4. Em andamento
- **AS** `local_7e811d7d-8f12-4f0c-9bba-bc975110a1c6` (Sonnet médio, branch `claude/frente-as-youtube-138930`): estudo da fonte "YouTube oficial" (`ytId` no stream; clientes tocam?; achar o episódio sem chave do Google; legenda PT; medir). Só doc + pergunta ao usuário se implementa. Ao terminar: revisar o doc, juntar no `main`, perguntar o push, limpar a sessão com OK.

## 5. Pendentes do usuário
- Conferir Stone Ocean `5:1` no Nuvio; Black Clover na conta TorBox (apagar à mão ou deixar); post do Reddit (só se ele colar).
- Ideias sem decisão: cache curto do Comando por termo; arcos de anime em inglês ("Mugen Train Arc"); `cinemeta-live` no DoH; botão "Assistir no app oficial" (`externalUrl`).
