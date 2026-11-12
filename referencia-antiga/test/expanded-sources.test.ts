import { describe, expect, it, vi } from 'vitest';
import { pageStreams, searchSite, siteStatuses, SITES, SITE_IDS } from '../src/providers/sites.js';
import { createCustomProvider } from '../src/providers/custom.js';
import { toStremioStream } from '../src/format.js';
import { normalizeConfig, encodeConfig, decodeConfig } from '../src/config.js';
import type { StreamQuery } from '../src/types.js';

const hash = 'a'.repeat(40);
const q: StreamQuery = { type: 'series', idKind: 'imdb', id: 'tt13210838', rawId: 'tt13210838:2:1', title: 'The Gentlemen', titlePt: 'Magnatas do Crime', year: 2024, season: 2, episode: 1 };
const magnet = `magnet:?xt=urn:btih:${hash}&dn=Magnatas.do.Crime.S02.2026.WEB-DL.1080p.x265.DUAL.5.1`;
const post = `<h1>Magnatas do Crime 2ª Temporada Torrent (2026)</h1><a href="https://www.imdb.com/title/${q.id}/">IMDb</a><p><strong>WEB-DL 1080p Dual Áudio (10.42 GB)</strong><br><a href="${magnet}">Download Magnet</a></p>`;

describe('fontes adicionais e correspondência de episódios', () => {
  it('mantém os IDs cadastrados nos perfis e rejeita nomes desconhecidos', () => {
    const cfg = normalizeConfig({ sites: [...SITE_IDS, 'fake'], sitesOnly: true });
    expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
    expect(cfg.torrentSites).toEqual(SITE_IDS);
  });
  it.each(['comando', 'torrentdosfilmes'] as const)('consulta %s, valida IMDb e mantém S02 como pacote exclusivo de HTTP', async id => {
    const site = SITES[id];
    const f = vi.fn(async (input: string | URL | Request) => new Response(new URL(String(input)).searchParams.has('s') ? `<h2 class="${id === 'comando' ? 'entry-title' : 'title'}"><a href="${site.baseUrl}/post/">Magnatas do Crime 2ª Temporada Torrent (2026)</a></h2>` : post));
    const out = await searchSite(site, q, AbortSignal.timeout(1000), f as typeof fetch);
    expect(out).toMatchObject([{ seasonPack: true, resolution: '1080p', extra: { infoHash: hash } }]);
    expect(pageStreams(post, { ...q, season: 1 }, site)).toEqual([]);
    expect(pageStreams(post.replace(q.id, 'tt9999999'), q, site)).toEqual([]);
  });
  it.each([false, true])('BluDVPlay segue só o episódio pedido (dn sem espaços: %s)', async collapsed => {
    const series = '<h1>Magnatas do Crime</h1><a href="/episodios/magnatas-do-crime-1x1/">T1E1</a><a href="/episodios/magnatas-do-crime-2x1/">T2E1</a>';
    const episode = '<h1>Magnatas do Crime: 2x1</h1><div id="torrent"><table><tr><td><a href="/links/public123/">Obter Torrent</a></td><td>WEB-DL 1080p x265</td><td>10.42 GB</td></tr></table><a href="https://external.test/links/ad/">anúncio</a></div>';
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.search) return new Response('<div class="result-item"><div class="title"><a href="/series/magnatas-do-crime-2024/">Magnatas do Crime</a></div></div>');
      if (url.pathname.startsWith('/series/')) return new Response(series);
      if (url.pathname.includes('2x1')) return new Response(episode);
      if (url.pathname === '/links/public123/') return new Response(`<a id="link" href="${collapsed ? magnet.replace(/\./g, '') : magnet}">Baixar</a>`);
      throw new Error('Não deve consultar outro episódio ou domínio');
    });
    const out = await searchSite(SITES.bludvplay, q, AbortSignal.timeout(1000), f as typeof fetch);
    expect(out).toMatchObject([{ seasonPack: true, extra: { infoHash: hash } }]);
    expect(f.mock.calls.map(([url]) => String(url)).some(u => u.includes('1x1') || u.includes('external'))).toBe(false);
  });
  it('Vaca usa busca pública e informa links intermediários sem tentar anúncios ou players', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/wp-admin/admin-ajax.php') return Response.json([{ title: 'Magnatas do Crime', link: `${SITES.vaca.baseUrl}/pt/tv-shows/magnatas/` }, { title: 'ad', link: 'https://other.test/ad' }]);
      if (url.pathname === '/pt/tv-shows/magnatas/') return new Response(`<h1>Magnatas do Crime</h1><a href="https://imdb.com/title/${q.id}/">IMDb</a><a href="/pt/tv/magnatas/season/temporada-2/">Temporada 2</a>`);
      if (url.pathname.includes('temporada-2')) return new Response('<a class="ss-ep-btn-dl" href="https://systemtech.space/enc/go.php?id=x">Download</a>');
      throw new Error('Não deve visitar encurtador');
    });
    expect(await searchSite(SITES.vaca, q, AbortSignal.timeout(1000), f as typeof fetch)).toEqual([]);
    expect(siteStatuses().find(s => s.id === 'vaca')).toMatchObject({ ok: false, message: expect.stringContaining('intermediários') });
    expect(f.mock.calls.every(([url])=>String(url).startsWith(SITES.vaca.baseUrl))).toBe(true);
  });
  it('preserva RedeTorrents primeiro quando outro site oferece o mesmo hash', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      return new Response(url.search ? `<a class="cover-link" href="/post/">Magnatas do Crime</a><h2 class="entry-title"><a href="/post/">Magnatas do Crime</a></h2>` : post);
    });
    const out = await createCustomProvider(['redetorrents', 'comando'], f as typeof fetch).search(q, AbortSignal.timeout(1000));
    expect(out).toHaveLength(1); expect(out[0]!.provider).toBe('RedeTorrents');
  });
  it('formata somente dados conhecidos e mantém o P2P sem indicador Instant', () => {
    const native = pageStreams(post, q, SITES.comando)[0]!;
    const output = toStremioStream(native);
    expect(output.name).toBe('1080p P2P');
    expect(output.title).toContain('⚙️ Comando');
    expect(output.title).not.toContain('Download Magnet');
    expect(output.title).not.toContain('👤');
    expect(output.behaviorHints?.filename).toBeUndefined();
  });
});
