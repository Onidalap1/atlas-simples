**Status: não lida**

# Passagem do mestre (01/12/2026 16:55)

## Ao receber o aviso ou ao assumir (limpo ou não)
O aviso que chama esta seção: "Aviso das HH:MM do mestre de atlas-simples: volte ao trabalho. Limpo ou não, abra docs/passagem-mestre.md, faça agora a seção "Ao receber o aviso ou ao assumir" e comece o trabalho combinado na hora da §10; se já fez, só confira."
1. Trocar a 1ª linha para `**Status: lida em <dd/mm HH:MM>**`.
2. `CronList` (não há despertadores recorrentes neste projeto; só os 2 avisos de uma vez da limpeza).
3. Ler `CLAUDE.md`, esta passagem, `ESTADO.md` ("Ponto de parada") e `PENDENTES.md`.
4. `list_sessions` com `linked: true`; conferir com a §4.
5. Avisar o usuário em uma linha: "mestre de volta; começando a Frente AO (juntar e publicar)".
6. Começar a §10. Segundo aviso: só confere.

## 1. Por que e quando
Limpeza aos 25% de contexto (plugin metodo-mestre; 👤 01/12 "voce ta desatualizado, /reload-plugins e use o /metodo-mestre:chat-mestre") · contexto 25% · janela 5 h 5% · semanal 9% · sessão do mestre: `local_c3da800b-7ee7-436a-92f0-374d0f8bc2ec`. Regra nova (já no `CLAUDE.md`): limite 25%, limpeza do mestre §9, modelo da mestre Sonnet 5.5 (o usuário trocou com /model; para juntar/revisar basta).

## 2. Checkpoint
- `main` = origin/main até `4cf8303` (frente AN) + o commit desta passagem e do `CLAUDE.md` (25%). VM na `fa1697b`/`e45c8f5` (AM) com a waifu corrigida; a VM ainda não tem a AO.
- Pastas: iCloud, `icloud liberar` feito (só Drive); `dados.nosync/` e `node_modules.nosync` ficam no Mac.
- Git: commite com `GIT_AUTHOR_NAME="Gustavo Wesley" GIT_AUTHOR_EMAIL="gustavowesley@Mac-mini-de-Gustavo.local"` (e `GIT_COMMITTER_*`); Co-Authored-By do reminder do app.

## 3. Estado por parte (01/12)
- **Feito, no main e publicado na VM (https://atlas-nuviotv.duckdns.org, ssh `-i ~/.ssh/atlas_google ubuntu@35.255.168.235`, `sudo bash ~/atlas-deploy/vm/instalar.sh`):** AI (conferência pós-VM), AJ (idioma The Final Problem: rótulo certo, sem bug), AK (vitrine `/` com a waifu, verde/dourado, título "Atlas"), AL (instalar igual Torrentio/Comet: chave do TorBox de cada pessoa no link `/<cfg>/`; `ATLAS_PREPARE`, chave de acesso e chave do TorBox da VM saíram), AM (fila curta de buscas, cache LRU, sobras da AL, fonte Torrent dos Filmes). 518 testes. Waifu corrigida pelo Codex já no ar.
- **Feito, no main, só docs:** AN (`docs/ESTUDO-MEUSTREAMMUX.md`; repo dele sem licença: só ideias; post do Reddit não lido, o Reddit bloqueia robôs).
- **Em andamento:** **Frente AO** `local_1168551f-1e61-4256-bf65-e34dbfd6cc34`, branch `claude/nice-einstein-70e245`, Opus médio: (1) lista mais rica em `format.ts` (🔊 canais, 🎬 codec/HDR/origem; linhas só do nome/MediaInfo, nada inventado), (3) filtro final de log (link com config/chave, `api_key`, token, cookie), ícone da waifu no manifest (`logo`). Ela vai perguntar ao usuário se o nome no app vira "Atlas". Quando ela avisar que terminou: revisar diff, `npm run check`, juntar no main, push, `instalar.sh` na VM, checar a página e o `manifest.json`, arquivar.
- **Pendente (ideias, nada aprovado ainda além do 1/3/waifu):** do estudo §5: 2 quarentena de release que falhou (12 h), 4 perfil de qualidade/teto de GB no link (conflita com "um link por config": decisão 👤), 5 ffprobe (grande, VM fraca). Outras: botão "conferir chave" na página, "preparar download" por pessoa, sobras da AL (scripts 7100).

## 4. Sessões
| Título | id | Estado | Ação |
|---|---|---|---|
| Frente AO | `local_1168551f-1e61-4256-bf65-e34dbfd6cc34` | trabalhando | esperar o aviso; é a única ativa |
| Frente AJ | `local_cd55b997-2577-4382-b0e2-0cf9b895266c` | parada (terminou) | arquivar (app recusou por estar aberta; pode `clear_session` ou o usuário arquivar) |
| Frente AK | `local_7b57c7a5-d198-48ac-8f66-cddfbe8c16f6` | parada (terminou) | idem |
| Frente AL | `local_77de5d95-ca4d-4cfc-b4f7-902fba9a7a8e` | parada (terminou) | idem |
| Frente AN | `local_094a7110-6d3b-4c19-a6dd-a702b35cd2b3` | parada (terminou) | idem |
AJ e AL dão os avisos da limpeza (+3 e +15 min); elas ficam sujas: limpe-as antes de usar. Nenhuma reserva limpa: abra frentes novas só num turno do usuário.

## 5. Fila por janela de 5 h
Janela 5 h em 5% (renova 22:10); semanal 9% (renova 08/12 06:00).

## 6. Despertadores
Nenhum recorrente. Avisos da limpeza: Frente AJ às ~17:00 e Frente AL às ~17:12 (cada um um `CronCreate` de uma vez).

## 7. Usuário
- Palavras: 👤 "Vish, mestre ta em 26 voce sabe oque fazer ne? ou nao" · 👤 "Ah sim voce ta desatualizado, /reload-plugins e use o /metodo-mestre:chat-mestre" · 👤 "Sim, pode pôr" (permissão do `clear_session` posta em `.claude/settings.local.json`, ignorado pelo Git).
- Gostou da lista rica, do log e do ícone da waifu ("tOP BELEZA", "waifu beleza").
- **Ele precisa testar:** instalar pelo site (colar a chave do TorBox, "Copiar link" no Nuvio), abrir um episódio e ver o ⚡ tocar; o modo por link ainda não foi testado num Nuvio real. Black Clover: se o item ainda estiver na conta TorBox, apagar à mão (o addon não limpa mais).
- Se quiser que o estudo cubra o post do Reddit, ele cola o texto aqui.

## 8. Acessos, ferramentas e limites
VM Google e2-micro (ssh pela chave `~/.ssh/atlas_google`; nunca imprimir `/etc/atlas/atlas.env`). Navegador do app para ver a página. Regras: nunca chave de API em log/chat; não tocar conta TorBox; push só da mestre.

## 9. Armadilhas
- `archive_session` é recusado com sessão aberta na tela ou com trabalho vivo: tente de novo depois ou o usuário arquiva.
- A mensagem para outra sessão fica na fila enquanto ela trabalha.
- Chamar `archive_session` duas vezes com a mesma entrada quando o hook mudar o input (a segunda leva o campo `session`).

## 10. Primeiras ações do sucessor (trabalho combinado: fechar a Frente AO)
1. Ao receber o aviso da AO (ou já terminada: `list_events limit 3` nela): conferir `git show --stat`, rodar `npm run check`, juntar `claude/nice-einstein-70e245` no `main`, push, `ssh … instalar.sh`, conferir `/` e o `manifest.json`, arquivar a AO.
2. Arquivar AJ, AK, AL e AN (ou pedir ao usuário se o app recusar).
3. Perguntar ao usuário a próxima frente (recomendação: ideias 2 e botão "conferir chave") e atualizar o "Ponto de parada" do `ESTADO.md`.

## Comandos para conferir
```bash
cd "$HOME/Library/Mobile Documents/com~apple~CloudDocs/Projetos/atlas-simples" && git log --oneline -5 && git status --short
```
