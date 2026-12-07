import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveQuery, setMetaLog, tmdbAuth } from '../src/meta.js';
import { matchesWork } from '../src/match.js';
import { comando, pickPosts } from '../src/sources/comando.js';
import { redetorrents } from '../src/sources/redetorrents.js';
import { rank } from '../src/rank.js';
import type { Query } from '../src/types.js';

/** Frente G: título em português (pt-BR) do TMDB para os sites brasileiros que publicam com o nome traduzido. */
const KEY_V3 = 'a'.repeat(32);
const KEY_V4 = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ4In0.assinatura';
let n = 0;
const freshMovie = () => ({ kind: 'imdb' as const, id: `tt${String(8_000_000 + ++n)}` });

/** Cinemeta devolve o título em inglês; o TMDB (find por imdb_id, pt-BR) devolve o traduzido. */
function fakeMeta(tmdb: (url: URL, init?: RequestInit) => Promise<Response> | Response) {
  const asked: { url: URL; init?: RequestInit }[] = [];
  const f = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push({ url, ...(init ? { init } : {}) });
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'The Dark Knight', year: '2008' } });
    if (url.hostname === 'api.themoviedb.org') return tmdb(url, init);
    return new Response('', { status: 404 });
  });
  return { f: f as unknown as typeof fetch, asked };
}
const batmanPt = () => Response.json({ movie_results: [{ title: 'Batman: O Cavaleiro das Trevas', original_title: 'The Dark Knight' }], tv_results: [] });

const batman: Query = { type: 'movie', id: 'tt0468569', title: 'The Dark Knight', year: 2008, altTitles: ['Batman: O Cavaleiro das Trevas'] };

describe('TMDB: título pt-BR nos metadados', () => {
  afterEach(() => setMetaLog(undefined));

  it('Batman (tt0468569): Query sai com o título original e o PT em altTitles', async () => {
    const { f, asked } = fakeMeta(() => batmanPt());
    const q = await resolveQuery('movie', freshMovie(), AbortSignal.timeout(2000), f, [200], { key: KEY_V3, fetch: f });
    expect(q).toMatchObject({ type: 'movie', title: 'The Dark Knight', year: 2008, altTitles: ['Batman: O Cavaleiro das Trevas'] });
    const tmdb = asked.find(a => a.url.hostname === 'api.themoviedb.org')!;
    expect(tmdb.url.pathname).toMatch(/^\/3\/find\/tt\d+$/);
    expect(tmdb.url.searchParams.get('external_source')).toBe('imdb_id');
    expect(tmdb.url.searchParams.get('language')).toBe('pt-BR');
  });

  it('chave v3 vai em api_key=; token v4 (JWT) vai em Authorization: Bearer, fora da URL', () => {
    expect(tmdbAuth(KEY_V3)).toEqual({ query: { api_key: KEY_V3 } });
    expect(tmdbAuth(KEY_V4)).toEqual({ headers: { authorization: `Bearer ${KEY_V4}` } });
  });

  it('token v4: a URL não leva a chave', async () => {
    const { f, asked } = fakeMeta(() => batmanPt());
    await resolveQuery('movie', freshMovie(), AbortSignal.timeout(2000), f, [200], { key: KEY_V4, fetch: f });
    const tmdb = asked.find(a => a.url.hostname === 'api.themoviedb.org')!;
    expect(tmdb.url.href).not.toContain(KEY_V4);
    expect(new Headers(tmdb.init?.headers).get('authorization')).toBe(`Bearer ${KEY_V4}`);
  });

  it('série: usa tv_results.name; título PT igual ao original não entra', async () => {
    const { f } = fakeMeta(() => Response.json({ movie_results: [], tv_results: [{ name: 'The Dark Knight' }] }));
    const q = await resolveQuery('series', { ...freshMovie(), season: 2, episode: 3 }, AbortSignal.timeout(2000), f, [200], { key: KEY_V3, fetch: f });
    expect(q?.altTitles).toBeUndefined();
  });

  it('TMDB 401, lento ou fora: segue só com o título original e loga tmdb:<RÓTULO>, sem a chave', async () => {
    const lines: string[] = [];
    setMetaLog(l => lines.push(l));
    const refused = fakeMeta(() => new Response('{"status_message":"Invalid API key"}', { status: 401 }));
    const a = await resolveQuery('movie', freshMovie(), AbortSignal.timeout(2000), refused.f, [200], { key: KEY_V3, fetch: refused.f });
    expect(a).toMatchObject({ title: 'The Dark Knight' });
    expect(a?.altTitles).toBeUndefined();

    const slow = fakeMeta((_u, init) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    }));
    const t0 = Date.now();
    const b = await resolveQuery('movie', freshMovie(), AbortSignal.timeout(2000), slow.f, [200], { key: KEY_V3, fetch: slow.f, timeoutMs: 50 });
    expect(Date.now() - t0).toBeLessThan(500);
    expect(b).toMatchObject({ title: 'The Dark Knight' });

    expect(lines.some(l => /^tmdb:HTTP_401 tt\d+ \d+ms$/.test(l))).toBe(true);
    expect(lines.some(l => /^tmdb:TIMEOUT tt\d+ \d+ms$/.test(l))).toBe(true);
    expect(lines.join('\n')).not.toContain(KEY_V3);
  });

  it('título PT fica em cache (24 h): segunda consulta não chama o TMDB', async () => {
    const id = freshMovie();
    const { f, asked } = fakeMeta(() => batmanPt());
    await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], { key: KEY_V3, fetch: f });
    const q = await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], { key: KEY_V3, fetch: f });
    expect(q?.altTitles).toEqual(['Batman: O Cavaleiro das Trevas']);
    expect(asked.filter(a => a.url.hostname === 'api.themoviedb.org')).toHaveLength(1);
  });

  it('sem chave: não chama o TMDB', async () => {
    const { f, asked } = fakeMeta(() => batmanPt());
    const q = await resolveQuery('movie', freshMovie(), AbortSignal.timeout(2000), f, [200]);
    expect(q?.altTitles).toBeUndefined();
    expect(asked.some(a => a.url.hostname === 'api.themoviedb.org')).toBe(false);
  });

  it('anime (kitsu): não consulta o TMDB', async () => {
    const asked: string[] = [];
    const f = (async (u: string | URL) => { asked.push(String(u)); return Response.json({ meta: { name: 'Frieren', year: '2023' } }); }) as typeof fetch;
    await resolveQuery('series', { kind: 'kitsu', id: String(99_000 + ++n), episode: 1 }, AbortSignal.timeout(2000), f, [200], { key: KEY_V3, fetch: f });
    expect(asked.some(u => u.includes('themoviedb'))).toBe(false);
  });
});

describe('casar pelo título PT', () => {
  it('Batman: o post com o nome traduzido casa', () => {
    expect(matchesWork('Batman - O Cavaleiro das Trevas (2008) Dual Áudio BluRay 1080p', batman)).toBe(true);
    expect(matchesWork('Batman: O Cavaleiro das Trevas Torrent (2008)', batman)).toBe(true);
    // sem altTitles (sem chave do TMDB) não casa: era o bug
    expect(matchesWork('Batman - O Cavaleiro das Trevas (2008) Dual Áudio', { ...batman, altTitles: undefined })).toBe(false);
  });

  it('não casa errado: o título PT tem de estar no começo e ser específico', () => {
    // continuação com o mesmo começo: o ano do Comando/RedeTorrents descarta (teste abaixo)
    expect(matchesWork('Coringa e Batman: O Cavaleiro das Trevas (fan film)', batman)).toBe(false);
    // título PT genérico de uma palavra ("Ela" = Her, 2013) não vale como título alternativo
    const her: Query = { type: 'movie', id: 'tt1798709', title: 'Her', year: 2013, altTitles: ['Ela'] };
    expect(matchesWork('Ela Dança, Eu Danço 4 (2012) Dublado', her)).toBe(false);
    expect(matchesWork('Ela (2013) Dual Áudio', her)).toBe(false);
  });

  it('Comando: escolhe o post do Batman pelo título PT e descarta a continuação de outro ano', () => {
    const links = [
      { url: 'https://comando1.com/batman-1/', title: 'Batman – O Cavaleiro das Trevas (2008) BluRay 1080p Dual Áudio 5.1 – Download' },
      { url: 'https://comando1.com/batman-3/', title: 'Batman – O Cavaleiro das Trevas Ressurge (2012) BluRay 1080p Dual Áudio' },
    ];
    expect(pickPosts(links, batman).map(l => l.url)).toEqual(['https://comando1.com/batman-1/']);
  });

  it('rank: release do Comando com o título PT aparece', () => {
    const r = { title: 'Batman – O Cavaleiro das Trevas (2008) BluRay 1080p Dual Áudio', hash: 'a'.repeat(40), magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), source: 'Comando', origin: 'brasileira' as const };
    expect(rank([r], batman)).toHaveLength(1);
    expect(rank([r], { ...batman, altTitles: undefined })).toHaveLength(0);
  });
});

describe('fontes brasileiras buscam também pelo título PT, em paralelo', () => {
  const HASH = 'b'.repeat(40);
  const saved = { c: process.env.COMANDO_URL, r: process.env.REDETORRENTS_URL };
  afterEach(() => {
    if (saved.c === undefined) delete process.env.COMANDO_URL; else process.env.COMANDO_URL = saved.c;
    if (saved.r === undefined) delete process.env.REDETORRENTS_URL; else process.env.REDETORRENTS_URL = saved.r;
  });

  it('Comando: busca "The Dark Knight" e "Batman: O Cavaleiro das Trevas" e acha o post PT', async () => {
    process.env.COMANDO_URL = 'https://comando.example';
    const asked: string[] = [];
    const fake = (async (input: string | URL) => {
      const u = new URL(String(input)); asked.push(u.href);
      const s = u.searchParams.get('s');
      if (s === 'The Dark Knight') return new Response('<main></main>');
      if (s === 'Batman: O Cavaleiro das Trevas') return new Response(`<article><h2 class="entry-title"><a href="https://comando.example/batman/">Batman – O Cavaleiro das Trevas (2008) BluRay 1080p Dual Áudio 5.1 – Download</a></h2></article>`);
      if (u.pathname === '/batman/') return new Response(`<a href="magnet:?xt=urn:btih:${HASH}&amp;dn=Batman.O.Cavaleiro.das.Trevas.2008.1080p">1080p</a>`);
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const out = await comando.searchWith!(batman, AbortSignal.timeout(2000), fake);
    expect(asked.filter(u => u.includes('?s=')).length).toBe(2);
    expect(rank(out, batman).map(c => c.hash)).toEqual([HASH]);
  });

  it('RedeTorrents: busca também pelo título PT (e a frase entre aspas)', async () => {
    process.env.REDETORRENTS_URL = 'https://rede.example';
    const asked: string[] = [];
    const card = `<a class="cover-link" href="https://rede.example/batman/"><article class="custom-card" data-title="Batman - O Cavaleiro das Trevas" data-tipo="Filmes"><span class="badge-audio">Dual Áudio</span></article></a>`;
    const post = `<h1 class="movie-title">Batman - O Cavaleiro das Trevas Torrent (2008) Dual Áudio</h1><div class="download-row"><div class="download-name">DUAL ÁUDIO 1080P</div><a href="magnet:?xt=urn:btih:${HASH}&amp;dn=Batman.2008.1080p">x</a></div>`;
    const fake = (async (input: string | URL) => {
      const u = new URL(String(input)); asked.push(u.href);
      const busca = u.searchParams.get('busca');
      if (busca !== null) return new Response(busca.includes('Batman') ? card : '<main></main>');
      return new Response(post);
    }) as typeof fetch;
    const out = rank(await redetorrents.searchWith(batman, AbortSignal.timeout(2000), fake), batman);
    expect(asked.filter(u => u.includes('busca=')).length).toBe(4);
    expect(out.map(c => c.hash)).toEqual([HASH]);
  });
});

describe('filme em partes (07/12, Duna): o TMDB escreve por extenso, os sites com número', () => {
  it('"Duna: Parte Dois" busca e casa também como "Duna: Parte 2"', async () => {
    const f = (async (input: string | URL) => new URL(String(input)).hostname === 'api.themoviedb.org'
      ? Response.json({ movie_results: [{ title: 'Duna: Parte Dois', original_title: 'Dune: Part Two' }], tv_results: [] })
      : Response.json({ meta: { name: 'Dune: Part Two', year: '2024' } })) as typeof fetch;
    const q = await resolveQuery('movie', freshMovie(), AbortSignal.timeout(2000), f, [200], { key: KEY_V3, fetch: f });
    expect(q!.altTitles).toEqual(['Duna: Parte Dois', 'Duna: Parte 2']);
    expect(matchesWork('Duna: Parte 2 (2024) WEB-DL 720p/1080p/4K Dual Áudio', q!)).toBe(true);
    expect(matchesWork('Duna: Parte 1 (2021) Dual Áudio', q!)).toBe(false);
  });
});
