import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { TorBox } from '../src/torbox.js';
import { createCustomProvider } from '../src/providers/custom.js';
import { pageMatches, pageStreams, searchSite, SITES } from '../src/providers/sites.js';
import { seasonPackMatches } from '../src/torrents.js';
import { decodeConfig, encodeConfig, normalizeConfig } from '../src/config.js';
import type { StreamQuery } from '../src/types.js';

const q: StreamQuery = { type: 'series', idKind: 'imdb', id: 'tt13210838', rawId: 'tt13210838:2:1', title: 'The Gentlemen', year: 2024, season: 2, episode: 1 };
const hash = 'b'.repeat(40);
const magnet = `magnet:?xt=urn:btih:${hash}&dn=Magnatas.do.Crime.S02.2026.1080p.WEB-DL.x265.DUAL.5.1`;
// Estrutura observada no RedeTorrents: temporada de 2026, série de 2024,
// sem IMDb na página, nome original em alternateName e magnet de temporada completa.
const detail = `<h1>Magnatas do Crime - 2ª Temporada Torrent (2026) Dual Áudio</h1>
<script type="application/ld+json">{"@type":"TVSeries","name":"Magnatas do Crime - 2ª Temporada","alternateName":"The Gentlemen S02"}</script>
<div class="download-row"><div class="download-name">2ª TEMPORADA COMPLETA DUAL AUDIO 5.1 WEB-DL 1080P</div><a href="${magnet}">Download</a></div>`;
const sourceFetch = vi.fn(async (url: string | URL | Request) => new Response(String(url).includes('index.php') ? '<a class="cover-link" href="https://redestorrents.com/season-two/">Magnatas do Crime</a>' : detail));

describe('identificação de temporadas e pacotes', () => {
  it.each(['Episode.04','Episode.04b','Episode.04v2'])('episódio específico %s não vira pacote pelo nome S02',token=>{
    const individual=magnet.replace('Magnatas.do.Crime.S02.2026.1080p.WEB-DL.x265.DUAL.5.1',`Magnatas.do.Crime.S02.${token}.1080p`);
    expect(pageStreams(detail.replace(magnet,individual),q,SITES.comando)).toEqual([]);
  });
  it('continua aceitando pacote verdadeiro e episódio inglês correspondente, em categorias distintas',()=>{
    expect(pageStreams(detail,q,SITES.comando)[0]?.seasonPack).toBe(true);
    const individual=magnet.replace('Magnatas.do.Crime.S02.2026.1080p.WEB-DL.x265.DUAL.5.1','Magnatas.do.Crime.S02.Episode.01.1080p');
    const out=pageStreams(detail.replace(magnet,individual),q,SITES.comando);expect(out).toHaveLength(1);expect(out[0]?.seasonPack).not.toBe(true);
  });
  it('aceita o ano da temporada diferente da estreia e usa alternateName sem exigir TMDB', () => {
    expect(pageMatches(detail, q)).toBe(true);
    expect(pageMatches(detail, { ...q, season: 1 })).toBe(false);
    expect(pageMatches(detail.replace('TVSeries', 'Movie'), q)).toBe(false);
    expect(pageMatches(detail, { ...q, type: 'movie' })).toBe(false);
    expect(pageMatches(detail.replace('"@type":"TVSeries"', '"@type":"TVSeries","sameAs":"https://imdb.com/title/tt9999999/"'), q)).toBe(false);
    expect(pageMatches(detail.replace('The Gentlemen S02', 'Another Series S02'), q)).toBe(false);
  });

  it('extrai pacote como item interno e não o confunde com torrent de episódio', () => {
    expect(pageStreams(detail, q, SITES.redetorrents)).toMatchObject([{ seasonPack: true, magnet, resolution: '1080p' }]);
    expect(pageStreams(detail, { ...q, season: 1 }, SITES.redetorrents)).toEqual([]);
    expect(seasonPackMatches('2ª TEMPORADA COMPLETA S02', 2, 1)).toBe(true);
    expect(seasonPackMatches('2ª TEMPORADA COMPLETA S02E03', 2, 1)).toBe(false);
    expect(seasonPackMatches('2ª TEMPORADA COMPLETA EP03', 2, 1)).toBe(false);
    expect(seasonPackMatches('S01 S02 COMPLETE', 2, 1)).toBe(false);
    expect(seasonPackMatches('S02.1080p', 2, 1)).toBe(true);
  });

  it('tenta os novos resultados do título alternativo, sem reler os seis primeiros', async () => {
    const old = Array.from({ length: 6 }, (_, i) => `<a class="cover-link" href="https://redestorrents.com/other-${i}/">Outro</a>`).join('');
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.searchParams.get('busca') === 'Magnatas do Crime') return new Response(old);
      if (url.searchParams.has('busca')) return new Response(old + '<a class="cover-link" href="https://redestorrents.com/season-two/">Certo</a>');
      return new Response(url.pathname === '/season-two/' ? detail : '<h1>Outra Série</h1>');
    });
    const streams = await searchSite(SITES.redetorrents, { ...q, titlePt: 'Magnatas do Crime' }, AbortSignal.timeout(1000), fetcher as typeof fetch);
    expect(streams).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/other-0/'))).toHaveLength(1);
  });
});

describe('temporada → HTTP → arquivo exato do episódio', () => {
  const requests = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/checkcached')) return Response.json({ success: true, data: [{ hash, files: [{name:'The.Gentlemen.S02E01.mkv',size:100}] }] });
    if (url.includes('/mylist')) return Response.json({ success: true, data: [{ id: 7, hash, download_present: true, files: [
      { id: 10, name: 'The.Gentlemen.S02E02.mkv', size: 900 },
      { id: 11, name: 'The.Gentlemen.S02E01.mkv', size: 100 },
      { id: 12, name: 'The.Gentlemen.S01E01.mkv', size: 1000 },
    ] }] });
    expect(new URL(url).searchParams.get('file_id')).toBe('11');
    return Response.json({ success: true, data: 'https://cdn.test/episode-one.mkv' });
  });
  const deps = { providers: [createCustomProvider(['redetorrents'], sourceFetch as typeof fetch)], resolve: async () => q };
  const app = createApp(deps, { torbox: new TorBox('private-test-key', requests as typeof fetch) });
  const noTorbox = createApp(deps);
  let base: string;
  let p2pBase: string;
  beforeAll(async () => {
    await Promise.all([new Promise<void>(r => app.listen(0, '127.0.0.1', r)), new Promise<void>(r => noTorbox.listen(0, '127.0.0.1', r))]);
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    p2pBase = `http://127.0.0.1:${(noTorbox.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await Promise.all([new Promise<void>(r => app.close(() => r())), new Promise<void>(r => noTorbox.close(() => r()))]); });

  it('entrega apenas HTTP para pacote e resolve T2E1, mesmo se outro arquivo for maior', async () => {
    const body = await (await fetch(`${base}/stream/series/tt13210838%3A2%3A1.json`)).json();
    expect(body.streams).toHaveLength(1);
    expect(body.streams[0]).toMatchObject({ name: '1080p TB Instant' });
    expect(body.streams[0].title).toContain('T2E1');
    expect(body.streams[0].infoHash).toBeUndefined();
    expect(body.streams[0].seasonPack).toBeUndefined();
    expect(requests.mock.calls.every(([url]) => String(url).includes('/checkcached'))).toBe(true);
    const selected = await fetch(body.streams[0].url, { redirect: 'manual' });
    expect(selected.headers.get('location')).toBe('https://cdn.test/episode-one.mkv');
    const health = await (await fetch(`${base}/health`)).json();
    expect(health.lastSearch).toMatchObject({ state: 'complete', id: q.rawId, found: 1, returned: 1, seasonPacksWithoutHttp: 0 });
    expect(JSON.stringify(health)).not.toContain('private-test-key');
  });

  it('sem TorBox não entrega episódio errado e informa por que o pacote ficou oculto', async () => {
    expect(await (await fetch(`${p2pBase}/stream/series/${q.rawId}.json`)).json()).toEqual({ streams: [] });
    expect((await (await fetch(`${p2pBase}/health`)).json()).lastSearch).toMatchObject({ found: 1, returned: 0, seasonPacksWithoutHttp: 1 });
  });

  it('distingue resultados eliminados pelos filtros e mantém diagnósticos por configuração', async () => {
    const cfg = encodeConfig(normalizeConfig({ r: ['1080p'] }));
    expect((await (await fetch(`${base}/${cfg}/health`)).json()).lastSearch).toBeNull();
    expect(await (await fetch(`${base}/${cfg}/stream/series/${q.rawId}.json`)).json()).toEqual({ streams: [] });
    expect((await (await fetch(`${base}/${cfg}/health`)).json()).lastSearch).toMatchObject({ found: 1, returned: 0, removedByFilters: 1 });
    expect((await (await fetch(`${base}/health`)).json()).lastSearch.returned).toBe(1);
    const invalidCfg = encodeConfig(normalizeConfig({ st: 'p2p' }));
    await fetch(`${base}/${invalidCfg}/stream/series/unsupported-secret-id.json`);
    const invalid = (await (await fetch(`${base}/${invalidCfg}/health`)).json()).lastSearch;
    expect(invalid.state).toBe('invalid-id');
    expect(JSON.stringify(invalid)).not.toContain('secret');
  });
});

it('seleção explícita de sites substitui os gerais; perfis antigos continuam herdando', async () => {
  const app = createApp({ providers: [], torrentSites: ['redetorrents', 'bludv'] });
  await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const cfg = normalizeConfig({ sites: [], sitesOnly: true });
    expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
    const segment = encodeConfig(cfg);
    expect((await (await fetch(`${base}/${segment}/health`)).json()).torrentSites).toEqual([]);
    expect((await (await fetch(`${base}/${segment}/manifest.json`)).json()).behaviorHints.configurationRequired).toBe(true);
    expect((await (await fetch(`${base}/health`)).json()).torrentSites).toEqual(['redetorrents', 'bludv']);
  } finally { await new Promise<void>(r => app.close(() => r())); }
});
