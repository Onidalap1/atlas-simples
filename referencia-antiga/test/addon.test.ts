import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { decodeConfig, encodeConfig, normalizeConfig } from '../src/config.js';
import { applyFilters, applyLimits, sortStreams } from '../src/filter.js';
import { handleStream } from '../src/handler.js';
import { parseStremioId } from '../src/ids.js';
import { createApp } from '../src/server.js';
import type { Provider, Stream } from '../src/types.js';

const GB = 1024 ** 3;
const mk = (o: Partial<Stream>): Stream => ({ provider: 'fake', name: 'x', ...o });

describe('ids', () => {
  it('parseia filme, série e anime', () => {
    expect(parseStremioId('movie', 'tt0133093.json')).toMatchObject({ idKind: 'imdb', id: 'tt0133093' });
    expect(parseStremioId('series', 'tt0944947:1:2.json')).toMatchObject({ season: 1, episode: 2 });
    expect(parseStremioId('anime', 'kitsu:1:5.json')).toMatchObject({ idKind: 'kitsu', id: '1', episode: 5 });
  });
  it('rejeita inválidos', () => {
    expect(parseStremioId('series', 'tt0944947.json')).toBeNull();
    expect(parseStremioId('tv', 'tt0133093')).toBeNull();
    expect(parseStremioId('movie', 'abc')).toBeNull();
  });
});

describe('config', () => {
  it('faz ida e volta e cai no padrão com lixo', () => {
    const cfg = normalizeConfig({ r: ['480p'], l: ['Portuguese'], ms: 5, st: 'http' });
    const back = decodeConfig(encodeConfig(cfg));
    expect(back).toEqual(cfg);
    expect(encodeConfig(normalizeConfig())).toBe('');
    expect(decodeConfig('%%%nao-e-base64')).toEqual(normalizeConfig());
  });
});

describe('filtros', () => {
  const cfg = normalizeConfig({ r: ['480p'], q: ['CAM'], s: 2, u: true, ms: 3 });
  it('exclui por resolução, qualidade, tamanho e seeders', () => {
    const out = applyFilters(
      [
        mk({ resolution: '480p', sizeBytes: GB }),
        mk({ resolution: '1080p', quality: 'CAM', sizeBytes: GB }),
        mk({ resolution: '1080p', sizeBytes: 3 * GB }),
        mk({ resolution: '1080p' }),
        mk({ resolution: '1080p', sizeBytes: GB, seeders: 1 }),
        mk({ resolution: '1080p', sizeBytes: GB, seeders: 9, name: 'ok' }),
      ],
      cfg,
    );
    expect(out.map((s) => s.name)).toEqual(['ok']);
  });
  it('streamType http exige url', () => {
    const c = normalizeConfig({ st: 'http' });
    expect(applyFilters([mk({}), mk({ url: 'https://a/b' })], c)).toHaveLength(1);
  });
  it('ordena por prioridade de idioma e depois resolução', () => {
    const c = normalizeConfig({ l: ['Portuguese'] });
    const out = sortStreams(
      [mk({ name: 'en4k', resolution: '4k', languages: ['English'] }), mk({ name: 'pt720', resolution: '720p', languages: ['Portuguese'] })],
      c,
    );
    expect(out.map((s) => s.name)).toEqual(['pt720', 'en4k']);
  });
  it('limita por qualidade e HTTP', () => {
    const c = normalizeConfig({ m: 1, lh: 1 });
    const s = [mk({ resolution: '1080p', url: 'u1' }), mk({ resolution: '1080p', url: 'u2' }), mk({ resolution: '720p', url: 'u3' })];
    expect(applyLimits(s, c).map((x) => x.url)).toEqual(['u1']);
  });
});

describe('handler', () => {
  const ok: Provider = { id: 'ok', search: async () => [mk({ provider: 'ok', name: 'A', url: 'https://x/a', resolution: '1080p' })] };
  const bad: Provider = { id: 'bad', search: async () => { throw new Error('boom'); } };
  const resolve = async <T,>(q: T) => q as never;
  it('ignora provedor com erro e formata para o Stremio', async () => {
    const r = await handleStream('', 'movie', 'tt0133093.json', { providers: [ok, bad], resolve });
    expect(r.streams).toHaveLength(1);
    expect(r.streams[0]).toMatchObject({ url: 'https://x/a' });
  });
  it('respeita excludedProviders e id inválido', async () => {
    const seg = encodeConfig(normalizeConfig({ p: ['ok'] }));
    expect((await handleStream(seg, 'movie', 'tt0133093.json', { providers: [ok], resolve })).streams).toEqual([]);
    expect((await handleStream('', 'movie', 'lixo', { providers: [ok], resolve })).streams).toEqual([]);
  });
});

describe('servidor HTTP', () => {
  const app = createApp({ providers: [], resolve: async (q) => q });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  afterAll(() => { app.close(); });
  it('manifest com e sem config, com CORS', async () => {
    for (const p of ['/manifest.json', `/${encodeConfig(normalizeConfig({ r: ['480p'] }))}/manifest.json`]) {
      const res = await fetch(base + p);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      const m = (await res.json()) as { resources: string[]; idPrefixes: string[] };
      expect(m.resources).toEqual(['stream']);
      expect(m.idPrefixes).toEqual(['tt', 'kitsu']);
    }
  });
  it('stream devolve lista (vazia sem provedores), configure serve HTML, 404 no resto', async () => {
    expect(await (await fetch(`${base}/stream/movie/tt0133093.json`)).json()).toEqual({ streams: [] });
    expect((await fetch(`${base}/configure`)).headers.get('content-type')).toContain('text/html');
    expect((await fetch(`${base}/nada`)).status).toBe(404);
  });
});
