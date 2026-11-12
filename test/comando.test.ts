import { describe, expect, it } from 'vitest';
import { parsePost, parseSearch, pickPosts } from '../src/sources/comando.js';
import { episodeFit } from '../src/match.js';
import { rank } from '../src/rank.js';
import { toStream } from '../src/format.js';
import type { Query } from '../src/types.js';

const ORIGIN = 'https://comando1.com';
const searchHtml = `<main>
<article><h2 class="entry-title" itemprop="headline"><a href="${ORIGIN}/el-camino/">El Camino – A Breaking Bad Movie Torrent (2019) Dual Áudio 5.1 / Dublado WEB-DL 720p | 1080p – Download</a></h2></article>
<article><h2 class="entry-title"><a href="${ORIGIN}/bb-1a/">Breaking Bad – 1ª Temporada Completa Torrent 4K WEB-DL 2160p 5.1 Dual Áudio (2008)</a></h2></article>
<article><h2 class="entry-title"><a href="${ORIGIN}/bb-2a/">Breaking Bad 2ª Temporada – BluRay Rip 720p Dublado Torrent Download (2009)</a></h2></article>
<article><h2 class="entry-title"><a href="${ORIGIN}/bb-todas/">Breaking Bad Todas 1ª a 5ª Temporada Completa (2015) Bluray Ultra 1080p Dual Áudio – Download Torrent</a></h2></article>
<article><h2 class="entry-title"><a href="https://outro-site.com/bb-2a/">Breaking Bad 2ª Temporada Dublado</a></h2></article>
</main>`;
const H1 = '6d0db050a2133fbce3d25314269d7afe78b14912', H2 = 'DAF9C5E93A819460FAF88629030A921F11B2A792';
const postHtml = `<div class="entry-content">
<a href="magnet:?xt=urn:btih:${H1}&amp;dn=%5bcomando1.com%5d%20El%20Camino%20%e2%80%93%20A%20Breaking%20Bad%20Movie%202019%20%5b720p%5d&amp;tr=udp%3A%2F%2Ft.example%3A80" target="_blank">720p</a>
<a href="magnet:?xt=urn:btih:${H2}&amp;dn=%5bcomando1.com%5d%20El%20Camino%202019%20%5b1080p%5d">1080p</a>
<a href="magnet:?xt=urn:btih:${H2}&amp;dn=repetido">de novo</a>
<a href="http://www.baixaki.com.br/download/k-lite.htm">codec</a></div>`;

const serie: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
const filme: Query = { type: 'movie', id: 'tt9243946', title: 'El Camino – A Breaking Bad Movie', year: 2019 };

describe('Comando: busca', () => {
  const links = parseSearch(searchHtml, ORIGIN);
  it('lê os posts e ignora outros domínios', () => {
    expect(links).toHaveLength(4);
    expect(links.every(l => l.url.startsWith(ORIGIN))).toBe(true);
  });
  it('série 2x3: pega a 2ª temporada e o pacote 1ª a 5ª, não a 1ª', () => {
    expect(pickPosts(links, serie).map(l => l.url)).toEqual([`${ORIGIN}/bb-2a/`, `${ORIGIN}/bb-todas/`]);
  });
  it('filme: não pega posts de temporada e confere o ano', () => {
    expect(pickPosts(links, filme).map(l => l.url)).toEqual([`${ORIGIN}/el-camino/`]);
    expect(pickPosts(links, { ...filme, year: 1999 })).toEqual([]);
  });
});

describe('Comando: post', () => {
  const releases = parsePost(postHtml, { url: `${ORIGIN}/el-camino/`, title: 'El Camino – A Breaking Bad Movie Torrent (2019) Dual Áudio / Dublado WEB-DL 720p | 1080p' });
  it('extrai magnets sem duplicar e guarda o nome do arquivo', () => {
    expect(releases.map(r => r.hash)).toEqual([H1, H2.toLowerCase()]);
    expect(releases[0]?.detail).toContain('720p');
    expect(releases[1]?.detail).toContain('1080p');
  });
  it('resolução vem do arquivo, idioma vem do post', () => {
    const out = rank(releases, filme);
    expect(out).toHaveLength(2);
    expect(out.map(c => c.resolution).sort()).toEqual(['1080p', '720p']);
    expect(out.every(c => c.audioPt && !c.pack)).toBe(true);
  });
});

describe('pacotes de temporada', () => {
  it('reconhece temporada e faixa de temporadas', () => {
    expect(episodeFit('Breaking Bad 2ª Temporada Dublado', serie)).toBe('pack');
    expect(episodeFit('Breaking Bad 3ª Temporada Dublado', serie)).toBe('wrong');
    expect(episodeFit('Breaking Bad Todas 1ª a 5ª Temporada Completa', serie)).toBe('pack');
    expect(episodeFit('Breaking Bad 3ª a 5ª Temporada', serie)).toBe('wrong');
  });
  it('filme com marca de série é rejeitado', () => {
    expect(episodeFit('Alien Earth 1ª Temporada Dublado', { type: 'movie', id: 'x', title: 'Alien' })).toBe('wrong');
    expect(episodeFit('Alien 1979 Dual Áudio', { type: 'movie', id: 'x', title: 'Alien' })).toBe('exact');
  });
  it('post com várias temporadas: só o arquivo da temporada pedida passa', () => {
    const base = { magnet: 'm', source: 'Comando', origin: 'brasileira' as const, title: 'Breaking Bad Todas 1ª a 5ª Temporada Completa Dual Áudio' };
    const out = rank([
      { ...base, hash: '1'.repeat(40), detail: 'Breaking Bad 2008 - 1ª Temporada Completa [1080p]' },
      { ...base, hash: '2'.repeat(40), detail: 'Breaking Bad 2009 - 2ª Temporada Completa [1080p]' },
      { ...base, hash: '3'.repeat(40), detail: 'Breaking Bad 2010 - 3ª Temporada Completa [1080p]' },
    ], serie);
    expect(out.map(c => c.hash)).toEqual(['2'.repeat(40)]);
  });
  it('pacote aparece rotulado e depois do episódio avulso', () => {
    const base = { magnet: 'm', source: 't' };
    const out = rank([
      { ...base, title: 'Breaking Bad 2ª Temporada Dublado 1080p', hash: 'a'.repeat(40) },
      { ...base, title: 'Breaking Bad S02E03 Dublado 720p', hash: 'b'.repeat(40) },
    ], serie);
    expect(out.map(c => c.pack)).toEqual([false, true]);
    expect(toStream(out[1]!).title).toContain('Pacote da temporada');
  });
});
