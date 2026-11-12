import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TorBox, cachedVideo } from '../src/torbox.js';
import { createApp } from '../src/server.js';
import type { AddressInfo } from 'node:net';
import type { Stream, StreamQuery } from '../src/types.js';

const hash = 'b'.repeat(40), other = 'c'.repeat(40);
const q: StreamQuery = { type: 'series', idKind: 'imdb', id: 'tt13210838', rawId: 'tt13210838:2:1', season: 2, episode: 1 };
const files = [{ name: 'Pack/Magnatas.S02E02.mkv', size: 99999 }, { name: 'Pack/Magnatas.S02E01.mkv', size: 12345 }];

describe('cache TorBox: leitura, falhas e episódio correto', () => {
  it('consulta hashes em lote sem criar torrent, reutiliza cache e isola contas', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toContain('/torrents/checkcached?format=list');
      // Sem esse parâmetro, a API real retorna hash/nome/tamanho, sem arquivos.
      expect(new URL(String(input)).searchParams.get('list_files')).toBe('true');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ hashes: [hash, other] });
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer private-test', 'Content-Type': 'application/json' });
      return Response.json({ success: true, data: [{ hash, files }] });
    });
    const client = new TorBox('private-test', f as typeof fetch);
    const state = await client.inspect([hash, other, hash, 'invalid']);
    expect(state.get(other)).toEqual({ cached: false, files: [] });
    expect(cachedVideo(state.get(hash), 2, 1)).toEqual({ filename: 'Magnatas.S02E01.mkv', sizeBytes: 12345 });
    expect(cachedVideo(state.get(hash), 2, 3)).toBeUndefined();
    await client.inspect([hash, other]); expect(f).toHaveBeenCalledTimes(1);
    await new TorBox('private-test', f as typeof fetch).inspect([hash, other]); expect(f).toHaveBeenCalledTimes(2);
  });
  it.each([401, 429, 503])('HTTP %s fica desconhecido, sem falsificar cache disponível ou ausente', async status => {
    const client = new TorBox('do-not-leak', (async () => new Response('do-not-leak', { status })) as typeof fetch);
    expect((await client.inspect([hash])).size).toBe(0);
  });
  it('resposta inválida não vira ausência de cache', async () => {
    const f = vi.fn(async () => Response.json({ success: true, data: { wrong: true } }));
    expect((await new TorBox('x', f as typeof fetch).inspect([hash])).size).toBe(0);
  });
  it('resposta sem lista de arquivos não anuncia Instant nem ausência e permite tentar novamente', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(Response.json({ success: true, data: [{ hash, name: 'Pack', size: 99999 }] }))
      .mockResolvedValueOnce(Response.json({ success: true, data: [{ hash, files }] }));
    const client = new TorBox('private-test', f as typeof fetch);
    expect((await client.inspect([hash])).size).toBe(0);
    const confirmed = await client.inspect([hash]);
    expect(cachedVideo(confirmed.get(hash), 2, 1)).toEqual({ filename: 'Magnatas.S02E01.mkv', sizeBytes: 12345 });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('resultado HTTP com metadados reais e chaves privadas', () => {
  let base: string, mode: 'yes' | 'no' | 'unknown' | 'wrong' = 'yes';
  const native: Stream = { provider: 'BluDV', name: 'Pack', resolution: '1080p', sizeBytes: 999999999, seasonPack: true, magnet: `magnet:?xt=urn:btih:${hash}`, display: { release: 'Magnatas S02 1080p DUAL 5.1' }, extra: { infoHash: hash } };
  const resolve = vi.fn(async () => 'https://cdn.test/episode.mkv');
  const inspect = vi.fn(async () => mode === 'unknown' ? new Map() : new Map([[hash, { cached: mode !== 'no', files: mode === 'wrong' ? [files[0]] : files }]]));
  const app = createApp({ providers: [{ id: 'test', search: async () => [native] }], resolve: async () => q }, { torbox: { inspect, resolve } });
  beforeAll(async () => { await new Promise<void>(r => app.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`; });
  afterAll(async () => { await new Promise<void>(r => app.close(() => r())); });
  it('Instant exige arquivo exato; filename e videoSize permitem o cartão de tamanho no Nuvio', async () => {
    const body = await (await fetch(`${base}/stream/series/${q.rawId}.json`)).json();
    expect(body.streams).toHaveLength(1);
    expect(body.streams[0]).toMatchObject({ name: '1080p TB Instant', behaviorHints: { filename: 'Magnatas.S02E01.mkv', videoSize: 12345 } });
    expect(body.streams[0].title).toContain('Magnatas.S02E01.mkv');
    expect(body.streams[0].title).not.toContain('👤');
    expect(body.streams[0].infoHash).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
  });
  it.each([['no','TB a verificar'],['unknown','TB a verificar'],['wrong','TB a verificar']] as const)('%s não anuncia Instant nem o tamanho do pacote como episódio', async (state, label) => {
    mode = state;
    const body = await (await fetch(`${base}/stream/series/${q.rawId}.json`)).json();
    if(state==='wrong'||state==='no'){expect(body.streams).toEqual([]);return;}
    expect(body.streams[0].name).toBe(`1080p ${label}`);
    expect(body.streams[0].behaviorHints.videoSize).toBeUndefined();
    expect(body.streams[0].title).not.toContain('GB');
  });
});
