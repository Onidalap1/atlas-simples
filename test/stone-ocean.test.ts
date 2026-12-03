import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pickFile } from '../src/episode-file.js';
import { episodeFit, matchesWork } from '../src/match.js';
import { rankAll } from '../src/rank.js';
import { createAniraws, feedUrls, searchNames } from '../src/sources/aniraws.js';
import { nyaa } from '../src/sources/nyaa.js';
import type { Query } from '../src/types.js';

// Frente AQ (03/12/2026): JoJo T5 = Stone Ocean. O IMDb (38 ep.) vira 3 entradas do Kitsu: Part 1 (kitsu:44294, ep 1–12),
// Part 2 (kitsu:46010, = IMDb 13–24), Part 3 (kitsu:46598, = IMDb 25–38). Ninguém publica avulso com áudio PT:
// só pacotes. Fixtures reais de 03/12: RSS do Nyaa, páginas /view/1462320 (aKraa, Audio … Portuguese (Brazilian)),
// /view/1462566 (Anime Time Multi Audio), /view/1462314 (GST, legenda Brazilian Portuguese) e a API do Aniraws.
const fx = (n: string) => readFileSync(new URL(n, import.meta.url), 'utf8');

const imdb = (episode: number): Query => ({ type: 'series', id: 'tt2359704', title: "JoJo's Bizarre Adventure", anime: true, year: 2012, season: 5, episode });
const p1 = (ep: number): Query => ({
  type: 'anime', id: 'kitsu:44294', title: "JoJo's Bizarre Adventure: Stone Ocean", year: 2021, episode: ep, asImdb: imdb(ep),
  aliases: ['JoJo no Kimyou na Bouken: Stone Ocean', 'JoJo no Kimyou na Bouken: Sutōn Ōshan', 'Jojo part 6'],
});
const p2 = (ep: number): Query => ({
  type: 'anime', id: 'kitsu:46010', title: 'JoJo no Kimyou na Bouken: Stone Ocean Part 2', year: 2022, episode: ep, asImdb: imdb(12 + ep),
  aliases: ["JoJo's Bizarre Adventure STONE OCEAN Part 2"],
});
const p3 = (ep: number): Query => ({
  type: 'anime', id: 'kitsu:46598', title: 'JoJo no Kimyou na Bouken: Stone Ocean Part 3', year: 2022, episode: ep, asImdb: imdb(24 + ep),
  aliases: ["JoJo's Bizarre Adventure STONE OCEAN Part 3"],
});

const AKRAA = "[aKraa] JoJo's Bizarre Adventure: Stone Ocean [1080p] [WEB-DL] [H.264] [AAC 2.0] [Multi-Audio] [Multi-Subs]";
const ANIME_TIME = "[Anime Time] JoJo's Bizarre Adventure Part 6 - Stone Ocean [NF][Multi Audio][1080p][HEVC 10bit x265][Multi Sub] [Batch]";
const ANIME_TIME_P2 = "[Anime Time] JoJo's Bizarre Adventure Part 6 - Stone Ocean (Part 2) [NF][Dual Audio] [1080p][HEVC 10bit x265][Multi Sub] [Batch]";
const GST = "[GST] JoJo no Kimyou na Bouken Part 6: Stone Ocean - (01-12) [1080p][Dual-Audio][Multi-Subs] (JoJo's Bizarre Adventure)";
const ERAI_P2 = '[Erai-raws] JoJo no Kimyou na Bouken - Stone Ocean Part 2 - 01 ~ 12 [1080p][Multiple Subtitle] [ENG][PT-BR][SPA-LA][SPA][ARA][FRE][GER][ITA][RUS][JPN][POR]';
const ERAI_P3 = '[Erai-raws] JoJo no Kimyou na Bouken - Stone Ocean Part 3 - 01 ~ 14 [1080p][Multiple Subtitle][ENG][POR-BR][SPA-LA][SPA][ARA][FRE][GER][ITA][RUS][JPN][POR]';

describe('frente AQ — Stone Ocean: obra e pacote', () => {
  it('"A Part N - B" e "A Part N: B" são a obra "A: B" (a Part 6 é a da franquia)', () => {
    expect(matchesWork(ANIME_TIME, p1(1))).toBe(true);
    expect(matchesWork(GST, p1(1))).toBe(true);
    expect(matchesWork(AKRAA, p1(1))).toBe(true);
  });
  it('"B (Part 2)" e "B Part 2" são outra entrada do Kitsu para a Part 1', () => {
    expect(matchesWork(ANIME_TIME_P2, p1(5))).toBe(false);
    expect(matchesWork(ERAI_P2, p1(5))).toBe(false);
    expect(matchesWork(AKRAA, p2(1))).toBe(false);
    expect(matchesWork(ERAI_P2, p2(8))).toBe(true);
    expect(matchesWork("[Anime Time] JoJo's Bizarre Adventure Part 6 - Stone Ocean (Part 1+2+3) [NF][Dual Audio] [Batch]", p1(5))).toBe(true);
    // Entrada que já é uma Part: apelido sem "Part" não reprova a própria Part 2 (AoT Final Season Part 2).
    const aot2: Query = { type: 'anime', id: 'kitsu:43592', title: 'Shingeki no Kyojin: The Final Season Part 2', aliases: ['Attack on Titan: The Final Season'], episode: 1 };
    expect(matchesWork('[SubsPlease] Shingeki no Kyojin - The Final Season Part 2 - 01 (1080p)', aot2)).toBe(true);
  });
  it('faixa "01 ~ 12" / "(01-12)" é pacote do número do Kitsu, não o episódio 1', () => {
    expect(episodeFit(ERAI_P2, p2(1))).toBe('pack');
    expect(episodeFit(ERAI_P2, p2(8))).toBe('pack');
    expect(episodeFit(ERAI_P3, p3(14))).toBe('pack');
    expect(episodeFit(ERAI_P3, p3(15))).toBe('wrong');
    expect(episodeFit(GST, p1(5))).toBe('pack');
    expect(episodeFit('[Some-Stuffs] Jojo\'s Bizarre Adventure Stone Ocean 13-24 (1920x1080 Blu-Ray Opus)', p1(5))).toBe('wrong');
    expect(episodeFit('[X] Nome - 01 [1080p]', { type: 'anime', id: 'kitsu:1', title: 'Nome', episode: 2 })).toBe('wrong');
    // Número no fim do nome + " - 05" é o episódio 5, não a faixa 2–5; anos não são faixa.
    expect(episodeFit('[SubsPlease] Bungou Stray Dogs 2 - 05 (1080p)', { type: 'anime', id: 'kitsu:2', title: 'Bungou Stray Dogs 2', episode: 3 })).toBe('wrong');
    expect(episodeFit('[X] Nome 2021-2022 [1080p]', { type: 'anime', id: 'kitsu:3', title: 'Nome', episode: 5 })).toBe('unknown');
  });
  it('nome igual ao da obra, sem número nenhum, é o pacote da entrada (aKraa)', () => {
    expect(episodeFit(AKRAA, p1(7))).toBe('pack');
    // Outra coisa depois do nome (filme, arco) não vira pacote.
    expect(episodeFit('[X] One Piece Film Red [1080p]', { type: 'anime', id: 'kitsu:12', title: 'One Piece', episode: 1000 })).toBe('unknown');
  });
});

describe('frente AQ — Stone Ocean: busca', () => {
  it('Aniraws: "JoJo\'s" vira "jojo s" (a API separa no apóstrofo; "jojos" volta 0)', () => {
    expect(searchNames(p1(1))).toEqual(['jojos bizarre adventure stone ocean', 'jojo no kimyou na bouken stone ocean', 'jojo no kimyou na bouken suton oshan', 'jojo s bizarre adventure stone ocean']);
    // A API recusa `q` com mais de 160 caracteres: Steel Ball Run (4 nomes longos) fica nos 3 primeiros.
    const sbr: Query = { type: 'anime', id: 'kitsu:49847', title: 'Steel Ball Run: JoJo no Kimyou na Bouken', episode: 1,
      aliases: ["STEEL BALL RUN JoJo's Bizarre Adventure", "JoJo's Bizarre Adventure Part 7: Steel Ball Run", "JoJo's Bizarre Adventure: Steel Ball Run"] };
    expect(searchNames(sbr)).toEqual(['steel ball run jojo no kimyou na bouken', 'steel ball run jojos bizarre adventure', 'jojos bizarre adventure part 7 steel ball run']);
    expect(feedUrls(sbr).every(u => new URL(u).searchParams.get('q')!.length <= 160)).toBe(true);
    // As duas formas: "Frieren.Beyond.Journeys.End" (Arg0) só volta com "journeys".
    expect(searchNames({ type: 'anime', id: 'kitsu:46474', title: 'Sousou no Frieren', aliases: ["Frieren: Beyond Journey's End"], episode: 1 }))
      .toEqual(['sousou no frieren', 'frieren beyond journeys end', 'frieren beyond journey s end']);
  });

  it('Aniraws: os dois pacotes Multi-Audio da Part 1 entram com áudio PT (pacote)', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => {
      urls.push(String(u));
      return new Response(new URL(String(u)).searchParams.get('audio') === 'POR' ? fx('./aniraws-stone-ocean.json') : '[]', { status: 200 });
    }) as unknown as typeof fetch;
    const out = rankAll(await createAniraws(f).search(p1(5), new AbortController().signal), p1(5));
    expect(out.map(c => [c.title, c.audioPt, c.pack])).toEqual(expect.arrayContaining([[AKRAA, true, true], [expect.stringContaining('[Anime Time]'), true, true]]));
    const none = rankAll(await createAniraws(f).search(p2(1), new AbortController().signal), p2(1));
    expect(none).toEqual([]); // pacote da Part 1 não serve à Part 2
  });

  const VIEWS: Record<string, string> = { '1462320': fx('./nyaa-view-so-1462320.html'), '1462566': fx('./nyaa-view-so-1462566.html'), '1462314': fx('./nyaa-view-so-1462314.html') };
  const fakeNyaa = (rss: (q: string) => string, urls: string[]) => (async (u: string) => {
    const s = String(u);
    urls.push(s);
    const view = /\/view\/(\d+)/.exec(s)?.[1];
    if (view) return new Response(VIEWS[view] ?? '<html></html>', { status: 200 });
    return new Response(rss(new URL(s).searchParams.get('q') ?? ''), { status: 200 });
  }) as unknown as typeof fetch;

  it('Nyaa: 4ª consulta "<título> Multi" acha os pacotes da Part 1 (sem número de episódio no nome)', async () => {
    const urls: string[] = [];
    const f = fakeNyaa(q => (q.endsWith(' Multi') ? fx('./nyaa-so-p1-multi.xml') : q.endsWith(' 05') ? fx('./nyaa-so-p1-ep.xml') : '<rss></rss>'), urls);
    const out = rankAll(await nyaa.searchWith(p1(5), new AbortController().signal, f), p1(5));
    expect(urls.some(u => new URL(u).searchParams.get('q') === "JoJo's Bizarre Adventure: Stone Ocean Multi")).toBe(true);
    expect(out.find(c => c.title === AKRAA)).toMatchObject({ audioPt: true, pack: true });
    expect(out.find(c => c.title.startsWith('[GST]'))).toMatchObject({ audioPt: false, subPt: true, pack: true });
    expect(out.some(c => /\(Part [23]\)/.test(c.title))).toBe(false);
  });

  it('Nyaa: Part 2 ep 8 (IMDb 5x20) acha o pacote Erai com legenda PT', async () => {
    const urls: string[] = [];
    const f = fakeNyaa(q => (q.endsWith(' Multi') ? fx('./nyaa-so-p2-multi.xml') : '<rss></rss>'), urls);
    const out = rankAll(await nyaa.searchWith(p2(8), new AbortController().signal, f), p2(8));
    expect(out).toHaveLength(2); // 1080p [PT-BR] e 720p [POR-BR]
    expect(out.every(c => c.title.startsWith('[Erai-raws] JoJo no Kimyou na Bouken - Stone Ocean Part 2 - 01 ~ 12') && c.subPt && !c.audioPt && c.pack)).toBe(true);
  });

  it('Nyaa: Part 3 ep 6 (IMDb 5x30) acha o pacote Erai da Part 3', async () => {
    const f = fakeNyaa(q => (q.endsWith(' Multi') ? fx('./nyaa-so-p3-multi.xml') : '<rss></rss>'), []);
    const out = rankAll(await nyaa.searchWith(p3(6), new AbortController().signal, f), p3(6));
    expect(out).toHaveLength(2);
    expect(out.every(c => c.subPt && c.pack && c.title.includes('Part 3'))).toBe(true);
  });
});

describe('frente AQ — Stone Ocean: /play acha o arquivo dentro do pacote', () => {
  const erai = Array.from({ length: 12 }, (_, i) => ({ name: `[Erai-raws] JoJo no Kimyou na Bouken - Stone Ocean Part 2 - 01 ~ 12 [1080p][Multiple Subtitle]/[Erai-raws] JoJo no Kimyou na Bouken - Stone Ocean Part 2 - ${String(i + 1).padStart(2, '0')} [1080p][Multiple Subtitle][ABCDEF0${i % 10}].mkv`, size: 1e9 }));
  const akraa = ['Stone.Ocean', 'Prisoner.FE40536.Jolyne.Cujoh', 'The.Visitor.1', 'The.Visitor.2', 'Ep5', 'Ep6', 'Ep7'].map((t, i) => ({ name: `JoJos.Bizarre.Adventure.S05.1080p.NF.WEB-DL.Multi.Audio.AAC2.0.H.264-aKraa/JoJos.Bizarre.Adventure.S05E0${i + 1}.${t}.1080p.NF.WEB-DL.Multi.Audio.AAC2.0.H.264-aKraa.mkv`, size: 1e9 }));
  const animeTime = Array.from({ length: 12 }, (_, i) => ({ name: `[Anime Time] JoJo's Bizarre Adventure Part 6 - Stone Ocean [Multi Audio] [1080p][HEVC 10bit x265][Multi Sub]/JoJo's Bizarre Adventure Part 6 - Stone Ocean - ${String(i + 1).padStart(2, '0')}.mkv`, size: 1e9 }));
  it('Erai Part 2, ep 8 do Kitsu → "Part 2 - 08"', () => {
    expect(pickFile(erai, { type: 'anime', episode: 8, exactRelease: false })?.name).toMatch(/Part 2 - 08 \[/);
  });
  it('aKraa (S05E05) e Anime Time ("- 05"), ep 5 da Part 1', () => {
    expect(pickFile(akraa, { type: 'anime', episode: 5, exactRelease: false })?.name).toMatch(/S05E05/);
    expect(pickFile(animeTime, { type: 'anime', episode: 5, exactRelease: false })?.name).toMatch(/Stone Ocean - 05\.mkv$/);
  });
});
