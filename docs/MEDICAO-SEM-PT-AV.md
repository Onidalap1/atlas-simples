# Medição — frente AV, recuo "sem PT" (04/12/2026)

Só leitura, deste Mac, sem TorBox e **sem TMDB** (busca só pelo título original). `runStream` com as 9 fontes do `cli.ts`.
"antes" = itens com PT (a regra do PT não mudou; é exatamente a lista de antes). "depois" = + os 🌐 do recuo.

Regra (👤 04/12): o recuo só entra se nenhum release com áudio/legenda PT for bom; CAM/TS/telesync não conta como "tem PT"
(👤 04/12, pergunta da frente). No máximo 3, 720p+, nunca CAM/TS, sempre no fim; dublagem estrangeira sem MULTi por último;
um por resolução + áudio.

## Resultado

| Obra | antes (PT) | depois | observação |
|---|---|---|---|
| Normal `tt31195136` | 1 (CAM legendado) | +3 🌐 | o caso que motivou |
| Sinners `tt31193180` | 1 | igual | |
| Oppenheimer `tt15398776` | 11 | igual | |
| Dark `tt5753856:1:1` | 2 | igual | |
| Sing Sing `tt28479262` | 1 | igual | |
| Slow Horses `tt5875444:4:1` | 1 | igual | |
| Interstellar `tt0816692` | 0 aqui | +3 🌐 | sem TMDB as fontes BR buscam "Interstellar" e acham 0; na VM (com TMDB) tem PT e o recuo não entra |
| Wednesday `tt13443470:2:1` | 0 aqui | +3 🌐 | idem ("Wandinha") |
| Imaginary `tt26658104` | 0 | +3 🌐 | sem PT de verdade |

Legenda PT pela rota `/subtitles` (OpenSubtitles v3): Normal 5 (pob/por), Imaginary 3, Wednesday 2x1 5.

## Saída bruta

```
== Normal (tt31195136) 2629ms · antes 1 (áudio 0, leg 1) · depois +3 sem PT
  💬 1080p 👥? Comando · Normal (2026) Legendado CAMRip 1080p
  🌐 2160p 👥34 ThePirateBay · Normal.2026.MULTi.VFF.2160p.UHD.BluRay.HDR.Custom.H265.mkv
  🌐 1080p 👥174 ThePirateBay · Normal 2026 1080p WebRip EAC3 5 1 x265-Lootera
  🌐 1080p 👥76 TheRARBG · Normal.2026.MULTi.1080p.WEB.EAC3.5.1.H264-MTLQC
== Sinners (tt31193180) 1727ms · antes 1 (áudio 0, leg 1) · depois +0 sem PT
  💬 1080p 👥14 TheRARBG · Sinners 2025 1080p ITA ENG MULTI WEBRip x265 AAC V3SP4EV3R mkv
== Interstellar (tt0816692) 1631ms · antes 0 (áudio 0, leg 0) · depois +3 sem PT
  🌐 2160p 👥246 ThePirateBay · Interstellar.2014.2160p.PROPER.IMAX.REMUX.DV.HDR10+.TrueHD.7.1.Atmos-jennaortega
  🌐 2160p 👥132 Knaben · Interstellar 2014 2160p AV1 HDR10 EN/ITA/FR/ES OPUS 5.1-UH
  🌐 2160p 👥25 TheRARBG · Interstellar 2014 Eng Fre Ger Ita Por Spa Cze Pol Rus Jpn 2160p BluRay Hybrid Remux DV HDR
== Oppenheimer (tt15398776) 1676ms · antes 11 (áudio 5, leg 6) · depois +0 sem PT
  🇧🇷 2160p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  🇧🇷 1080p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  🇧🇷 1080p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  🇧🇷 1080p 👥? Torrent dos Filmes · Oppenheimer Torrent (2023) BluRay 720p/1080p Dual Áudio
  🇧🇷 1080p 👥? Torrent dos Filmes · Oppenheimer Torrent (2023) BluRay 720p/1080p Dual Áudio
  💬 2160p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  💬 2160p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  💬 1080p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  💬 1080p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  💬 720p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
  💬 720p 👥? RedeTorrents · Oppenheimer - 4K (2023) 5.1
== Dark (tt5753856:1:1) 1543ms · antes 2 (áudio 0, leg 2) · depois +0 sem PT
  💬 2160p 👥2 TheRARBG · Dark S01E01 Secrets 2160p NF WEB-DL DUAL DDP5 1 Atmos H 265-Kitsune
  💬 1080p 👥29 TheRARBG · Dark S01E01 Secrets 1080p NF WEB-DL DUAL DDP5 1 Atmos H 264-Kitsune
== Wednesday (tt13443470:2:1) 1550ms · antes 0 (áudio 0, leg 0) · depois +3 sem PT
  🌐 2160p 👥20 ThePirateBay · Wednesday S02E01 2022 2160p NF WEB-DL DDP5 1 Atmos DV H 265-HHWEB
  🌐 1080p 👥169 Knaben · Wednesday S02E01 1080p WEB h264-ETHEL
  🌐 1080p 👥5 Knaben · Wednesday S02E01 MULTI 1080p WEB X264-HiggsBoson
== Imaginary (tt26658104) 1816ms · antes 0 (áudio 0, leg 0) · depois +3 sem PT
  🌐 2160p 👥6 Knaben · Imaginary (2024) 2160p WEBRip 5.1 10Bit x265 -YTS
  🌐 1080p 👥23 ThePirateBay · Imaginary.2024.1080p.AMZN.WEBRip.1400MB.DD5.1.x264-GalaxyRG
  🌐 720p 👥10 Knaben · Imaginary.2024.720p.AMZN.WEBRip.800MB.x264-GalaxyRG
== Sing Sing (tt28479262) 2652ms · antes 1 (áudio 1, leg 0) · depois +0 sem PT
  🇧🇷 1080p 👥? RedeTorrents · Sing Sing (2024) 5.1
== Slow Horses (tt5875444:4:1) 1638ms · antes 1 (áudio 1, leg 0) · depois +0 sem PT
  🇧🇷 2160p 👥27 TheRARBG · Slow Horses S04E01 2160p ATVP WEB-DL DDP5 1 Atmos DV HDR H 265 DUAL-BiOMA
```
