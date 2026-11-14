import { describe, expect, it, vi } from 'vitest';
import { resolveQuery } from '../src/meta.js';
import { createSearch } from '../src/search.js';
import { rank } from '../src/rank.js';
import { matchesWork } from '../src/match.js';
import { runStream } from '../src/handler.js';
import { createTokens } from '../src/tokens.js';
import { TorBox } from '../src/torbox.js';
import { baixetorrent, parsePost as btPost, sameOriginal } from '../src/sources/baixetorrent.js';
import { comando } from '../src/sources/comando.js';
import { redetorrents, pickPosts as rtPick } from '../src/sources/redetorrents.js';
import type { Query, Release, Source } from '../src/types.js';
import { FAKE_KEY, fakeTorbox, files, newState } from './fake-torbox.js';

/**
 * Frente L (👤 13/11: ligar anime nas brasileiras com 4 correções). Medição em docs/MEDICAO-ANIME-BR.md.
 * Nomes reais dos sites (Comando, RedeTorrents, Baixe Torrent) e do Kitsu.
 */
const H = (c: string) => c.repeat(40);
const rel = (title: string, hash: string, detail?: string): Release =>
  ({ title, ...(detail ? { detail } : {}), hash, magnet: `magnet:?xt=urn:btih:${hash}`, source: 'RedeTorrents', origin: 'brasileira', via: 'imdb' });

// Naruto Shippuden ep 33 do Kitsu = S2E1 do IMDb (medido no Kitsu real)
const shippuden: Query = {
  type: 'anime', id: 'kitsu:1555', title: 'Naruto: Shippuuden', aliases: ['Naruto: Shippuden'], year: 2007, episode: 33,
  asImdb: { type: 'series', id: 'tt0988824', title: 'Naruto: Shippuden', aliases: ['Naruto: Shippuuden'], year: 2007, season: 2, episode: 1 },
};

describe('1) Kitsu → IMDb: temporada e episódio do IMDb para as brasileiras', () => {
  let n = 0;
  const kitsuMeta = (extra: object) => Response.json({ meta: { name: 'Naruto: Shippuuden', year: '2007', aliases: ['Naruto: Shippuden'], ...extra } });
  const fetcher = (kitsu: () => Response, cinemeta: () => Response) => vi.fn(async (u: unknown) =>
    (String(u).includes('anime-kitsu') ? kitsu() : cinemeta())) as unknown as typeof fetch;

  it('o Kitsu informa imdb_id + imdbSeason/imdbEpisode: vira uma consulta de série com o título do Cinemeta', async () => {
    const id = String(70_000 + ++n);
    const f = fetcher(
      () => kitsuMeta({ imdb_id: 'tt0988824', videos: [{ id: `kitsu:${id}:33`, episode: 33, imdb_id: 'tt0988824', imdbSeason: 2, imdbEpisode: 1 }] }),
      () => Response.json({ meta: { name: 'Naruto: Shippuden', releaseInfo: '2007–2017' } }));
    const q = await resolveQuery('anime', { kind: 'kitsu', id, episode: 33 }, AbortSignal.timeout(2000), f, [500]);
    expect(q).toMatchObject({ type: 'anime', title: 'Naruto: Shippuuden', episode: 33 });
    expect(q.asImdb).toMatchObject({ type: 'series', id: 'tt0988824', title: 'Naruto: Shippuden', season: 2, episode: 1 });
    expect(q.asImdb!.aliases).toContain('Naruto: Shippuuden'); // o romaji do Kitsu também casa ("Sousou no Frieren")
  });

  it('filme de anime: consulta de filme com o ano do Kitsu (Chihiro: 2001 no Kitsu e nos sites, 2003 no Cinemeta)', async () => {
    const id = String(70_000 + ++n);
    const f = fetcher(
      () => Response.json({ meta: { name: 'Spirited Away', year: '2001', type: 'movie', imdb_id: 'tt0245429', videos: [{ id: `kitsu:${id}:1`, episode: 1 }] } }),
      () => Response.json({ meta: { name: 'Spirited Away', year: '2003' } }));
    const q = await resolveQuery('anime', { kind: 'kitsu', id, episode: 1 }, AbortSignal.timeout(2000), f, [500]);
    expect(q.asImdb).toMatchObject({ type: 'movie', id: 'tt0245429', title: 'Spirited Away', year: 2001 });
  });

  it('sem IMDb no Kitsu, ou Cinemeta falhando: a consulta de anime sai igual, só sem asImdb', async () => {
    const a = String(70_000 + ++n), b = String(70_000 + ++n);
    const semImdb = fetcher(() => kitsuMeta({ videos: [{ id: `kitsu:${a}:1`, episode: 1 }] }), () => new Response(null, { status: 500 }));
    expect((await resolveQuery('anime', { kind: 'kitsu', id: a, episode: 1 }, AbortSignal.timeout(2000), semImdb, [200])).asImdb).toBeUndefined();
    const cinemetaFora = fetcher(
      () => kitsuMeta({ imdb_id: 'tt0988999', videos: [{ id: `kitsu:${b}:1`, episode: 1, imdb_id: 'tt0988999', imdbSeason: 1, imdbEpisode: 1 }] }),
      () => new Response(null, { status: 503 })); // id IMDb sem cache: o Cinemeta falha de verdade
    const q = await resolveQuery('anime', { kind: 'kitsu', id: b, episode: 1 }, AbortSignal.timeout(2000), cinemetaFora, [200]);
    expect(q).toMatchObject({ type: 'anime', title: 'Naruto: Shippuuden', episode: 1 });
    expect(q.asImdb).toBeUndefined();
  });

  it('a busca manda a consulta IMDb às fontes brasileiras (e marca via imdb); as de anime recebem a de anime', async () => {
    const seen: Record<string, Query> = {};
    const br: Source = { id: 'br', origin: 'brasileira', types: ['movie', 'series'], animeViaImdb: true, search: async q => { seen.br = q; return [rel('Naruto Shippuden - 2ª Temporada', H('1'))].map(({ via: _, ...r }) => r); } };
    const nyaa: Source = { id: 'nyaa', types: ['anime'], search: async q => { seen.nyaa = q; return []; } };
    const filmes: Source = { id: 'filmes', types: ['movie', 'series'], search: async () => { throw new Error('não devia ser chamada'); } };
    const out = await createSearch({ sources: [br, nyaa, filmes] })(shippuden);
    expect(seen.br).toBe(shippuden.asImdb);
    expect(seen.nyaa).toBe(shippuden);
    expect(out.releases[0]).toMatchObject({ via: 'imdb', origin: 'brasileira' });
    expect(out.reports.map(r => r.id).sort()).toEqual(['br', 'nyaa']);
  });

  it('anime sem asImdb: as brasileiras ficam de fora (nada de temporada adivinhada)', async () => {
    const br = { id: 'br', types: ['movie', 'series'], animeViaImdb: true, search: vi.fn(async () => []) } as Source;
    await createSearch({ sources: [br] })({ ...shippuden, asImdb: undefined });
    expect(br.search).not.toHaveBeenCalled();
  });

  it('Comando, RedeTorrents e Baixe Torrent atendem anime pela consulta IMDb', () => {
    for (const s of [comando, redetorrents, baixetorrent]) expect(s.animeViaImdb).toBe(true);
  });

  it('rank: release via imdb é julgado pela temporada do IMDb (S2E1), não pelo episódio absoluto 33', () => {
    const r = rank([
      rel('Naruto Shippuden - 2ª Temporada Completa (2007)', H('2'), '2ª TEMPORADA DUBLADA DUAL ÁUDIO MKV 480P'),
      rel('Naruto Shippuden - 1ª Temporada Completa (2007)', H('3'), '1ª TEMPORADA DUBLADA DUAL ÁUDIO MKV'),
      rel('Naruto Shippuden 5ª Temporada 720p Dual', H('4')),
    ], shippuden);
    expect(r.map(c => c.hash)).toEqual([H('2')]);
    expect(r[0]).toMatchObject({ pack: true, audioPt: true });
  });

  it('rank: anime mantém a regra "áudio ou legenda PT" também via imdb', () => {
    const r = rank([rel('Naruto Shippuden - 2ª Temporada - Legendado (2007)', H('5'))], shippuden);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ audioPt: false, subPt: true });
  });

  it('com TorBox: o token do /play leva a temporada e o episódio do IMDb (o arquivo do pacote é 2x01)', async () => {
    const state = newState();
    state.cached.set(H('6'), files('Naruto Shippuden 2x01 Dublado.mkv', 'Naruto Shippuden 2x02 Dublado.mkv'));
    const tokens = createTokens('c'.repeat(64));
    const { streams } = await runStream('anime', 'kitsu:1555:33', {
      resolve: async () => shippuden,
      search: async () => ({ releases: [rel('Naruto Shippuden - 2ª Temporada (2007)', H('6'), '2ª TEMPORADA DUBLADA DUAL ÁUDIO')], reports: [{ id: 'br', ok: true, count: 1, ms: 1 }], complete: true, fromCache: false }),
      torbox: { client: new TorBox(FAKE_KEY, fakeTorbox(state).api), tokens },
    }, 'http://127.0.0.1:7100');
    expect(streams).toHaveLength(1);
    const url = (streams[0] as { url: string }).url;
    const v = tokens.verify(url.split('/play/')[1]!);
    expect(v).toMatchObject({ ok: true, claim: { h: H('6'), k: 'series', s: 2, e: 1 } });
    expect(JSON.stringify(streams[0])).not.toContain('sem o episódio');
  });
});

describe('2) obra derivada não casa (já era falso positivo pelo IMDb)', () => {
  const onePiece: Query = { type: 'series', id: 'tt0388629', title: 'One Piece', year: 1999, season: 1, episode: 1 };
  const naruto: Query = { type: 'series', id: 'tt0409591', title: 'Naruto', year: 2002, season: 1, episode: 1 };
  it.each([
    ['ONE PIECE: A Série 1ª Temporada Completa Torrent (2023) Dual Áudio 5.1', onePiece],
    ['Lego One Piece: A Série 1ª Temporada Torrent (2026) Dual Áudio 5.1 WEB', onePiece],
    ['One Piece - 1ª Temporada Live Action (2023) 5.1', onePiece],
    ['Naruto Shippuden - 1ª Temporada Completa (2007)', naruto],
    ['Boruto: Naruto Next Generations 1ª Temporada Completa Torrent (2017)', naruto],
  ])('%s', (title, q) => expect(matchesWork(title, q)).toBe(false));

  it.each([
    ['One Piece Completo Torrent − Dual Áudio / Dublado WEB-DL 720p', onePiece],
    ['Naruto Clássico - 1ª Temporada (2002)', naruto],
    ['Naruto - 1ª Temporada (2002)', naruto],
    ['Naruto Shippuden - 2ª Temporada Completa (2007)', shippuden.asImdb!],
    ['[ToonsHub] One Piece - 1100 (Multi-Audio)', onePiece],
    // "A Série" como nome brasileiro de série legítima, do mesmo ano da obra pedida: não é derivado
    ['Percy Jackson e os Olimpianos: A Série 1ª Temporada (2023)', { type: 'series', id: 'tt12324366', title: 'Percy Jackson and the Olympians', altTitles: ['Percy Jackson e os Olimpianos'], year: 2023, season: 1, episode: 1 } as Query],
  ])('continua casando: %s', (title, q) => expect(matchesWork(title, q)).toBe(true));
});

describe('3) Baixe Torrent: título original em japonês não reprova o post', () => {
  const frieren: Query = { type: 'series', id: 'tt22248376', title: "Frieren: Beyond Journey's End", altTitles: ['Frieren e a Jornada para o Além'], season: 1, episode: 1 };
  it('original sem letra latina: fica o que o card já casou', () => {
    expect(sameOriginal('葬送のフリーレン', frieren)).toBe(true);
    expect(sameOriginal('Stranger Things: Tales from ’85', { ...frieren, title: 'Stranger Things', altTitles: [] })).toBe(false);
  });
  it('e não vai na frente do título do release', () => {
    const html = `<article><div class="article-header"><h1>Frieren e a Jornada para o Além 1ª Temporada (2023)</h1></div>
      <div class="article-original">Título original: 葬送のフリーレン</div>
      <div class="article-content"><h3>S01.1080p | 28.7 GB | Dual Áudio</h3><a href="magnet:?xt=urn:btih:${H('7')}"></a></div></article>`;
    const post = btPost(html, { title: 'Frieren e a Jornada para o Além 1ª Temporada (2023)' });
    expect(post.releases[0]!.title).toBe('Frieren e a Jornada para o Além 1ª Temporada (2023)');
    expect(rank(post.releases, frieren)).toHaveLength(1);
  });
});

describe('4) RedeTorrents: card de série/anime sem temporada também é aberto', () => {
  const frieren: Query = { type: 'series', id: 'tt22248376', title: "Frieren: Beyond Journey's End", altTitles: ['Frieren e a Jornada para o Além'], aliases: ['Sousou no Frieren'], season: 1, episode: 1 };
  const card = (title: string, i: number, extra: object = {}) => ({ url: `https://redestorrents.com/p${i}/`, title, ...extra });
  it('abre o card sem temporada depois dos de episódio/temporada', () => {
    const picked = rtPick([card('Frieren e a Jornada para o Além', 1, { year: 2023 }), card('Frieren e a Jornada para o Além 1ª Temporada', 2)], frieren);
    expect(picked.map(p => p.url)).toEqual(['https://redestorrents.com/p2/', 'https://redestorrents.com/p1/']);
    expect(rtPick([card('Frieren e a Jornada para o Além 2ª Temporada', 3)], frieren)).toEqual([]); // temporada errada continua fora
  });
  it('rank: post sem temporada no título, episódio no rótulo do magnet (S01E01)', () => {
    const t = 'Frieren e a Jornada para o Além (2023) 5.1';
    const r = rank([
      rel(t, H('8'), '01º EPISÓDIO DUAL ÁUDIO MP4 1080P · S01E01-WEB-DL-1080P'),
      rel(t, H('9'), '02º EPISÓDIO DUAL ÁUDIO MP4 1080P · S01E02-WEB-DL-1080P'),
      rel(t, H('a'), 'DUAL ÁUDIO MP4 1080P'),
    ].map(({ via: _, ...r }) => r), frieren);
    expect(r.map(c => [c.hash, c.pack])).toEqual([[H('8'), false]]);
  });
});
