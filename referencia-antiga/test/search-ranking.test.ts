import { describe, expect, it, vi } from 'vitest';
import { rankedSearchLinks, searchSite, siteStatuses, SITES } from '../src/providers/sites.js';
import type { StreamQuery } from '../src/types.js';

const q: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt7984734', rawId: 'tt7984734', title: 'The Lighthouse', titlePt: 'O Farol', year: 2019 };
const origin = 'https://redestorrents.com';
const card = (path: string, title: string, type = 'Filmes') => `<a class="cover-link" href="${origin}/${path}/" title="${title} Torrent"><article data-title="${title}" data-tipo="${type}"><img alt="${title}">1080p</article></a>`;
const wrong = Array.from({ length: 6 }, (_, index) => card(`wrong-${index}`, `Outro Farol ${index}`)).join('');
const magnet = (name = 'O.Farol.2019.1080p') => `magnet:?xt=urn:btih:${'c'.repeat(40)}&dn=${name}`;
const detail = `<h1>O Farol Torrent (2020) Dual Áudio</h1><script type="application/ld+json">{"@type":"Movie","name":"O Farol","sameAs":"https://imdb.com/title/tt7984734/"}</script><div class="download-row"><a href="${magnet()}">1080p</a></div>`;

describe('relevância e paginação da busca', () => {
  it('prioriza o título exato em sétimo lugar, lendo data-title/alt antes do limite', () => {
    const ranked = rankedSearchLinks(wrong + card('o-farol', 'O Farol'), origin + '/index.php?busca=Farol', q, 'a.cover-link');
    expect(ranked[0]!.url).toBe(origin + '/o-farol/');
    expect(ranked).toHaveLength(7);
  });

  it('busca sem artigo e encontra o filme que ficava depois dos seis primeiros', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/index.php') { expect(url.searchParams.get('busca')).toBe('Farol'); return new Response(wrong + card('o-farol', 'O Farol')); }
      return new Response(url.pathname === '/o-farol/' ? detail : '<h1>Outro filme</h1>');
    });
    const out = await searchSite(SITES.redetorrents, q, AbortSignal.timeout(1000), f as typeof fetch);
    expect(out).toHaveLength(1);
    expect(f.mock.calls.some(([url]) => String(url).includes('/o-farol/'))).toBe(true);
    expect(f.mock.calls).toHaveLength(7); // busca + até seis posts, incluindo outras qualidades
  });

  it('prioriza a temporada pedida e lê somente a próxima página de mesma origem', async () => {
    const series: StreamQuery = { ...q, type: 'series', id: 'tt1190634', rawId: 'tt1190634:1:1', title: 'The Boys', titlePt: 'The Boys', year: 2019, season: 1, episode: 1 };
    const first = card('the-boys-5', 'The Boys - 5ª Temporada', 'Séries') + `<ul class="pagination"><a class="page-link" href="https://external.test/pagina/2/">2</a><a class="page-link" href="${origin}/pesquisa/Boys/pagina/2/">2</a></ul>`;
    const second = card('the-boys-1', 'The Boys - 1ª Temporada Amazon', 'Séries') + `<ul class="pagination"><a class="page-link" href="${origin}/pesquisa/Boys/pagina/3/">3</a></ul>`;
    const post = `<h1>The Boys - 1ª Temporada Amazon Torrent (2019)</h1><script type="application/ld+json">{"@type":"TVSeries","name":"The Boys","sameAs":"https://imdb.com/title/tt1190634/"}</script><div class="download-row">1ª TEMPORADA COMPLETA<a href="${magnet('The.Boys.S01.Complete.720p')}">Download</a></div>`;
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname === '/index.php') { expect(url.searchParams.get('busca')).toBe('Boys'); return new Response(first); }
      if (url.pathname.includes('/pagina/2/')) return new Response(second);
      return new Response(url.pathname === '/the-boys-1/' ? post : '<h1>The Boys - 5ª Temporada</h1>');
    });
    const out = await searchSite(SITES.redetorrents, series, AbortSignal.timeout(1000), f as typeof fetch);
    expect(out).toMatchObject([{ seasonPack: true }]);
    expect(f.mock.calls.every(([url]) => String(url).startsWith(origin))).toBe(true);
    expect(f.mock.calls.some(([url]) => String(url).includes('/pagina/3/'))).toBe(false);
    expect(f.mock.calls.findIndex(([url]) => String(url).endsWith('/the-boys-1/'))).toBeLessThan(f.mock.calls.findIndex(([url]) => String(url).endsWith('/the-boys-5/')));
  });

  it('mantém validação de IMDb mesmo se o título ranquear em primeiro', async () => {
    const f = vi.fn(async (input: string | URL | Request) => new Response(String(input).includes('index.php') ? card('o-farol', 'O Farol') : detail.replaceAll('tt7984734', 'tt9999999')));
    expect(await searchSite(SITES.redetorrents, q, AbortSignal.timeout(1000), f as typeof fetch)).toEqual([]);
  });

  it('informa busca parcial se a próxima página estiver bloqueada', async () => {
    const search = `<ul class="pagination"><a class="page-link" href="${origin}/pesquisa/Farol/pagina/2/">2</a></ul>`;
    const f = vi.fn(async (input: string | URL | Request) => String(input).includes('/pagina/') ? new Response('', { status: 403 }) : new Response(search));
    expect(await searchSite(SITES.redetorrents, q, AbortSignal.timeout(1000), f as typeof fetch)).toEqual([]);
    expect(siteStatuses().find(status => status.id === 'redetorrents')).toMatchObject({ ok: false, message: expect.stringContaining('Busca parcial: Acesso bloqueado') });
  });

  it('não segue candidato externo mesmo com título exato', () => {
    const html = card('good', 'O Farol') + '<a class="cover-link" href="https://external.test/o-farol/"><article data-title="O Farol"></article></a>';
    expect(rankedSearchLinks(html, origin, q, 'a.cover-link').map(link => link.url)).toEqual([origin + '/good/']);
  });
});
