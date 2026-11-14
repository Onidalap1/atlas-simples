import { describe, expect, it, vi } from 'vitest';
import { resolveQuery } from '../src/meta.js';
import { rank } from '../src/rank.js';
import { feedUrls } from '../src/sources/aniraws.js';
import { pickDetails } from '../src/sources/therarbg.js';
import type { Query, Release } from '../src/types.js';

/**
 * Frente T (14/11, teste do usuário no Nuvio): Apotecária aberta pelo IMDb (`tt26743760:3:5`, tipo série) deu 0.
 * Do 3x5 em diante não há release com áudio PT (os grupos lançam só japonês ou DUAL jpn+eng); há legendados com
 * trilha POR, que pelo Kitsu aparecem e pelo IMDb não. 👤 14/11: anime japonês aberto pelo IMDb também mostra
 * legenda PT, sempre depois do áudio PT. Anime = Cinemeta com gênero Animation e país Japan.
 */
let n = 0;
const freshId = () => `tt${String(9_200_000 + ++n)}`;
const cinemeta = (meta: Record<string, unknown>) => vi.fn(async () => Response.json({ meta })) as unknown as typeof fetch;
const H = (k: number) => k.toString(16).padStart(40, '0');
const rel = (title: string, k: number, hints?: Release['hints']): Release => ({ title, hash: H(k), magnet: `magnet:?xt=urn:btih:${H(k)}`, source: 'Aniraws', origin: 'internacional', ...(hints ? { hints } : {}) });

const apotecaria: Query = { type: 'series', id: 'tt26743760', title: 'The Apothecary Diaries', year: 2023, season: 3, episode: 5, anime: true };

describe('anime japonês pelo IMDb (Cinemeta)', () => {
  it('Animation + Japan marca a consulta como anime; série e filme', async () => {
    const meta = { name: 'The Apothecary Diaries', year: '2023–', genres: ['Animation', 'Drama', 'History'], country: 'Japan' };
    const s = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 3, episode: 5 }, AbortSignal.timeout(2000), cinemeta(meta), [500], undefined);
    expect(s).toMatchObject({ type: 'series', season: 3, episode: 5, anime: true });
    const m = await resolveQuery('movie', { kind: 'imdb', id: freshId() }, AbortSignal.timeout(2000), cinemeta({ ...meta, name: 'Spirited Away', year: '2001', country: 'Japan, United States' }), [500], undefined);
    expect(m.anime).toBe(true);
  });

  it('animação de fora do Japão (South Park, Arcane) e série japonesa que não é animação: não é anime', async () => {
    for (const meta of [
      { name: 'South Park', genres: ['Animation', 'Comedy'], country: 'United States' },
      { name: 'Arcane', genres: ['Animation', 'Action'], country: 'United States, France' },
      { name: 'Alice in Borderland', genres: ['Drama', 'Thriller'], country: 'Japan' },
      { name: 'Breaking Bad' },
    ]) {
      const q = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 1, episode: 1 }, AbortSignal.timeout(2000), cinemeta(meta), [500], undefined);
      expect(q.anime, meta.name).toBeUndefined();
    }
  });
});

describe('rank: legenda PT no anime aberto pelo IMDb', () => {
  const dual = rel('[ToonsHub] The Apothecary Diaries S03E05 1080p CR WEB-DL DUAL AAC2.0 H.264 (Dual-Audio, Multi-Subs)', 1, { audioPt: false, subPt: true, source: 'page-label' });
  const multi = rel('[VARYG] The Apothecary Diaries S03E05 1080p CR WEB-DL MULTi AAC2.0 H.264 (Multi-Subs)', 2, { audioPt: true, subPt: true, source: 'page-label' });
  const outroEp = rel('[ToonsHub] The Apothecary Diaries S03E04 1080p CR WEB-DL AAC2.0 H.264 (Multi-Subs)', 3, { audioPt: false, subPt: true, source: 'page-label' });
  const semPt = rel('[Yameii] The Apothecary Diaries - S03E05 [English Dub] [CR WEB-DL 1080p H264 AAC]', 4);

  it('sem dublado: o legendado PT aparece (antes: lista vazia)', () => {
    const out = rank([dual, outroEp, semPt], apotecaria);
    expect(out.map(c => c.hash)).toEqual([H(1)]);
    expect(out[0]).toMatchObject({ audioPt: false, subPt: true });
  });

  it('com dublado: áudio PT primeiro, legendado embaixo', () => {
    expect(rank([dual, multi], apotecaria).map(c => [c.hash, c.audioPt])).toEqual([[H(2), true], [H(1), false]]);
  });

  it('série que não é anime: o dublado acima do legendado (frente W)', () => {
    const { anime: _, ...serie } = apotecaria;
    expect(rank([multi, dual], serie).map(c => [c.hash, c.audioPt])).toEqual([[H(2), true], [H(1), false]]);
  });
});

describe('fontes: o anime pelo IMDb pede os legendados', () => {
  it('Aniraws: além do áudio, legenda POR e PT-BR do episódio', () => {
    const urls = feedUrls(apotecaria).map(u => new URL(u).searchParams);
    expect(urls.map(p => p.get('audio') ?? `sub:${p.get('subtitles')}:${p.get('episode_number')}`)).toEqual(['PT-BR', 'POR', 'sub:POR:5', 'sub:PT-BR:5']);
    const { anime: _, ...serie } = apotecaria;
    expect(feedUrls(serie)).toHaveLength(2);
  });

  it('TheRARBG: abre o "Multi-Subs" do episódio (pode trazer POR na legenda)', () => {
    const links = [{ title: '[Judas] Kusuriya no Hitorigoto (The Apothecary Diaries) - S03E05 [1080p][HEVC x265 10bit][Multi-Subs] (Weekly)', url: 'https://therarbg.com/post-detail/fc10b9/x/' }];
    expect(pickDetails(links, apotecaria)).toHaveLength(1);
    const { anime: _, ...serie } = apotecaria;
    expect(pickDetails(links, serie)).toHaveLength(0);
  });
});

/**
 * Frente T, 2ª parte (👤 14/11 "Sim, medir e fazer"): pelo IMDb o anime só tinha o nome em inglês; Erai-raws, DKB e
 * Onalrie usam só o romaji ("Kusuriya no Hitorigoto"): 3x6 pelo IMDb 6 legendados, pelo Kitsu 12. O romaji vem dos
 * títulos alternativos do TMDB (país JP, tipo "Romaji"; medido em 14/11: Apotecária, AoT, Frieren, Demon Slayer, Chihiro).
 */
describe('anime pelo IMDb: romaji do TMDB vira apelido', () => {
  const KEY = 'b'.repeat(32);
  function fake(meta: Record<string, unknown>, alts: { iso_3166_1: string; title: string; type?: string }[]) {
    const asked: string[] = [];
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta });
      if (url.hostname === 'anime-kitsu.strem.fun') return Response.json({ meta: { name: 'Kusuriya no Hitorigoto 3rd Season', year: '2026', type: 'series', aliases: [],
        videos: [{ episode: 6, imdb_id: 'tt26743760', imdbSeason: 3, imdbEpisode: 6 }] } });
      if (url.pathname.startsWith('/3/find/')) return Response.json({ tv_results: [{ id: 220542, name: 'Diários de uma Apotecária', first_air_date: '2023-10-22' }] });
      if (url.pathname === '/3/tv/220542/alternative_titles') return Response.json({ results: alts });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    return { f, asked };
  }
  const apoMeta = { name: 'The Apothecary Diaries', year: '2023–', genres: ['Animation', 'Drama'], country: 'Japan' };
  const apoAlts = [
    { iso_3166_1: 'US', title: 'The Apothecary Diaries' }, { iso_3166_1: 'JP', title: '薬屋のひとりごと(第3期)' },
    { iso_3166_1: 'JP', title: 'Kusuriya no Hitorigoto 2nd Season' }, { iso_3166_1: 'JP', title: 'Kusuriya no Hitorigoto', type: 'Romaji' },
  ];

  it('Apotecária: "Kusuriya no Hitorigoto" entra em aliases (só o romaji marcado, sem temporada nem japonês)', async () => {
    const { f } = fake(apoMeta, apoAlts);
    const q = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 3, episode: 6 }, AbortSignal.timeout(2000), f, [500], { key: KEY, fetch: f });
    expect(q).toMatchObject({ anime: true, altTitles: ['Diários de uma Apotecária'], aliases: ['Kusuriya no Hitorigoto'] });
    // e o Aniraws busca pelos dois nomes
    expect(new URL(feedUrls(q)[0]!).searchParams.get('q')).toBe('(the apothecary diaries|kusuriya no hitorigoto)');
  });

  it('prefere o tipo "Romaji" ao Hepburn com acento (Frieren)', async () => {
    const { f } = fake({ ...apoMeta, name: "Frieren: Beyond Journey's End" }, [
      { iso_3166_1: 'JP', title: 'Sōsō no Furīren', type: 'Hepburn Romanization' }, { iso_3166_1: 'JP', title: 'Sousou no Frieren', type: 'Romaji' },
    ]);
    const q = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 1, episode: 1 }, AbortSignal.timeout(2000), f, [500], { key: KEY, fetch: f });
    expect(q.aliases).toEqual(['Sousou no Frieren']);
  });

  it('série que não é anime não pede os alternativos por isso (e não ganha apelido)', async () => {
    const { f, asked } = fake({ name: 'Breaking Bad', genres: ['Crime'], country: 'United States' }, apoAlts);
    const q = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 2, episode: 3 }, AbortSignal.timeout(2000), f, [500], { key: KEY, fetch: f });
    expect(q.aliases).toBeUndefined();
    expect(asked.some(p => p.includes('alternative_titles'))).toBe(false);
  });

  it('pelo Kitsu os apelidos são os do Kitsu: a consulta IMDb do anime não pede os alternativos (não soma tempo)', async () => {
    const { f, asked } = fake(apoMeta, apoAlts);
    const q = await resolveQuery('anime', { kind: 'kitsu', id: String(70_000 + ++n), episode: 6 }, AbortSignal.timeout(2000), f, [500], { key: KEY, fetch: f });
    expect(q.asImdb).toMatchObject({ season: 3, episode: 6 });
    expect(asked.some(p => p.includes('alternative_titles'))).toBe(false);
  });
});

/**
 * Frente T, 3ª parte (👤 14/11 "faz a correção, para todos"): pelo IMDb o anime era série, e o legendado de fansub
 * vem só com o número ("Shingeki no Kyojin - 01"): numa série esse episódio incerto some (AoT 1x1: 2 pelo IMDb, 5 pelo
 * Kitsu; Demon Slayer 1x1: 2 e 12). O anime-kitsu dá, por episódio do IMDb, o `kitsu_id` e o `kitsuEpisode` (medido
 * em 14/11 em 7 animes): o anime aberto pelo IMDb vira a consulta do Kitsu, a mesma de quem abre pelo catálogo de anime.
 */
describe('anime pelo IMDb segue o caminho do Kitsu', () => {
  const imdb = (k: number) => `tt${String(9_300_000 + k)}`;
  function fake(tt: string, opts: { animeKitsu?: 'ok' | 'fora' } = {}) {
    const asked: string[] = [];
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(`${url.hostname}${url.pathname}`);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Attack on Titan', year: '2013–2023', genres: ['Animation', 'Action'], country: 'Japan' } });
      if (url.hostname === 'anime-kitsu.strem.fun' && url.pathname === `/meta/series/${tt}.json`) {
        if (opts.animeKitsu === 'fora') return new Response('', { status: 503 });
        return Response.json({ meta: { name: 'Attack on Titan', imdb_id: tt, videos: [
          { season: 1, episode: 1, kitsu_id: '7442', kitsuEpisode: 1 },
          { season: 4, episode: 17, kitsu_id: '44240', kitsuEpisode: 1 },
        ] } });
      }
      if (url.hostname === 'anime-kitsu.strem.fun' && url.pathname === '/meta/anime/kitsu:7442.json') return Response.json({ meta: { name: 'Attack on Titan', year: '2013', type: 'series', aliases: ['Shingeki no Kyojin'],
        videos: [{ episode: 1, imdb_id: tt, imdbSeason: 1, imdbEpisode: 1 }] } });
      if (url.hostname === 'anime-kitsu.strem.fun' && url.pathname === '/meta/anime/kitsu:44240.json') return Response.json({ meta: { name: 'Shingeki no Kyojin: The Final Season Part 2', year: '2022', type: 'series', aliases: [],
        videos: [{ episode: 1, imdb_id: tt, imdbSeason: 4, imdbEpisode: 17 }] } });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    return { f, asked };
  }

  it('AoT 1x1 pelo IMDb = kitsu:7442 ep 1, com a consulta IMDb junto', async () => {
    const tt = imdb(1);
    const { f } = fake(tt);
    const q = await resolveQuery('series', { kind: 'imdb', id: tt, season: 1, episode: 1 }, AbortSignal.timeout(2000), f, [500], undefined);
    expect(q).toMatchObject({ type: 'anime', id: 'kitsu:7442', episode: 1, aliases: ['Shingeki no Kyojin'], asImdb: { type: 'series', id: tt, season: 1, episode: 1, anime: true } });
    // e o legendado só com o número volta a aparecer
    const sub = rel('[SubsPlease] Shingeki no Kyojin - 01 (1080p) [ABCD1234]', 9, { audioPt: false, subPt: true, source: 'page-label' });
    expect(rank([sub], q).map(c => c.hash)).toEqual([H(9)]);
  });

  it('4x17 (Final Season Part 2 ep 1): a entrada certa do Kitsu, não a 1ª', async () => {
    const tt = imdb(2);
    const q = await resolveQuery('series', { kind: 'imdb', id: tt, season: 4, episode: 17 }, AbortSignal.timeout(2000), fake(tt).f, [500], undefined);
    expect(q).toMatchObject({ type: 'anime', id: 'kitsu:44240', episode: 1, asImdb: { season: 4, episode: 17 } });
  });

  it('anime-kitsu fora do ar ou episódio sem par: segue como série (anime pelo IMDb, como antes)', async () => {
    const tt = imdb(3);
    const q = await resolveQuery('series', { kind: 'imdb', id: tt, season: 1, episode: 1 }, AbortSignal.timeout(2000), fake(tt, { animeKitsu: 'fora' }).f, [500], undefined);
    expect(q).toMatchObject({ type: 'series', id: tt, season: 1, episode: 1, anime: true });
    const tt2 = imdb(4);
    const q2 = await resolveQuery('series', { kind: 'imdb', id: tt2, season: 2, episode: 9 }, AbortSignal.timeout(2000), fake(tt2).f, [500], undefined);
    expect(q2).toMatchObject({ type: 'series', id: tt2, season: 2, episode: 9, anime: true });
  });

  it('série que não é anime nem pergunta ao anime-kitsu', async () => {
    const asked: string[] = [];
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(url.hostname);
      return Response.json({ meta: { name: 'Breaking Bad', genres: ['Crime'], country: 'United States' } });
    }) as typeof fetch;
    const q = await resolveQuery('series', { kind: 'imdb', id: imdb(5), season: 2, episode: 3 }, AbortSignal.timeout(2000), f, [500], undefined);
    expect(q.type).toBe('series');
    expect(asked).toEqual(['v3-cinemeta.strem.io']);
  });
});
