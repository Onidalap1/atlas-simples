import { afterEach, describe, expect, it, vi } from 'vitest';
import { ptReady, resolveQuery, setMetaLog, type TmdbOptions } from '../src/meta.js';
import { createSearch } from '../src/search.js';
import { handleStream } from '../src/handler.js';
import type { ParsedId } from '../src/ids.js';
import type { Query, Release, Source } from '../src/types.js';

/**
 * Frente Q, caso 1 (visto pelo usuário no celular): o TMDB passou do limite (metadados = 1502 ms), o título pt-BR
 * não veio, as fontes brasileiras buscaram só "The Dark Knight", voltaram 0 e o vazio ficou no cache.
 */
const KEY = 'a'.repeat(32);
let n = 0;
const freshId = () => `tt${String(9_100_000 + ++n)}`;
const H = (k: number) => k.toString(16).padStart(40, '0');

/** Cinemeta na hora; TMDB responde o título PT depois de `tmdbMs`. */
function fakeMeta(tmdbMs: number) {
  const calls = { tmdb: 0 };
  const f = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'The Dark Knight', year: '2008' } });
    if (url.hostname === 'api.themoviedb.org') {
      calls.tmdb++;
      await new Promise(r => setTimeout(r, tmdbMs));
      return Response.json({ movie_results: [{ title: 'Batman: O Cavaleiro das Trevas' }], tv_results: [] });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

describe('TMDB lento: o título PT não some', () => {
  afterEach(() => setMetaLog(undefined));

  it('a 1ª consulta segue sem esperar, marca ptMissing e loga tmdb:LENTO; o TMDB termina em segundo plano e a próxima já tem o título', async () => {
    const lines: string[] = [];
    setMetaLog(l => lines.push(l));
    const { f, calls } = fakeMeta(300);
    const tmdb: TmdbOptions = { key: KEY, fetch: f, waitMs: 50 };
    const id: ParsedId = { kind: 'imdb', id: freshId() };
    const t0 = Date.now();
    const first = await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], tmdb);
    expect(Date.now() - t0).toBeLessThan(250);
    expect(first.altTitles).toBeUndefined();
    expect(first.ptMissing).toBe(true);
    expect(lines.some(l => /^tmdb:LENTO tt\d+ \d+ms/.test(l))).toBe(true);

    await ptReady(first);
    const second = await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], tmdb);
    expect(second.altTitles).toEqual(['Batman: O Cavaleiro das Trevas']);
    expect(second.ptMissing).toBeUndefined();
    expect(calls.tmdb).toBe(1);
    expect(lines.join('\n')).not.toContain(KEY);
  });

  it('o abort do pedido (prazo dos metadados) não derruba o TMDB que já estava a caminho', async () => {
    const { f } = fakeMeta(150);
    const tmdb: TmdbOptions = { key: KEY, fetch: f, waitMs: 20 };
    const id: ParsedId = { kind: 'imdb', id: freshId() };
    const ctl = new AbortController();
    const first = await resolveQuery('movie', id, ctl.signal, f, [200], tmdb);
    ctl.abort();
    await ptReady(first);
    expect((await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], tmdb)).altTitles).toEqual(['Batman: O Cavaleiro das Trevas']);
  });
});

describe('busca: o vazio sem o título PT não vale para a consulta com ele', () => {
  it('cache separado por título PT', async () => {
    const seen: (string[] | undefined)[] = [];
    const src: Source = { id: 'br', origin: 'brasileira', search: async q => { seen.push(q.altTitles); return []; } };
    const search = createSearch({ sources: [src] });
    const base: Query = { type: 'movie', id: 'tt0468569', title: 'The Dark Knight', year: 2008 };
    await search({ ...base, ptMissing: true });
    const r = await search({ ...base, altTitles: ['Batman: O Cavaleiro das Trevas'] });
    expect(r.fromCache).toBe(false);
    expect(seen).toEqual([undefined, ['Batman: O Cavaleiro das Trevas']]);
  });
});

describe('handler: título PT atrasado completa a busca em segundo plano', () => {
  afterEach(() => setMetaLog(undefined));

  it('Batman: 1ª abertura sem PT; quando o TMDB chega, a busca com o título PT roda sozinha e a 2ª abertura já vem do cache', async () => {
    const { f } = fakeMeta(200);
    const tmdb: TmdbOptions = { key: KEY, fetch: f, waitMs: 30 };
    const imdb = freshId();
    const release: Release = { title: 'Batman: O Cavaleiro das Trevas (2008) BluRay 1080p Dual Áudio', hash: H(7), magnet: 'magnet:?xt=urn:btih:' + H(7), source: 'Comando' };
    const asked: (string[] | undefined)[] = [];
    // a fonte brasileira só acha pelo nome PT (como o Comando e o RedeTorrents no caso real)
    const src: Source = { id: 'comando', origin: 'brasileira', search: async q => { asked.push(q.altTitles); return q.altTitles?.length ? [release] : []; } };
    const lines: string[] = [];
    const deps = { search: createSearch({ sources: [src], deadlineMs: 500 }), resolve: (t: string, id: ParsedId, s: AbortSignal) => resolveQuery(t, id, s, f, [200], tmdb), onLog: (l: string) => lines.push(l) };

    expect((await handleStream('movie', imdb, deps)).streams).toHaveLength(0);
    await vi.waitFor(() => expect(asked).toEqual([undefined, ['Batman: O Cavaleiro das Trevas']]), { timeout: 2000 });
    await vi.waitFor(() => expect(lines.some(l => l.includes('título PT chegou depois'))).toBe(true), { timeout: 2000 });

    const second = await handleStream('movie', imdb, deps);
    expect(second.streams).toHaveLength(1);
    expect(asked).toHaveLength(2);
    expect(lines.at(-1)).toContain('(cache)');
  });
});
