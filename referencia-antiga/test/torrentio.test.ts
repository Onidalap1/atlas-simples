import { describe, expect, it, vi } from 'vitest';
import { normalizeConfig } from '../src/config.js';
import { applyFilters, sortStreams } from '../src/filter.js';
import { toStremioStream } from '../src/format.js';
import { createUpstreamProvider, fromUpstream } from '../src/providers/upstream.js';

describe('idiomas Torrentio e MediaFusion', () => {
  it('não trata a bandeira de português genérico do Torrentio como Portugal', () => {
    const result = fromUpstream({ name: 'Torrentio\n1080p', title: 'Demo WEB-DL\n👤 25 💾 1.5 GB\n🇵🇹', infoHash: 'a'.repeat(40), fileIdx: 0 }, 'Torrentio')!;
    expect(result.languages).toEqual(['Portuguese']);
    expect(result.seeders).toBe(25);
    expect(result.sizeBytes).toBe(1.5 * 1024 ** 3);
    expect(applyFilters([result], normalizeConfig({ el: ['Portuguese (Portugal)'] }))).toHaveLength(1);
  });
  it('usa marcadores regionais explícitos para Brasil e Portugal', () => {
    const make = (title: string) => fromUpstream({ name: 'Torrentio', title, infoHash: 'a'.repeat(40) }, 'Torrentio Brazuca')!;
    expect(make('Demo PT-BR 🇵🇹').languages).toEqual(['Portuguese (Brazil)']);
    expect(make('Demo PT-PT 🇵🇹').languages).toEqual(['Portuguese (Portugal)']);
    expect(make('Demo 🇧🇷').languages).toEqual(['Portuguese (Brazil)']);
  });
  it('normaliza códigos e nomes explícitos sem alterar a resposta original', () => {
    const raw = { name: 'MediaFusion', url: 'https://video.test/playback', languages: ['pt_BR', 'por', 'eng', 'English', 'jpn', 'French', 'Unknown Language'] };
    const result = fromUpstream(raw, 'MediaFusion')!;
    expect(result.languages).toEqual(['Portuguese (Brazil)', 'Portuguese', 'English', 'Japanese', 'French', 'Unknown Language']);
    expect(toStremioStream(result).languages).toEqual(raw.languages);
  });
  it('reconhece português por extenso e respeita prioridade de idioma', () => {
    const pt = fromUpstream({ name: 'MediaFusion 1080p', description: '🌐 Portuguese + English', url: 'https://x/pt' }, 'MediaFusion')!;
    const ja = fromUpstream({ name: 'MediaFusion 4k', description: '🌐 Japanese', url: 'https://x/ja' }, 'MediaFusion')!;
    expect(pt.languages).toEqual(['Portuguese', 'English']);
    expect(sortStreams([ja, pt], normalizeConfig({ l: ['Portuguese (Brazil)'] }))).toEqual([pt, ja]);
  });
  it('não infere inglês só porque o Torrentio omitiu a linha de idiomas', () => {
    expect(fromUpstream({ name: 'Torrentio 1080p', title: 'Demo Movie', infoHash: 'a'.repeat(40) }, 'Torrentio')!.languages).toEqual([]);
  });
  it('preserva o segmento providers=...|language=... na consulta da fonte', async () => {
    const manifest = { id: 'com.stremio.torrentio.addon', name: 'Torrentio', types: ['movie', 'series'], resources: ['stream'], idPrefixes: ['tt', 'kitsu'] };
    const raw = { name: 'Torrentio 1080p', title: 'Demo\n🇵🇹', infoHash: 'a'.repeat(40), fileIdx: 0, sources: ['tracker:udp://tracker.test:80'], behaviorHints: { bingeGroup: 'torrentio|1080p|x265', filename: 'demo.mkv' } };
    const fetcher = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(String(url).includes('manifest.json') ? manifest : { streams: [raw] })));
    const provider = createUpstreamProvider('https://torrentio.test/providers=yts|language=portuguese/manifest.json', 0, fetcher as typeof fetch);
    const results = await provider.search({ type: 'series', rawId: 'tt1234567:1:2', idKind: 'imdb', id: 'tt1234567', season: 1, episode: 2 }, AbortSignal.timeout(1000));
    const requested = new URL(String(fetcher.mock.calls[1]![0]));
    expect(decodeURIComponent(requested.pathname)).toBe('/providers=yts|language=portuguese/stream/series/tt1234567:1:2.json');
    expect(toStremioStream(results[0]!)).toMatchObject(raw);
  });
});
