import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMetaNetwork, META_HOSTS, resolveQuery, warmTmdb } from '../src/meta.js';

/**
 * Frente V (14/11): o TMDB passava de 1,5 s na 1ª consulta (Wandinha 2x1 sem PT). Medido na rede do usuário:
 * o servidor responde em ~0,5 s de conexão nova (200 pedidos); os casos lentos eram o DNS do sistema para
 * api.themoviedb.org (2,7 s e 3,1 s na bateria 0818, 2,8 s numa série). 👤 14/11: TMDB entra na recuperação de
 * DNS dos metadados (limite de 1 s + DoH, IP lembrado 24 h) e é aquecido na partida. TorBox nunca.
 */
type Answer = { addresses: string[]; ttl: number; provider: string };
type Init = RequestInit & { dispatcher?: unknown };
const KEY = 'b'.repeat(32);

describe('TMDB na recuperação de DNS dos metadados', () => {
  it('a lista de hosts dos metadados tem o TMDB e nunca o TorBox', () => {
    expect(META_HOSTS).toContain('api.themoviedb.org');
    expect(META_HOSTS.some(h => /torbox/i.test(h))).toBe(false);
  });

  it('DNS do sistema lento para o TMDB: vai ao DoH em 1 s, e o DoH só recebe o nome do host (nunca a chave)', async () => {
    const recovered: string[] = [];
    const systemLookup = vi.fn(() => new Promise<void>(() => {})); // getaddrinfo travado (2,7–3,1 s medidos)
    const resolve = vi.fn(async (_host: string): Promise<Answer> => ({ addresses: ['54.240.184.22'], ttl: 60, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => new Response(init?.dispatcher ? 'pelo-ip' : 'normal'));
    const net = createMetaNetwork({ resolve, systemLookup, slowDnsMs: 20, fetch: f as typeof fetch, onSlowDns: h => recovered.push(h) });
    try {
      const t0 = Date.now();
      const res = await net.fetch(`https://api.themoviedb.org/3/find/tt13443470?external_source=imdb_id&language=pt-BR&api_key=${KEY}`);
      expect(await res.text()).toBe('pelo-ip');
      expect(Date.now() - t0).toBeLessThan(500);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith('api.themoviedb.org');
      expect(JSON.stringify(resolve.mock.calls)).not.toContain(KEY);
      expect(recovered).toEqual(['api.themoviedb.org']);
      // Lembrado: a próxima consulta não sonda o DNS do sistema de novo.
      await net.fetch('https://api.themoviedb.org/3/find/tt0903747');
      expect(systemLookup).toHaveBeenCalledTimes(1);
    } finally { await net.close(); }
  });

  it('TorBox continua fora, mesmo pela rede dos metadados', async () => {
    const resolve = vi.fn(async (): Promise<Answer> => ({ addresses: ['54.240.184.22'], ttl: 60, provider: 'falso' }));
    const systemLookup = vi.fn(() => new Promise<void>(() => {}));
    const f = vi.fn(async (_i: unknown, init?: Init) => new Response(init?.dispatcher ? 'pelo-ip' : 'normal'));
    const net = createMetaNetwork({ resolve, systemLookup, slowDnsMs: 20, fetch: f as typeof fetch });
    try {
      expect(await (await net.fetch('https://api.torbox.app/v1/api/user/me')).text()).toBe('normal');
      expect(resolve).not.toHaveBeenCalled();
      expect(systemLookup).not.toHaveBeenCalled();
    } finally { await net.close(); }
  });

  it('o pedido do TMDB, sem fetch de teste, sai pela rede dos metadados (não pelo fetch global)', () => {
    const src = readFileSync(new URL('../src/meta.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/\(o\.fetch \?\? metaFetch\)\(url/);
  });
});

describe('TMDB aquecido na partida', () => {
  it('um pedido leve, sem chave nenhuma (nem api_key, nem Authorization); loga só o rótulo da falha; nunca lança', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const ok = (async (input: string | URL, init?: RequestInit) => { seen.push({ url: String(input), init }); return new Response(null, { status: 401 }); }) as typeof fetch;
    const lines: string[] = [];
    await expect(warmTmdb(l => lines.push(l), ok)).resolves.toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!.url).hostname).toBe('api.themoviedb.org');
    expect(seen[0]!.url).not.toMatch(/api_key/);
    expect(JSON.stringify(seen[0]!.init?.headers ?? {})).not.toMatch(/authorization/i);
    expect(['HEAD', 'GET']).toContain((seen[0]!.init?.method ?? 'GET').toUpperCase());

    const dns = (async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }) as typeof fetch;
    await expect(warmTmdb(l => lines.push(l), dns)).resolves.toBeUndefined();
    expect(lines.join('\n')).toMatch(/tmdb:aquecimento:DNS_ERROR/);
    expect(lines.join('\n')).not.toContain('themoviedb.org/3');
  });

  it('a partida aquece o TMDB só quando há chave', () => {
    const cli = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
    expect(cli).toMatch(/if \(tmdbKey\) void warmTmdb\(log\)/);
  });

  it('não muda a consulta: com fetch de teste, resolveQuery continua igual', async () => {
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Wednesday', year: '2022' } });
      if (url.hostname === 'api.themoviedb.org') return Response.json({ movie_results: [], tv_results: [{ id: 119051, name: 'Wandinha', first_air_date: '2022-11-23' }] });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const q = await resolveQuery('series', { kind: 'imdb', id: 'tt9900001', season: 2, episode: 1 }, AbortSignal.timeout(2000), f, [1000], { key: KEY, fetch: f });
    expect(q.altTitles).toEqual(['Wandinha']);
    expect(q.ptMissing).toBeUndefined();
  });
});
