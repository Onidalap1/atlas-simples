**Status: lida em 03/12 18:13**

# Passagem do mestre (03/12/2026 ~18h)

## Ao assumir
1. Trocar a 1ª linha para `**Status: lida em <dd/mm HH:MM>**`.
2. Ler `CLAUDE.md`, esta passagem, `ESTADO.md` ("Ponto de parada") e `PENDENTES.md`.
3. `list_sessions` com `linked: true` da mestre anterior não vale para você; as sessões abaixo são da mestre `local_c3da800b-7ee7-436a-92f0-374d0f8bc2ec`.
4. Avisar o usuário em uma linha e perguntar a próxima frente.
**Despertador da mestre:** nunca peça a uma sessão de trabalho para criar (01/12 o aviso disparou na AJ e na AL, não na mestre).

## 1. Por que
Limpeza aos 25% de contexto (mestre em 24% ao fim do dia 03/12). Semanal 55%, 5 h 14%.

## 2. Checkpoint
- `main` = origin/main = VM = `8c619ec` (frente AQ) + o commit desta passagem (só docs). 545 testes.
- VM: `https://atlas-nuviotv.duckdns.org`, ssh `-i ~/.ssh/atlas_google ubuntu@35.255.168.235`, publicar com `sudo bash ~/atlas-deploy/vm/instalar.sh` (faz `git pull`). Log: `sudo journalctl -u atlas`. O DNS do Mac bloqueia as fontes BR: medir fonte BR pela VM.
- Git deste Mac **sem identidade**: commitar com `git -c user.name="Gustavo Wesley" -c user.email="gustavowesley@Mac-mini-de-Gustavo.local" …` (❓ configurar no repo: só com OK do usuário).

## 3. Feito em 03/12
- **AP (JoJo T6 Steel Ball Run):** Nyaa busca também `<nome IMDb> SxxEyy` e casa o nome do IMDb com a temporada certa; lê "Audios (15):". VM: `6:1` 5 streams (2 🇧🇷), `6:4` 5 (1 🇧🇷). 👤 usuário viu no Nuvio da TV depois de **atualizar o link** (a TV tinha o link antigo: nenhum pedido chegava).
- **AQ (Stone Ocean, T5):** pacotes "Part N - 01 ~ 12", 4ª consulta Nyaa `<título> Multi`, Aniraws com apóstrofo. VM: `5:1` 3 (2 🇧🇷), `5:7` 2 🇧🇷, `5:20`/`5:30` 2 legendados. **Part 2/3 dublado não existe publicado** (mestre conferiu Nyaa ×10 buscas + páginas, ApiBay, Knaben, Comando/RedeTorrents/Baixe pela VM): ⛔ fonte, não bug. Nyaa 2,7–4,9 s na VM (total 2,8–5,5 s, dentro dos 8 s).
- 👤 Cartão da lista (frente AO): "Ta bom assim gostei".
- 👤 Ideias do MeuStreamMux: aprovadas só lista rica, filtro de log, ícone/nome (já no ar). 2 quarentena, 4 perfil no link, 5 ffprobe, 6 M3U/IPTV, 7 H.264 4K: **não aprovadas**, não fazer sem pedido.
- `docs/RELATORIO-JOJO-T6.md` (diagnóstico).

## 4. Sessões (todas no main; 👤 "limpa, não arquiva")
AJ `local_cd55b997…` (clear recusado em 01/12: tinha trabalho vivo; tentar de novo) · AK `local_7b57c7a5…` · AL `local_77de5d95…` · AN `local_094a7110…` · AO `local_1168551f…` · AP `local_829635cf-79dd-4616-9ed4-463109bd3b60` · AQ `local_947b368b-e064-46e6-bc43-5e09d058052c`. Limpar (`clear_session`) quando o usuário pedir/aprovar.

## 5. Pendentes (do usuário)
- Post do Reddit para a AN (só se ele colar o texto).
- Black Clover na conta TorBox (❓ apagar à mão ou deixar).
- Conferir no Nuvio: Stone Ocean (`5:1` dublado em pacote; `/play` acha o arquivo no pacote — não testado com TorBox real).
