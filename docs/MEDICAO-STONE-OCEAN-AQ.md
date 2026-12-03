# Frente AQ — JoJo T5 (Stone Ocean) por pacote (03/12/2026)

Medição só leitura, rede real, sem TMDB e sem TorBox. Nyaa e Aniraws chamados direto (`resolveQuery` → `search` → `rankAll`), `HEAD` (= `main` com a AP) × branch. Formato das colunas: brutos · ranqueados (tem PT) · com áudio PT.

## O que existe (✅ páginas lidas em 03/12)
O IMDb junta a T5 em 38 ep.; o Kitsu separa: Part 1 `kitsu:44294` (ep 1–12), Part 2 `kitsu:46010` (= IMDb 13–24), Part 3 `kitsu:46598` (= IMDb 25–38). Ninguém publica avulso com áudio PT: **só pacotes, e só da Part 1**.

| Release | Nyaa | Conteúdo | PT |
|---|---|---|---|
| [aKraa] JoJo's Bizarre Adventure: Stone Ocean [Multi-Audio] | /view/1462320 | 12 arquivos `S05E01`…`S05E12` | **áudio** "Portuguese (Brazilian)" |
| [Anime Time] … Part 6 - Stone Ocean [NF][Multi Audio] [Batch] | /view/1462566 | 12 arquivos `… Stone Ocean - 01.mkv` | **áudio** ("Portugese" na página; o Aniraws lê POR do arquivo) |
| [GST] … Part 6: Stone Ocean - (01-12) [Dual-Audio] | /view/1462314 | `S05E01`…`S05E12` | legenda (Brazilian Portuguese); áudio JP+EN |
| [Erai-raws] … Stone Ocean Part 2 - 01 ~ 12 [PT-BR] / [POR-BR] | /view/1573284 | `… Part 2 - 01` … `- 12` | legenda |
| [Erai-raws] … Stone Ocean Part 3 - 01 ~ 14 [POR-BR] | /view/1650039 | | legenda |
| Anime Time (Part 1+2+3 / Part 2 / Part 3) [Dual Audio], Anime Chap S05E13–38 [Dual Audio], Rapta S05 | | | áudio JP+EN; Rapta só legenda (Part 1) |
| Tsundere-Raws S05 MULTi, GundamGuy MULTi | | | francês |

Fontes brasileiras (Comando, RedeTorrents, Baixe Torrent), TheRARBG, Knaben e ApiBay: **nada** com PT de Stone Ocean (buscado "JoJo", "Stone Ocean", "JoJo Stone Ocean"). Knaben só tem `S05E01 … DDP2.0-Kit` sem idioma.

## Causas
1. **Aniraws**: a API casa palavra por palavra e separa no apóstrofo do release ("JoJo's" = `jojo` + `s`). O addon mandava `jojos bizarre adventure stone ocean` → 0; com `jojo s …` volta o aKraa e o Anime Time Multi Audio (áudio PT).
2. **Nyaa**: a busca `"<título> 01"` exige o número; pacote sem número no nome (aKraa) e "Part 2 - 01 ~ 12" (Erai, ep 8) não voltam.
3. **Pacote**: `"Part 2 - 01 ~ 12"` era lido como o **ep 1** (o `" - 01"`); `"(01-12)"` e o nome sem número eram "incerto" (some).
4. **Obra**: `"JoJo's Bizarre Adventure Part 6 - Stone Ocean"` (Anime Time) e `"… Bouken Part 6: Stone Ocean"` (GST) não casavam com `"JoJo's Bizarre Adventure: Stone Ocean"`; e `"… Stone Ocean Part 2 …"` casaria com a Part 1.
5. Erai Part 3 escreve `[POR-BR]` (a Part 2 tem `[PT-BR]`): não era lido como legenda. GST escreve `Audio.........:` / `Subtitle…:` (pontilhado).

## O que mudou
- `aniraws.ts` `searchNames`: nome com apóstrofo vai nas duas formas (`journeys` e `journey s`: o Arg0 do Frieren só volta com a junta). A API recusa `q` com mais de 160 caracteres (400; quebrou o Steel Ball Run na 1ª versão): entra nome enquanto couber.
- `nyaa.ts`: 4ª consulta RSS `<título> Multi` (MULTi / Multi-Audio / Multiple Subtitle), em paralelo. Junto do "Dublado" com `|` não serve (75 por data: as IceBlue de Dr. STONE e Shingeki somem, medido). `PT_TAG` lê `POR-BR`. `parseView` aceita rótulo pontilhado.
- `match.ts`:
  - faixa `01 ~ 12` (qualquer espaço) ou `01-12` colado = pacote do número do Kitsu; `"Bungou Stray Dogs 2 - 05"` continua ep 5; `2021-2022` não é faixa;
  - anime cujo nome, fora de `[]`/`()`, é exatamente a entrada do Kitsu e não tem número = pacote da entrada (aKraa); `"One Piece Film Red"` continua incerto;
  - `"A Part N - B"` / `"A Part N: B"` = obra `"A: B"`;
  - pedido sem "Part" no título do Kitsu e release `"<nome> Part 2"` / `"(Part 3)"` = outra entrada (`laterPart`); `"(Part 1+2+3)"` fica.
- `/play`: nada mudou; teste novo confirma `pickFile` no Erai Part 2 (ep 8 → `Part 2 - 08`), aKraa (`S05E05`) e Anime Time (`- 05`).

## Antes × depois (Nyaa sozinho e Aniraws sozinho; rodada final)
| Consulta | Obra (Kitsu) | Nyaa | Aniraws | Nyaa (s) |
|---|---|---|---|---|
| `tt2359704:5:1` | Stone Ocean ep1 | 16·0·0 → 25·2·**1** | 0·0·0 → 2·2·**2** | 1,7 → 5,2 |
| `tt2359704:5:7` | Stone Ocean ep7 | 1·0·0 → 12·2·**1** | 0·0·0 → 2·2·**2** | 1,4 → 4,4 |
| `tt2359704:5:13` | Part 2 ep1 | 2·1·0 → 3·2·0 | 0 → 0 | 2,9 → 2,9 |
| `tt2359704:5:20` | Part 2 ep8 | 0·0·0 → 3·2·0 | 0 → 0 | 1,4 → 2,9 |
| `tt2359704:5:30` | Part 3 ep6 | 0·0·0 → 2·2·0 | 0 → 0 | 1,3 → 2,9 |
| `tt2359704:6:1` | Steel Ball Run ep1 | 12·4·3 → 86·4·3 | 24·11·3 → 24·11·3 | 4,4 → 4,9 |
| `tt2359704:6:4` | Steel Ball Run ep4 | 14·2·1 → 89·2·1 | 20·5·1 → 20·5·1 | 3,9 → 5,0 |
| `kitsu:46474:1` | Frieren ep1 | 78·0·0 → 153·6·0 | 45·13·1 → 74·14·**2** | 3,9 → 5,1 |
| `kitsu:12:1` | One Piece ep1 | 94·0·0 → 169·0·0 | 22·4·0 → = | 4,6 → 4,9 |
| `tt12343534:1:1` | Jujutsu ep1 | 78·0·0 → 152·4·0 | 97·24·3 → 97·25·**4** | 3,9 → 4,5 |
| `tt2560140:4:17` | AoT Final Season Part 2 ep1 | 13·0·0 → 42·0·0 | 73·7·0 → = | 3,4 → 4,0 |
| `tt13293588:2:13` | Mushoku II Part 2 ep1 | 19·1·0 → 72·5·0 | 67·11·1 → = | 4,3 → 5,1 |
| `kitsu:1555:33` | Shippuden ep33 | 75·0·0 → 81·0·0 | 2·0·0 → = | 1,9 → 2,9 |
| `tt9335498:1:1` | Demon Slayer ep1 | 76·0·0 → 142·2·0 | 102·12·1 → = | 3,5 → 4,9 |
| `kitsu:7442:1` | AoT ep1 | 79·1·1 → 152·1·1 | 75·3·0 → = | 3,9 → 5,4 |

Lista de títulos comparada linha a linha: **nenhum certo saiu** (o único "−" é o Erai Part 2 no 5:13, que passou de "episódio" a "pacote", o certo). Entraram:
- Stone Ocean Part 1: aKraa e Anime Time com áudio PT (pacote), GST legendado; Part 2/3: Erai legendado (pacote);
- Frieren, Jujutsu, Demon Slayer: pacotes Erai `01 ~ NN [POR-BR]` legendados, Judas S01 batch, Mo7tas; Mushoku Part 2: Erai `Part 2 - 01 [POR-BR]`;
- áudio PT novo: Frieren `[ToonsHub] … - 01 (Multi-Audio)` (Aniraws, pela forma `journey s`), Jujutsu `[hypx] Jujutsu Kaisen [Multi-Dub]` (pacote sem número).

## Lacunas
- **Tempo do Nyaa subiu ~0,5–1,5 s** (4,0–5,4 s nos títulos grandes; era 3,4–4,6), por mais candidatos e páginas (ainda no máximo 6). O prazo total é 8 s; o que passar completa o cache em segundo plano. Uma rodada só, do Mac; a VM não foi medida.
- Part 2 e Part 3: **não existe áudio PT** publicado no Nyaa/Aniraws/BR/TheRARBG/Knaben (só legenda Erai). Não é bug.
- Não testado com TorBox (`/play` real), nem pela VM, nem no Nuvio. O `/play` foi conferido só por `pickFile` com listas de arquivos montadas a partir das páginas do Nyaa.
- `[hypx] Jujutsu Kaisen` virou pacote da 1ª temporada pelo nome; se tiver mais de uma temporada dentro, o `/play` não escolhe (temporadas misturadas = ambíguo, sem arquivo), não erra.
