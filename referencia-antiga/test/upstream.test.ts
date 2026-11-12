import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { normalizeAddonUrl, addonResourceUrl } from '../src/addon-url.js';
import { encodeConfig, normalizeConfig } from '../src/config.js';
import { handleStream } from '../src/handler.js';
import { createApp } from '../src/server.js';
import { createUpstreamProvider, fromUpstream } from '../src/providers/upstream.js';
import type { StreamQuery } from '../src/types.js';

const q: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt1254207', rawId: 'tt1254207' };
const noMeta = async (query: StreamQuery) => query;
const response = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

describe('fontes Stremio', () => {
  it('preserva caminho configurado e query ao construir a URL de episódios', () => {
    const u = normalizeAddonUrl('https://example.org/token/manifest.json?key=abc');
    expect(addonResourceUrl(u!, 'series', 'tt1234567:1:2')).toBe('https://example.org/token/stream/series/tt1234567%3A1%3A2.json?key=abc');
    expect(normalizeAddonUrl('http://localhost:7001/')).toBe('http://localhost:7001/manifest.json');
    expect(normalizeAddonUrl('file:///etc/passwd')).toBeNull();
  });
  it('respeita recursos por tipo/prefixo, ignora autoencadeamento e reutiliza manifest', async () => {
    const fetcher = vi.fn(async () => response({
      id: 'test', name: 'Fonte', types: ['movie'],
      resources: [{ name: 'stream', types: ['movie'], idPrefixes: ['tt125'] }], streams: [],
    })) as unknown as typeof fetch;
    const provider = createUpstreamProvider('https://example.org/manifest.json', 0, fetcher);
    await provider.search({ ...q, rawId: 'tt9999999' }, AbortSignal.timeout(1000));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await provider.search(q, AbortSignal.timeout(1000));
    expect(fetcher).toHaveBeenCalledTimes(2); // uma consulta de manifest + uma de streams
    const self = createUpstreamProvider('https://self.test', 0, (async () => response({ id: 'local.atlas-stream', resources: ['stream'] })) as typeof fetch);
    expect(await self.search(q, AbortSignal.timeout(1000))).toEqual([]);
  });
  it('ignora objetos sem destino e lê tags usadas pelos filtros', () => {
    expect(fromUpstream({ title: 'sem vídeo' }, 'x')).toBeNull();
    expect(fromUpstream({ url: 'https://video.test/movie.mp4', name: '4K WEB-DL HEVC 🇧🇷', title: '💾 1,5 GB 👤 23' }, 'Fonte')).toMatchObject({
      resolution: '4k', quality: 'WEB-DL', codec: 'x265', languages: ['Portuguese (Brazil)'], sizeBytes: 1.5 * 1024 ** 3, seeders: 23,
    });
  });
  it('termina mesmo com provedor que ignora cancelamento ou lança síncrono', async () => {
    const result = await handleStream('', 'movie', q.rawId, {
      resolve: noMeta, providerTimeoutMs: 25,
      providers: [
        { id: 'hung', search: () => new Promise(() => {}) },
        { id: 'throws', search: () => { throw new Error('bad'); } },
        { id: 'ok', search: async () => [{ provider: 'ok', name: 'ok', url: 'https://video.test/a.mp4' }] },
      ],
    });
    expect(result.streams).toHaveLength(1);
  });
});

describe('HTTP → fonte real local → streams', () => {
  const headers = { request: { Referer: 'https://example.org', 'User-Agent': 'Demo' } };
  const rawStreams = [
    { name: 'Demo 1080p', title: 'Filme WEB-DL HEVC 🇧🇷', url: 'https://video.test/a.mp4', behaviorHints: { proxyHeaders: headers, notWebReady: true, filename: 'a.mp4', videoSize: 12345, bingeGroup: 'original' }, subtitles: [{ id: 'pt', lang: 'por', url: 'https://video.test/pt.srt' }] },
    { name: 'Demo 720p', infoHash: 'a'.repeat(40), fileIdx: 2, sources: ['tracker:udp://tracker.test:80'] },
  ];
  let source: Server, app: Server, base = '', sourceUrl = '';
  const paths: string[] = [];
  beforeAll(async () => {
    source = createServer((req, res) => {
      paths.push(req.url!);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url!.includes('manifest.json')
        ? { id: 'source', name: 'Demo', types: ['movie', 'series'], resources: ['stream'], idPrefixes: ['tt'] }
        : { streams: rawStreams }));
    });
    await new Promise<void>(r => source.listen(0, '127.0.0.1', r));
    sourceUrl = `http://127.0.0.1:${(source.address() as AddressInfo).port}/config/manifest.json?token=test`;
    app = createApp({ providers: [], resolve: noMeta });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await Promise.all([app, source].map(server => new Promise<void>(r => server.close(() => r()))));
  });
  const config = (extra: object = {}) => encodeConfig(normalizeConfig({ adns: [sourceUrl], ...extra }));
  it('anuncia configuração necessária somente quando faltam fontes', async () => {
    const empty = await (await fetch(`${base}/manifest.json`)).json();
    expect(empty.behaviorHints.configurationRequired).toBe(true);
    const ready = await (await fetch(`${base}/${config()}/manifest.json`)).json();
    expect(ready.behaviorHints.configurationRequired).toBe(false);
    expect(await (await fetch(`${base}/${config()}/health`)).json()).toMatchObject({ status: 'ok', configuredSources: 1 });
  });
  it('mantém cabeçalhos, legendas, hash, índice e trackers de ponta a ponta', async () => {
    const res = await fetch(`${base}/${config()}/stream/series/tt1234567%3A1%3A2.json`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.streams).toHaveLength(2);
    expect(body.streams[0].behaviorHints).toMatchObject({ proxyHeaders: headers, filename: 'a.mp4', notWebReady: true, bingeGroup: 'original' });
    expect(body.streams[0].subtitles).toEqual(rawStreams[0]!.subtitles);
    expect(body.streams[1]).toMatchObject({ infoHash: 'a'.repeat(40), fileIdx: 2, sources: rawStreams[1]!.sources });
    expect(paths).toContain('/config/stream/series/tt1234567%3A1%3A2.json?token=test');
  });
  it('aplica filtro HTTP e isola fonte indisponível', async () => {
    const body = await (await fetch(`${base}/${config({ st: 'http', adns: [sourceUrl, 'http://127.0.0.1:1/manifest.json'] })}/stream/movie/tt1254207.json`)).json();
    expect(body.streams).toHaveLength(1);
    expect(body.streams[0].url).toBe('https://video.test/a.mp4');
  });
  it('aceita preflight CORS, rejeita POST e IDs malformados sem erro 500', async () => {
    expect((await fetch(`${base}/manifest.json`, { method: 'OPTIONS' })).status).toBe(204);
    expect((await fetch(`${base}/manifest.json`, { method: 'POST' })).status).toBe(405);
    const res = await fetch(`${base}/stream/movie/%ZZ.json`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ streams: [] });
  });
});
