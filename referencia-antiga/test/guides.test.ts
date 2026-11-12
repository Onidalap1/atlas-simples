import { describe, expect, it, vi } from 'vitest';
import { decodeConfig, encodeConfig, normalizeConfig } from '../src/config.js';
import { applyFilters, applyLimits, sortStreams } from '../src/filter.js';
import { toStremioStream } from '../src/format.js';
import { createUpstreamProvider, fromUpstream } from '../src/providers/upstream.js';
import type { Stream, StreamQuery } from '../src/types.js';

const stream = (data: Partial<Stream>): Stream => ({ name: 'sample', provider: 'test', ...data });
const torrent = (name: string, data: Partial<Stream> = {}): Stream => stream({ name, extra: { infoHash: 'a'.repeat(40), fileIdx: 0 }, ...data });
const q: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt1254207', rawId: 'tt1254207' };

describe('controles inspirados no Pipe e MediaFusion', () => {
  it('serializa ts/lp, modo P2P e flag numérica de tamanho sem mudar configurações antigas', () => {
    const cfg = normalizeConfig({ ts: 'seeders', lp: 2, lh: 3, st: 'p2p', u: 1 });
    expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
    expect(cfg).toMatchObject({ torrentSort: 'seeders', limitP2P: 2, excludeUnknownSize: true, streamType: 'p2p' });
    expect(normalizeConfig({ ts: 'anything', lp: 1.5 })).toMatchObject({ torrentSort: 'quality' });
    expect(normalizeConfig({ lp: -2 }).limitP2P).toBeUndefined();
    expect(encodeConfig(normalizeConfig())).toBe('');
  });
  it('ordena por seeders ou tamanho mantendo prioridade de idioma', () => {
    const items = [
      torrent('4k', { resolution: '4k', seeders: 2, sizeBytes: 20 }),
      torrent('popular', { resolution: '1080p', seeders: 100, sizeBytes: 10 }),
      torrent('br', { resolution: '720p', seeders: 1, sizeBytes: 5, languages: ['Portuguese (Brazil)'] }),
    ];
    expect(sortStreams(items, normalizeConfig({ ts: 'seeders' })).map(s => s.name)).toEqual(['popular', '4k', 'br']);
    expect(sortStreams(items, normalizeConfig({ ts: 'size' })).map(s => s.name)).toEqual(['4k', 'popular', 'br']);
    expect(sortStreams(items, normalizeConfig({ ts: 'seeders', l: ['Portuguese (Brazil)'] })).map(s => s.name)).toEqual(['br', 'popular', '4k']);
  });
  it('usa qualidade de release ao desempatar resolução', () => {
    const result = sortStreams([
      stream({ name: 'cam', resolution: '1080p', quality: 'CAM', sizeBytes: 100 }),
      stream({ name: 'remux', resolution: '1080p', quality: 'BluRay REMUX', sizeBytes: 50 }),
    ], normalizeConfig());
    expect(result.map(s => s.name)).toEqual(['remux', 'cam']);
  });
  it('distingue P2P de HTTP de debrid mesmo quando os dois têm hash', () => {
    const items = [torrent('p2p'), torrent('debrid', { url: 'https://source.test/playback' }), stream({ name: 'external', extra: { externalUrl: 'https://example.org' } })];
    expect(applyFilters(items, normalizeConfig({ st: 'p2p' })).map(s => s.name)).toEqual(['p2p']);
    expect(applyFilters(items, normalizeConfig({ st: 'http' })).map(s => s.name)).toEqual(['debrid']);
    expect(applyLimits([items[0]!, items[0]!, items[1]!], normalizeConfig({ lp: 1, lh: 1 }))).toHaveLength(2);
  });
  it('não consome cota de resolução ao rejeitar item pelo limite HTTP/P2P', () => {
    const cfg = normalizeConfig({ m: 1, lh: 1, lp: 1 });
    const items = [
      stream({ name: 'http4k', url: 'https://x/1', resolution: '4k' }),
      stream({ name: 'http1080', url: 'https://x/2', resolution: '1080p' }),
      torrent('p2p1080', { resolution: '1080p' }),
      torrent('p2p720', { resolution: '720p' }),
      stream({ name: 'external720', resolution: '720p', extra: { externalUrl: 'https://x/watch' } }),
    ];
    expect(applyLimits(items, cfg).map(s => s.name)).toEqual(['http4k', 'p2p1080', 'external720']);
  });
});

describe('contratos públicos MediaFusion, Comet e Pipe', () => {
  // Dados sintéticos nos formatos públicos; não são resultados obtidos de contas reais.
  it.each([
    ['MediaFusion', { id: 'test.mediafusion', name: 'MediaFusion', resources: ['catalog', { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] }], types: ['movie', 'series'] }],
    ['Comet', { id: 'test.comet', name: 'Comet', resources: [{ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt', 'kitsu'] }], types: ['movie', 'series', 'anime', 'other'] }],
    ['Pipe', { id: 'org.boringways.pipe', name: 'Pipe', resources: ['stream'], types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'kitsu'] }],
  ])('consulta manifest de %s e mantém URL de playback intacta', async (name, manifest) => {
    const playback = 'https://source.test/config/playback/hash/0/n/1/2?name=Demo&token=example';
    const raw = { name: `[RD⚡] ${name} 1080p`, description: 'Demo WEB-DL HEVC', url: playback, behaviorHints: { bingeGroup: 'source-group', filename: 'demo.mkv', videoSize: 123 } };
    const fetcher = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(String(url).includes('manifest.json') ? manifest : { streams: [raw] })));
    const provider = createUpstreamProvider('https://source.test/config/manifest.json', 0, fetcher as typeof fetch);
    const results = await provider.search(q, AbortSignal.timeout(1000));
    expect(results).toHaveLength(1);
    expect(toStremioStream(results[0]!)).toMatchObject({ ...raw, title: raw.description });
    expect(fetcher).toHaveBeenCalledTimes(2); // Não resolve /playback antecipadamente.
  });
  it('respeita os tipos do recurso Comet, mesmo quando manifest.types inclui anime', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      id: 'test.comet', types: ['movie', 'series', 'anime'],
      resources: [{ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt', 'kitsu'] }],
    })));
    const provider = createUpstreamProvider('https://source.test/manifest.json', 0, fetcher as typeof fetch);
    expect(await provider.search({ ...q, type: 'anime', rawId: 'kitsu:1:2' }, AbortSignal.timeout(1000))).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('preserva avisos, indicadores de cache, legendas e headers de reprodução', () => {
    const raw = { name: '[⚠️] Comet', description: 'Scraping in progress, please try again in a few seconds...', url: 'https://source.test/status.mp4', behaviorHints: { notWebReady: true, proxyHeaders: { request: { Referer: 'https://source.test' } } }, subtitles: [{ id: 'pt', lang: 'por', url: 'https://source.test/pt.srt' }] };
    expect(toStremioStream(fromUpstream(raw, 'Comet')!)).toMatchObject({ ...raw, title: raw.description });
  });
});
