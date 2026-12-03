# Relatório: JoJo T6 (Steel Ball Run) sem dublado (03/12/2026)

Só leitura; nenhum código mudado. VM consultada sem chave TorBox (o modo com chave não foi testado). Diagnóstico local com `tsx` chamando `resolveQuery` + `nyaa.search` + `rankAll` do código atual.

## Nome certo
- IMDb `tt2359704` "JoJo's Bizarre Adventure": **T6 = Steel Ball Run** (2026, "Parte 7"; ep 11 já saiu). T5 = Stone Ocean ("Parte 6").
- Kitsu: `kitsu:49847` "Steel Ball Run: JoJo no Kimyou na Bouken".

## ✅ Existe dublado PT-BR (Netflix)
Páginas do Nyaa, lidas agora (campo "Audio" da descrição):
| Release ep 1 | Nyaa | Áudio PT |
|---|---|---|
| [ToonsHub] JoJos Bizarre Adventure S06E01 1080p NF WEB-DL **MULTi** | /view/2087790 | **Portuguese (Brazil)** |
| JoJos Bizarre Adventure 2012 S06E01 … **MULTi** … -VARYG | /view/2087796 | **Portuguese (Brazilian)** |
| [Feibanyama] JoJos Bizarre Adventure S06E01 … Multi-Audio | /view/2166823 | **Portuguese (Brazil)** |
| ep 11: [ToonsHub] … S06E11 … MULTi | /view/2190808 | **Portuguese (Brazil)** |
Os "DUAL"/"Dual-Audio" (ToonsHub DUAL, DKB, Anime Chap) são japonês+inglês; o Trix MULTi é JP/EN/FR (PT só legenda).

## O que o addon faz hoje
- VM, `tt2359704:6:1`: 2 streams, **só 💬 Legenda PT** (Aniraws). Nenhum do Nyaa.
- O IMDb vira consulta do Kitsu (`animeViaKitsu`): `type: anime`, título `Steel Ball Run: JoJo no Kimyou na Bouken`, `asImdb` S06E01.

## ✅ Causa (duas, no Nyaa)
1. **Termo de busca errado para esse nome.** `searchTerms` de anime manda `"Steel Ball Run: JoJo no Kimyou na Bouken 01"`. O Nyaa devolve **5** itens (Erai-raws, Joestar…); os releases MULTi se chamam `JoJos Bizarre Adventure S06E01 …` e o "01" solto não casa com "S06E01", então **nenhum dublado volta**. Com `Steel Ball Run S06E01` o Nyaa devolve 12, incluindo os MULTi. A 2ª consulta (`título + Dublado`) não ajuda: ninguém escreve "Dublado" nesses.
2. **Nem os 5 que voltam passam no casamento de obra.** `matchesWork` reprova os 5 (`[Erai-raws] JoJo no Kimyou na Bouken: Steel Ball Run - 01`: título com as partes invertidas). Eles não têm PT no áudio, mas a falha mostra que nome no formato "JoJo no Kimyou na Bouken: Steel Ball Run" também não casa.

🔶 Para o conserto (frente nova, a decidir): quando o anime vem pelo IMDb (`asImdb`), o Nyaa buscar também pelo nome do IMDb com `SxxEyy` (`JoJo's Bizarre Adventure S06E01`, ou um alias + `S06E01`) e o `matchesWork` aceitar os aliases/título do IMDb. As páginas já são lidas (`pickViews`, até 4) e o "Portuguese (Brazil)" vira áudio PT pelo `parseView`. Medir antes/depois em outros animes (Frieren, One Piece, Jujutsu) para não piorar.

## Log da VM
Não lido: não acessei a VM por SSH nesta investigação; o diagnóstico local reproduz o resultado da VM (mesmo código).

## Não feito
- Teste com a chave TorBox; tocar no Nuvio.
- Stone Ocean (T5) ep 1–12 vazio: o pacote Erai Part 1 não traz idioma no nome; não aprofundado.
