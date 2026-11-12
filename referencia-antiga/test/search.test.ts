import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createCustomProvider } from '../src/providers/custom.js';
import { pageMatches, pageStreams, searchSite, searchTitles, siteStatuses, SITES } from '../src/providers/sites.js';
import { normalizeInfoHash, parseMagnet, episodeMatches } from '../src/torrents.js';
import { TorBox, TorBoxError, selectVideoFile } from '../src/torbox.js';
import { createApp } from '../src/server.js';
import { decodeConfig, encodeConfig, normalizeConfig } from '../src/config.js';
import type { StreamQuery } from '../src/types.js';

const hash = 'a'.repeat(40);
const magnet = `magnet:?xt=urn:btih:${hash}&dn=Demo.2020.1080p.WEB-DL.PT-BR&tr=udp%3A%2F%2Ftracker.test%3A80&xl=1024`;
const q: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt1234567', rawId: 'tt1234567', titlePt: 'Filme Teste', title: 'Demo Movie', year: 2020 };
const detail = (id = q.id, title = 'Filme Teste', year = 2020, link = magnet) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Movie', name: title, sameAs: `https://www.imdb.com/title/${id}/` })}</script><h1>${title} Torrent (${year})</h1><div class="download-row"><div class="download-name">WEB-DL 1080p PT-BR</div><a href="${link.replaceAll('&', '&amp;')}">Download</a></div>`;
const searchHtml = '<a class="cover-link" href="https://redestorrents.com/demo/">Filme Teste</a><a class="cover-link" href="https://external.test/ad">ad</a>';
const siteFetch = vi.fn(async (url: string | URL | Request) => new Response(String(url).includes('index.php') ? searchHtml : detail()));

describe('magnet e correlação', () => {
  it('normaliza hashes hex/base32 e rejeita entradas inválidas', () => {
    expect(normalizeInfoHash('A'.repeat(40))).toBe(hash);
    expect(normalizeInfoHash('A'.repeat(32))).toBe('0'.repeat(40));
    expect(normalizeInfoHash('!bad')).toBeNull();
    expect(parseMagnet('https://site.test/download')).toBeNull();
    expect(parseMagnet('magnet:?xt=urn:btmh:invalid')).toBeNull();
  });
  it('extrai nome, hash, tamanho e trackers, sem confundir magnet com vídeo HTTP', () => {
    expect(parseMagnet(magnet)).toMatchObject({ infoHash: hash, sizeBytes: 1024, sources: ['tracker:udp://tracker.test:80'] });
    expect(pageStreams(detail(), q, SITES.redetorrents)[0]).toMatchObject({ magnet, extra: { infoHash: hash }, resolution: '1080p', languages: ['Portuguese (Brazil)'] });
  });
  it('conserva nomes de identidade sem depender da ordem do plano de consultas', () => {
    expect(new Set(searchTitles({ ...q, titleOriginal: 'Original', aka: ['Original', 'Other'] }))).toEqual(new Set(['Filme Teste', 'Original', 'Demo Movie', 'Other']));
  });
  it('rejeita outro IMDb mesmo com o mesmo título', () => {
    expect(pageMatches(detail('tt9999999'), q)).toBe(false);
    expect(pageMatches(detail(), q)).toBe(true);
  });
  it('na ausência de IMDb exige título normalizado e confere ano', () => {
    expect(pageMatches('<h1>Filme Teste Torrent (2020) Dual Áudio</h1>', q)).toBe(true);
    expect(pageMatches('<h1>Filme Teste Torrent (2019)</h1>', q)).toBe(false);
    expect(pageMatches('<h1>Outro Filme Teste Torrent (2020)</h1>', q)).toBe(false);
  });
  it('não escolhe pacote de série ou episódio diferente', () => {
    expect(episodeMatches('Demo.S01E02.mkv', 1, 2)).toBe(true);
    expect(episodeMatches('Demo.1x02.mkv', 1, 2)).toBe(true);
    expect(episodeMatches('Demo.S01E03.mkv', 1, 2)).toBe(false);
    expect(episodeMatches('Demo.S01.Complete', 1, 2)).toBe(false);
    expect(pageStreams(detail(), { ...q, type: 'series', season: 1, episode: 2 }, SITES.redetorrents)).toEqual([]);
  });
});

describe('buscador direto', () => {
  it('consulta busca real do RedeTorrents e visita só links da fonte', async () => {
    const fetcher = siteFetch.mockClear();
    const results = await searchSite(SITES.redetorrents, q, AbortSignal.timeout(2000), fetcher as typeof fetch);
    expect(results).toHaveLength(1);
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get('busca')).toBe(q.titlePt);
    expect(fetcher.mock.calls.every(call => String(call[0]).startsWith(SITES.redetorrents.baseUrl))).toBe(true);
  });
  it('informa 403 do BluDV em vez de tratar desafio como conteúdo', async () => {
    const denied = vi.fn(async () => new Response('Just a moment', { status: 403 }));
    expect(await searchSite(SITES.bludv, q, AbortSignal.timeout(1000), denied as typeof fetch)).toEqual([]);
    expect(siteStatuses().find(s => s.id === 'bludv')).toMatchObject({ ok: false, message: expect.stringContaining('403') });
  });
  it('custom.ts devolve torrents, isola falhas e remove hashes duplicados', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('bludv')) throw new Error('network');
      return new Response(String(url).includes('index.php') ? searchHtml : detail());
    });
    const p = createCustomProvider(['redetorrents', 'redetorrents', 'bludv'], fetcher as typeof fetch);
    expect(await p.search(q, AbortSignal.timeout(2000))).toHaveLength(1);
  });
  it('configuração de sites mantém ida e volta e rejeita identificadores desconhecidos', () => {
    const cfg = normalizeConfig({ sites: ['redetorrents', 'bludv', 'unknown', 'bludv'] });
    expect(cfg.torrentSites).toEqual(['redetorrents', 'bludv']);
    expect(normalizeConfig({ sites: ['unknown'] }).torrentSites).toEqual([]);
    expect(encodeConfig(cfg)).not.toBe('');
    expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
  });
});

describe('TorBox', () => {
  it('seleciona o arquivo maior de filme, ignorando sample e arquivos não vídeo', () => {
    expect(selectVideoFile([{ id: 1, name: 'cover.jpg', size: 10000 }, { id: 2, name: 'sample.mkv', size: 20000 }, { id: 3, name: 'film.mkv', size: 100 }])).toBe(3);
    expect(selectVideoFile([{ id: 1, short_name: 'S01E01.mkv', size: 200 }, { id: 2, short_name: 'S01E02.mkv', size: 100 }], 1, 2)).toBe(2);
    expect(() => selectVideoFile([{ id: 1, name: 'S01E01.mkv' }], 1, 2)).toThrow();
  });
  it('envia magnet ao selecionar e solicita o arquivo certo sem expor chave na resposta pública', async () => {
    let lists = 0;
    const fetcher = vi.fn(async (url: string | URL | Request, opts?: RequestInit) => {
      if (String(url).includes('mylist')) return Response.json({ success: true, data: ++lists === 1 ? [] : [{ hash, id: 7, download_finished: true, files: [{ id: 3, name: 'film.mkv', size: 100 }] }] });
      if (String(url).includes('createtorrent')) {
        expect(new URLSearchParams(String(opts?.body)).get('magnet')).toBe(magnet);
        expect(opts?.headers).toMatchObject({ Authorization: 'Bearer secret-test' });
        return Response.json({ success: true, data: { torrent_id: 7 } });
      }
      expect(new URL(String(url)).searchParams.get('file_id')).toBe('3');
      return Response.json({ success: true, data: 'https://cdn.test/film.mkv' });
    });
    const client = new TorBox('secret-test', fetcher as typeof fetch);
    expect(await client.resolve(magnet, hash, undefined, undefined, '', true)).toBe('https://cdn.test/film.mkv');
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('reutiliza torrent existente e informa preparação, sem criar duplicata', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: true, data: [{ id: 7, hash, download_finished: false }] }));
    await expect(new TorBox('secret', fetcher as typeof fetch).resolve(magnet, hash)).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('sanitiza erros de autenticação', async () => {
    const fetcher = vi.fn(async () => new Response('private-token', { status: 401 }));
    await expect(new TorBox('private-token', fetcher as typeof fetch).resolve(magnet, hash)).rejects.toThrow('confira a chave');
  });
});

describe('HTTP: título português → site → magnet → seleção → TorBox', () => {
  const resolveTorBox = vi.fn(async () => 'https://cdn.test/film.mkv');
  const app = createApp({ providers: [createCustomProvider(['redetorrents'], siteFetch as typeof fetch)], resolve: async parsed => ({ ...parsed, titlePt: q.titlePt, year: q.year }) }, { torbox: { resolve: resolveTorBox } });
  let base = '';
  beforeAll(async () => {
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise<void>(r => app.close(() => r())); });
  it('não envia nenhum torrent durante a busca; resolve somente o resultado selecionado', async () => {
    const cfg = encodeConfig(normalizeConfig({ st: 'http' }));
    const body = await (await fetch(`${base}/${cfg}/stream/movie/${q.id}.json`)).json();
    expect(body.streams).toHaveLength(1);
    expect(resolveTorBox).not.toHaveBeenCalled();
    expect(body.streams[0].infoHash).toBeUndefined();
    expect(body.streams[0].url).toContain(`${base}/play/`);
    const selected = await fetch(body.streams[0].url, { redirect: 'manual' });
    expect(selected.status).toBe(302);
    expect(selected.headers.get('location')).toBe('https://cdn.test/film.mkv');
    expect(resolveTorBox).toHaveBeenCalledWith(magnet, hash, undefined, undefined, 'Demo.2020.1080p.WEB-DL.PT-BR', false,expect.objectContaining({workNames:['Filme Teste']}));
  });
  it('informa configuração sem revelar chaves e rejeita links inválidos', async () => {
    expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ torboxConfigured: true });
    expect((await fetch(`${base}/play/missing`)).status).toBe(404);
  });
  it('propaga estado pendente com Retry-After para nova tentativa', async () => {
    resolveTorBox.mockRejectedValueOnce(new TorBoxError('Em preparação.', 503));
    const body = await (await fetch(`${base}/stream/movie/${q.id}.json`)).json();
    const res = await fetch(body.streams.find((s: { url?: string }) => s.url)?.url);
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('15');
  });
});
