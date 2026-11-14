# Medição do Nyaa — frente AD (14/11/2026)

Método: `runStream` com as 8 fontes reais, **sem** chave TorBox e **sem** TMDB, instância nenhuma (script local). Cada título roda duas vezes: com todas as fontes e sem o Nyaa; "só Nyaa" = hash que nenhuma outra fonte trouxe e que o rank deixou passar. "Antes" = código do commit da frente AC; "depois" = com o conserto de `SEASON` (`match.ts`: ordinal `1º`/`1°` + "Temporada").

| Título (Kitsu) | Nyaa antes | Nyaa depois | Só Nyaa, áudio PT | Só Nyaa, legenda PT |
|---|---|---|---|---|
| Dr. STONE ep 3 | 0 | 0 (o IceBlue passa no rank, mas já veio por outra fonte) | 0 | 0 |
| Shingeki no Kyojin ep 5 | 0 | **1** | **1** (antes 0) | 0 |
| Tokyo Ghoul ep 3 | 0 | **1** | **1** (antes 0) | 0 |
| Jujutsu Kaisen ep 1 | 0 | 0 | 0 | 0 |
| Frieren ep 3 | 0 | 0 | 0 | 0 |
| One Piece ep 1 | 0 | 0 | 0 | 0 |

**Total:** antes 0 dublado/legendado só do Nyaa; depois **2 dublados** (0 legendados).
- https://nyaa.si/view/1307583 — `[IceBlue] Shingeki no Kyojin (1º Temporada) - [PT-BR][Dublado] 1080p WEB-DL`
- Tokyo Ghoul: `[IceBlue] Tokyo Ghoul (1° Temporada) - [PT-BR][Dublado] 1080p WEB-DL` (busca "Tokyo Ghoul Dublado" em nyaa.si; ex. do `[AT]` da AC: https://nyaa.si/view/1364645)

## Conserto
`SEASON` só aceitava `1ª`/`1a Temporada`; IceBlue/AnimesTorrent escrevem `(1º Temporada)`, `(1° Temporada)`. Agora `[ªaº°]`. Teste: `test/nyaa-ordinal.test.ts` (vermelho antes). "2º Temporada" para a 1ª vira `wrong`; "2ª Temporada 01 ~ 12" idem.

## Limites
- Amostra pequena (6 títulos). Só o Nyaa tem dublagem de poucos animes antigos; o resto já vem do Comando/RedeTorrents/Aniraws.
- Legenda PT só do Nyaa: 0 nesta amostra (as outras fontes já trazem legendado).
- 🔶 Pacote com faixa de episódios ao lado do ordinal ("(13-22) - (3° Temporada)") não foi tratado.
