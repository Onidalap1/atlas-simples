import { afterEach, describe, expect, it } from 'vitest';
import { comando, parseRest, resetComandoRest } from '../src/sources/comando.js';
import { rank } from '../src/rank.js';
import type { Query } from '../src/types.js';

// Frente S: a API REST pública do WordPress do Comando (`/wp-json/wp/v2/posts`, `orderby=relevance`) devolve a
// mesma lista da busca HTML (?s=) e já traz o conteúdo de cada post com os magnets. Uma etapa em vez de duas
// (busca ~2,3 s + posts ~1,2 s, medido). Sem a API (404, JSON quebrado), volta à busca HTML + posts.
const O = 'https://comando.example';
const H1 = '1'.repeat(40), H2 = '2'.repeat(40), H3 = '3'.repeat(40);
const bb23: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
const magnet = (h: string, dn: string) => `<a href="magnet:?xt=urn:btih:${h}&amp;dn=${encodeURIComponent(dn)}">x</a>`;
const restBody = JSON.stringify([
  { link: `${O}/el-camino/`, title: { rendered: 'El Camino &#8211; A Breaking Bad Movie (2019) Dual Áudio' }, content: { rendered: magnet(H3, 'El Camino 2019 720p') } },
  { link: `${O}/bb-2a/`, title: { rendered: 'Breaking Bad 2ª Temporada &#8211; BluRay Rip 720p Dublado Torrent Download (2009)' }, content: { rendered: `<p>Sinopse</p>${magnet(H1, '[comando1.com] Breaking Bad S02 720p')}` } },
  { link: `${O}/bb-todas/`, title: { rendered: 'Breaking Bad Todas 1ª a 5ª Temporada Completa (2015) Dual Áudio' }, content: { rendered: magnet(H2, 'Breaking Bad S01-S05 1080p') } },
  { link: 'https://outro.example/bb-2a/', title: { rendered: 'Breaking Bad 2ª Temporada Dublado' }, content: { rendered: magnet('4'.repeat(40), 'x') } },
]);

afterEach(() => { delete process.env.COMANDO_URL; resetComandoRest(); });

describe('Comando pela API REST do WordPress (frente S)', () => {
  it('parseRest: link, título com entidades decodificadas, conteúdo; ignora outro domínio', () => {
    const out = parseRest(restBody, O);
    expect(out.map(p => p.url)).toEqual([`${O}/el-camino/`, `${O}/bb-2a/`, `${O}/bb-todas/`]);
    expect(out[1]!.title).toBe('Breaking Bad 2ª Temporada – BluRay Rip 720p Dublado Torrent Download (2009)');
    expect(out[1]!.content).toContain('magnet:');
  });

  it('uma requisição por termo, com orderby=relevance e 12 por página (= a busca HTML); nenhum post aberto', async () => {
    process.env.COMANDO_URL = O;
    const asked: URL[] = [];
    const fake = (async (input: string | URL) => {
      const u = new URL(String(input)); asked.push(u);
      if (u.pathname === '/wp-json/wp/v2/posts') return new Response(restBody, { headers: { 'content-type': 'application/json' } });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const out = await comando.searchWith(bb23, AbortSignal.timeout(2000), fake);
    expect(asked).toHaveLength(1);
    const p = asked[0]!.searchParams;
    expect([p.get('search'), p.get('orderby'), p.get('per_page')]).toEqual(['Breaking Bad', 'relevance', '12']);
    expect(p.get('_fields')).toBe('link,title,content');
    expect(rank(out, bb23).map(c => c.hash).sort()).toEqual([H1, H2]);
    expect(out.find(r => r.hash === H1)?.detail).toBe('Breaking Bad S02 720p');
  });

  it('API fora (404): busca HTML + posts, e as próximas consultas já vão direto ao HTML', async () => {
    process.env.COMANDO_URL = O;
    const asked: string[] = [];
    const fake = (async (input: string | URL) => {
      const u = new URL(String(input)); asked.push(u.pathname + u.search);
      if (u.pathname.startsWith('/wp-json')) return new Response('', { status: 404 });
      if (u.searchParams.has('s')) return new Response(`<article><h2 class="entry-title"><a href="${O}/bb-2a/">Breaking Bad 2ª Temporada Dublado (2009)</a></h2></article>`);
      if (u.pathname === '/bb-2a/') return new Response(magnet(H1, 'Breaking Bad S02 720p'));
      return new Response('', { status: 404 });
    }) as typeof fetch;
    expect((await comando.searchWith(bb23, AbortSignal.timeout(2000), fake)).map(r => r.hash)).toEqual([H1]);
    expect(asked.filter(a => a.startsWith('/wp-json'))).toHaveLength(1);
    asked.length = 0;
    expect((await comando.searchWith(bb23, AbortSignal.timeout(2000), fake)).map(r => r.hash)).toEqual([H1]);
    expect(asked.filter(a => a.startsWith('/wp-json'))).toHaveLength(0);
  });

  it('API devolve algo que não é a lista de posts (HTML, objeto de erro): volta ao HTML', async () => {
    process.env.COMANDO_URL = O;
    const fake = (async (input: string | URL) => {
      const u = new URL(String(input));
      if (u.pathname.startsWith('/wp-json')) return new Response('<html>manutenção</html>');
      if (u.searchParams.has('s')) return new Response(`<article><h2 class="entry-title"><a href="${O}/bb-2a/">Breaking Bad 2ª Temporada Dublado (2009)</a></h2></article>`);
      return new Response(magnet(H1, 'Breaking Bad S02 720p'));
    }) as typeof fetch;
    expect((await comando.searchWith(bb23, AbortSignal.timeout(2000), fake)).map(r => r.hash)).toEqual([H1]);
  });

  it('403 na API e na busca HTML: BLOQUEADO (nada de contornar)', async () => {
    process.env.COMANDO_URL = O;
    const fake = (async () => new Response('', { status: 403 })) as typeof fetch;
    await expect(comando.searchWith(bb23, AbortSignal.timeout(2000), fake)).rejects.toThrow('BLOQUEADO');
  });

  it('post sem magnet no conteúdo da API: abre a página do post (não perde release)', async () => {
    process.env.COMANDO_URL = O;
    const asked: string[] = [];
    const body = JSON.stringify([{ link: `${O}/bb-2a/`, title: { rendered: 'Breaking Bad 2ª Temporada Dublado (2009)' }, content: { rendered: '<p>links no botão</p>' } }]);
    const fake = (async (input: string | URL) => {
      const u = new URL(String(input)); asked.push(u.pathname);
      if (u.pathname.startsWith('/wp-json')) return new Response(body);
      if (u.pathname === '/bb-2a/') return new Response(magnet(H1, 'Breaking Bad S02 720p'));
      return new Response('', { status: 404 });
    }) as typeof fetch;
    expect((await comando.searchWith(bb23, AbortSignal.timeout(2000), fake)).map(r => r.hash)).toEqual([H1]);
    expect(asked).toContain('/bb-2a/');
  });
});
