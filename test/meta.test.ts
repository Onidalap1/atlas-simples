import { describe, expect, it, vi } from 'vitest';
import { META_HOSTS, resolveQuery } from '../src/meta.js';
import { describeFailure } from '../src/failure.js';
import { createSourceNetwork } from '../src/sources/network.js';

/** Metadados (Cinemeta/Kitsu): 1 nova tentativa com prazo curto, falha com rótulo e nunca cacheada. */
const ok = (name = 'Breaking Bad', year = '2008') => Response.json({ meta: { name, year } });
// fetch que só termina quando o prazo da tentativa estoura (como o Cinemeta lento do log)
const hang = (_i: unknown, init?: RequestInit) => new Promise<Response>((_r, reject) => {
  init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
});
let n = 0;
const fresh = () => ({ kind: 'imdb' as const, id: `tt${String(9_000_000 + ++n)}`, season: 2, episode: 3 });

describe('metadados', () => {
  it('estourou o prazo na 1ª tentativa: tenta de novo com prazo curto e responde', async () => {
    const timeouts: number[] = [];
    let calls = 0;
    const f = vi.fn(async (i: unknown, init?: RequestInit) => {
      const t0 = Date.now();
      if (++calls === 1) { try { return await hang(i, init); } finally { timeouts.push(Date.now() - t0); } }
      return ok();
    });
    const q = await resolveQuery('series', fresh(), AbortSignal.timeout(2000), f as typeof fetch, [60, 30]);
    expect(q).toMatchObject({ type: 'series', title: 'Breaking Bad', year: 2008, season: 2, episode: 3 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(timeouts[0]).toBeLessThan(500);
  });

  it('as duas tentativas falham: erro com rótulo TIMEOUT e NADA vai para o cache', async () => {
    const id = fresh();
    const error = await resolveQuery('series', id, AbortSignal.timeout(2000), hang as typeof fetch, [30, 20]).catch(e => e);
    expect(describeFailure(error)).toBe('TIMEOUT');
    const f = vi.fn(async () => ok());
    expect(await resolveQuery('series', id, AbortSignal.timeout(2000), f as typeof fetch, [30, 20])).toMatchObject({ title: 'Breaking Bad' });
    expect(f).toHaveBeenCalledTimes(1); // a falha não ficou guardada como "vazio"
  });

  it('5xx tenta de novo; 404 não (rótulo HTTP_404); sem título vira SEM_TITULO', async () => {
    let calls = 0;
    const flaky = vi.fn(async () => (++calls === 1 ? new Response('', { status: 503 }) : ok()));
    expect(await resolveQuery('series', fresh(), AbortSignal.timeout(2000), flaky as typeof fetch, [50, 50])).toMatchObject({ title: 'Breaking Bad' });
    expect(flaky).toHaveBeenCalledTimes(2);

    const missing = vi.fn(async () => new Response('', { status: 404 }));
    expect(describeFailure(await resolveQuery('series', fresh(), AbortSignal.timeout(2000), missing as typeof fetch, [50, 50]).catch(e => e))).toBe('HTTP_404');
    expect(missing).toHaveBeenCalledTimes(1);

    const empty = vi.fn(async () => Response.json({ meta: {} }));
    expect(describeFailure(await resolveQuery('series', fresh(), AbortSignal.timeout(2000), empty as typeof fetch, [50, 50]).catch(e => e))).toBe('SEM_TITULO');
  });

  it('DNS da operadora falhou nos metadados: o rótulo é DNS_ERROR', async () => {
    const dns = async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'v3-cinemeta.strem.io' }) }); };
    expect(describeFailure(await resolveQuery('series', fresh(), AbortSignal.timeout(2000), dns as typeof fetch, [50, 50]).catch(e => e))).toBe('DNS_ERROR');
  });
});

describe('DNS sobre HTTPS dos metadados: só os hosts da lista, TorBox nunca', () => {
  const dnsError = (hostname: string) => new TypeError('fetch failed', { cause: Object.assign(new Error('DNS'), { code: 'ENOTFOUND', hostname }) });
  const run = async (hosts: readonly string[], url: string) => {
    const resolve = vi.fn(async () => ({ addresses: ['104.16.1.1'], ttl: 60, provider: 'falso' }));
    const net = createSourceNetwork({
      hosts, resolve,
      fetch: (async (input: string | URL | Request, init?: RequestInit & { dispatcher?: unknown }) => {
        if (!init?.dispatcher) throw dnsError(new URL(String(input)).hostname);
        return new Response('recuperado');
      }) as typeof fetch,
    });
    try { return { result: await net.fetch(url).then(r => r.text(), e => e), resolve }; } finally { await net.close(); }
  };

  it('a lista é exatamente Cinemeta, Kitsu e TMDB (👤 14/11, frente V)', () => {
    expect([...META_HOSTS].sort()).toEqual(['anime-kitsu.strem.fun', 'api.themoviedb.org', 'v3-cinemeta.strem.io']);
  });

  it('host da lista recupera; host fora da lista não', async () => {
    expect((await run(META_HOSTS, 'https://v3-cinemeta.strem.io/meta/series/tt1.json')).result).toBe('recuperado');
    const other = await run(META_HOSTS, 'https://outro.example/x');
    expect(other.result).toBeInstanceOf(TypeError);
    expect(other.resolve).not.toHaveBeenCalled();
  });

  it('api.torbox.app nunca é recuperado, nem se alguém o puser na lista', async () => {
    const r = await run([...META_HOSTS, 'api.torbox.app'], 'https://api.torbox.app/v1/api/torrents/mylist');
    expect(r.result).toBeInstanceOf(TypeError);
    expect(r.resolve).not.toHaveBeenCalled();
  });
});

describe('metadados: apelidos do anime (Kitsu)', () => {
  it('guarda até 3 apelidos latinos e específicos; IMDb não ganha apelidos', async () => {
    const meta = { name: 'Ore dake Level Up na Ken: Season 2 - Arise from the Shadow', year: '2025', aliases: [
      'Solo Leveling Season 2 -Arise from the Shadow-', 'Ore dake Level Up na Ken: Season 2 - Arise from the Shadow',
      'Na Honjaman Level Up 2', '나 혼자만 레벨업 2', '俺だけレベルアップな件 第2期', 'Solo', 42, 'Solo Leveling 2', 'Mais Um Nome Longo'] };
    const f = vi.fn(async () => Response.json({ meta }));
    const q = await resolveQuery('anime', { kind: 'kitsu', id: '48671', episode: 1 }, AbortSignal.timeout(2000), f as typeof fetch);
    expect(q).toMatchObject({ type: 'anime', episode: 1, aliases: ['Solo Leveling Season 2 -Arise from the Shadow-', 'Na Honjaman Level Up 2', 'Solo Leveling 2'] });
    const s = await resolveQuery('series', { kind: 'imdb', id: 'tt21209876', season: 2, episode: 1 }, AbortSignal.timeout(2000), f as typeof fetch);
    expect(s.aliases).toBeUndefined();
  });
});
