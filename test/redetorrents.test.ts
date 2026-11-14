import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePost, parseSearch, pickPosts, redetorrents, searchUrls } from '../src/sources/redetorrents.js';
import { rank } from '../src/rank.js';
import { toStream } from '../src/format.js';
import type { Query } from '../src/types.js';

const ORIGIN = 'https://redestorrents.com';
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const buscaBB = fixture('redetorrents-busca-breaking-bad.html');
const buscaGoT = fixture('redetorrents-busca-game-of-thrones.html');
const postBB2 = fixture('redetorrents-post-breaking-bad-2.html');
const postCamino = fixture('redetorrents-post-el-camino.html');
const postAneis = fixture('redetorrents-post-aneis-de-poder-3.html');

const bb23: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
const got12: Query = { type: 'series', id: 'tt0944947', title: 'Game of Thrones', season: 1, episode: 2 };
const camino: Query = { type: 'movie', id: 'tt9243946', title: 'El Camino: A Breaking Bad Movie', year: 2019 };
const HEX40 = /^[0-9a-f]{40}$/;

describe('RedeTorrents: busca', () => {
  const links = parseSearch(buscaBB, ORIGIN);
  it('lê título, tipo, áudio do card e ano do JSON-LD', () => {
    expect(links.length).toBeGreaterThanOrEqual(6);
    const s2 = links.find(l => l.url.includes('breaking-bad-2-temporada'))!;
    expect(s2).toMatchObject({ title: 'Breaking Bad - 2ª Temporada', tipo: 'Séries', audio: 'Dual Áudio', year: 2009 });
    expect(links.every(l => l.url.startsWith(`${ORIGIN}/`))).toBe(true);
  });
  it('ignora links de outro domínio e repete só o primeiro de cada post', () => {
    const extra = `<a class="cover-link" href="https://outro.com/x/" title="Breaking Bad - 2ª Temporada Torrent"><article class="custom-card" data-title="Breaking Bad - 2ª Temporada" data-tipo="Séries"></article></a>`;
    const dup = buscaBB.replace('</div>\n</div>', `</div>${extra}</div>`) + buscaBB;
    const again = parseSearch(dup, ORIGIN);
    expect(again.map(l => l.url)).toEqual(links.map(l => l.url));
  });
  it('busca em index.php?busca=: termo simples e, com 2+ palavras, também entre aspas (frase)', () => {
    // medido: "El Camino" solto não traz o filme na 1ª página; entre aspas traz. "Breaking Bad" entre aspas: 0 cards.
    expect(searchUrls(ORIGIN, camino)).toEqual([
      `${ORIGIN}/index.php?busca=El%20Camino%20A%20Breaking%20Bad%20Movie`,
      `${ORIGIN}/index.php?busca=%22El%20Camino%20A%20Breaking%20Bad%20Movie%22`,
    ]);
    expect(searchUrls(ORIGIN, { type: 'movie', id: 'x', title: 'Oppenheimer' })).toEqual([`${ORIGIN}/index.php?busca=Oppenheimer`]);
    // o site escreve "Deadpool e Wolverine"
    expect(searchUrls(ORIGIN, { type: 'movie', id: 'x', title: 'Deadpool & Wolverine' })[1]).toBe(`${ORIGIN}/index.php?busca=%22Deadpool%20e%20Wolverine%22`);
  });
});

describe('RedeTorrents: escolha dos posts', () => {
  it('série 2x3: 2ª temporada e o pacote 1 a 5, nunca 1ª/3ª, filme ou spin-off', () => {
    const urls = pickPosts(parseSearch(buscaBB, ORIGIN), bb23).map(l => l.url);
    expect(urls.some(u => u.includes('breaking-bad-2-temporada'))).toBe(true);
    expect(urls.some(u => u.includes('breaking-bad-1-ate-5'))).toBe(true);
    expect(urls.some(u => /breaking-bad-(1|3)-temporada|o-filme|el-camino/.test(u))).toBe(false);
  });
  it('série: card Legendado não é aberto (não traz áudio PT) e paródia não casa', () => {
    const urls = pickPosts(parseSearch(buscaGoT, ORIGIN), got12).map(l => l.url);
    expect(urls).toEqual([`${ORIGIN}/game-of-thrones-1-temporada-completa-torrent-dublada-dual-audio-legendada-download/`]);
    expect(pickPosts(parseSearch(buscaGoT, ORIGIN), { ...got12, season: 8 })).toEqual([]);
  });
  it('filme: só posts de filme, sem marca de temporada, ano perto do pedido', () => {
    const links = parseSearch(buscaBB, ORIGIN);
    expect(pickPosts(links, camino).map(l => l.url)).toEqual([`${ORIGIN}/el-camino-a-breaking-bad-movie-torrent-dublado-dual-audio-legendado-download/`]);
    expect(pickPosts(links, { ...camino, year: 2005 })).toEqual([]);
    // "Breaking Bad" como filme: os posts de temporada e a série não entram.
    expect(pickPosts(links, { type: 'movie', id: 'x', title: 'Breaking Bad' }).every(l => l.tipo === 'Filmes')).toBe(true);
  });
  it('o selo de áudio do card manda: "- Legendado" no título com selo Dual Áudio é aberto; selo Legendada não', () => {
    const card = (slug: string, title: string, audio: string) => `<a class="cover-link" href="${ORIGIN}/${slug}/"><article class="custom-card" data-title="${title}" data-tipo="Filmes"><span class="badge-audio">${audio}</span></article></a>`;
    const html = card('a', 'Deadpool Wolverine - Legendado', 'Dual Áudio') + card('b', 'Deadpool e Wolverine - Legendado', 'Legendado') + card('c', 'Deadpool e Wolverine', 'Dual Áudio');
    const q: Query = { type: 'movie', id: 'tt6263850', title: 'Deadpool & Wolverine', year: 2024 };
    expect(pickPosts(parseSearch(html, ORIGIN), q).map(l => l.url)).toEqual([`${ORIGIN}/a/`, `${ORIGIN}/c/`]);
  });
  it('episódio exato antes de pacote e no máximo 5 posts', () => {
    const card = (slug: string, title: string) => `<a class="cover-link" href="${ORIGIN}/${slug}/"><article class="custom-card" data-title="${title}" data-tipo="Séries"><span class="badge-audio">Dublado</span></article></a>`;
    const html = [card('p1', 'Breaking Bad - 2ª Temporada'), ...[1, 2, 3, 4, 5].map(i => card(`p${i + 1}`, `Breaking Bad 1ª a 5ª Temporada ${i}`)), card('ep', 'Breaking Bad S02E03')].join('');
    const out = pickPosts(parseSearch(html, ORIGIN), bb23);
    expect(out).toHaveLength(5);
    expect(out[0]!.url).toBe(`${ORIGIN}/ep/`);
  });
});

describe('RedeTorrents: post', () => {
  const post = { url: `${ORIGIN}/breaking-bad-2-temporada/`, title: 'Breaking Bad - 2ª Temporada' };
  const releases = parsePost(postBB2, post);
  it('um post com várias temporadas vira um release por magnet, hash minúsculo de 40 hex', () => {
    expect(releases).toHaveLength(6);
    expect(releases.every(r => HEX40.test(r.hash))).toBe(true);
    expect(releases.map(r => r.hash)).toContain('8bc586d090eabf47e46902bec330697bf0d0c4f6');
    expect(releases.every(r => r.source === 'RedeTorrents' && r.origin === 'brasileira' && r.magnet.startsWith('magnet:?'))).toBe(true);
  });
  it('título do post sem "Torrent/Download"; rótulo e dn no detalhe; tamanho do rótulo', () => {
    const r = releases.find(x => x.hash === 'f32eb77f755f0d349271a74e930b1cc4bb37bb49')!;
    expect(r.title).toMatch(/^Breaking Bad - 2ª Temporada \(2009\)/);
    expect(r.title).not.toMatch(/torrent|download/i);
    expect(r.detail).toContain('2ª TEMPORADA');
    expect(r.detail).toContain('Breaking Bad 2 Temporada BDRip 720p');
    expect(r.detail).not.toMatch(/\bTORRENT DOWNLOAD\b/);
    expect(r.sizeBytes).toBe(Math.round(4.98 * 1024 ** 3));
  });
  it('2x3: só os magnets da 2ª temporada passam no rank, em português', () => {
    const out = rank(releases, bb23);
    expect(out.map(c => c.hash).sort()).toEqual(['8bc586d090eabf47e46902bec330697bf0d0c4f6', 'f32eb77f755f0d349271a74e930b1cc4bb37bb49']);
    expect(out.every(c => c.audioPt && c.pack && c.resolution === '720p')).toBe(true);
  });
  it('magnet repetido no post conta uma vez (fica o primeiro)', () => {
    const twice = postBB2.replace('</div>\n</div>', '</div>\n<div class="download-row"><div class="download-name">REPETIDO 1080P</div><a href="magnet:?xt=urn:btih:F32EB77F755F0D349271A74E930B1CC4BB37BB49">x</a></div>\n</div>');
    const out = parsePost(twice, post);
    expect(out).toHaveLength(6);
    expect(out.find(r => r.hash === 'f32eb77f755f0d349271a74e930b1cc4bb37bb49')!.detail).toContain('2ª TEMPORADA');
  });
  it('filme: três arquivos, resolução do rótulo, áudio PT, sem infoHash maiúsculo na saída', () => {
    const out = rank(parsePost(postCamino, { url: `${ORIGIN}/el-camino/`, title: 'El Camino - A Breaking Bad Movie' }), camino);
    expect(out).toHaveLength(3);
    expect(out.map(c => c.resolution).sort()).toEqual(['1080p', '720p', '720p']);
    expect(out.every(c => c.audioPt && !c.pack)).toBe(true);
    const s = toStream(out[0]!);
    expect((s as { infoHash?: string }).infoHash).toMatch(HEX40);
    expect(s).not.toHaveProperty('url');
    expect(s.title).not.toMatch(/WWW\.BLUDV\.TV|Acesse o ORIGINAL/i);
  });
  it('série em episódios: o dn S03E01-04 decide (E02 passa, E05 não)', () => {
    const rels = parsePost(postAneis, { url: `${ORIGIN}/aneis/`, title: 'O Senhor dos Anéis: Os Anéis de Poder - 3ª Temporada' });
    const q: Query = { type: 'series', id: 'tt7631058', title: 'O Senhor dos Anéis: Os Anéis de Poder', season: 3, episode: 2 };
    expect(rank(rels, q)).toHaveLength(1);
    expect(rank(rels, { ...q, episode: 5 })).toHaveLength(0);
    // o magnet real deste post vem em base32 (32 letras): sai como hex minúsculo de 40
    expect(rels[0]!.hash).toMatch(HEX40);
  });
  it('filme não casa com post de temporada', () => {
    expect(rank(releases, { type: 'movie', id: 'x', title: 'Breaking Bad' })).toEqual([]);
  });
});

describe('RedeTorrents: idioma numa fonte brasileira', () => {
  const row = (label: string, hash: string) => `<div class="download-row"><div class="download-name">${label}</div><a href="magnet:?xt=urn:btih:${hash}&amp;dn=Filme.2020.1080p">x</a></div>`;
  const html = (h1: string, ...rows: string[]) => `<h1 class="movie-title">${h1}</h1><div class="download-list">${rows.join('')}</div>`;
  const q: Query = { type: 'movie', id: 'x', title: 'Filme', year: 2020 };
  const post = { url: `${ORIGIN}/filme/`, title: 'Filme' };
  it('dual áudio, dublado e nacional contam como áudio PT', () => {
    for (const label of ['DUAL ÁUDIO 1080P', 'DUBLADO 1080P', 'NACIONAL 1080P']) {
      expect(rank(parsePost(html('Filme Torrent (2020) Download', row(label, 'a'.repeat(40))), post), q)).toHaveLength(1);
    }
  });
  it('rótulo Legendado num post "Dual Áudio" não vira áudio PT; o dublado do mesmo post vem antes', () => {
    const rels = parsePost(html('Filme Torrent (2020) Dual Áudio Download', row('LEGENDADO 1080P', 'b'.repeat(40)), row('DUBLADO 720P', 'c'.repeat(40))), post);
    expect(rank(rels, q).map(c => [c.hash, c.audioPt])).toEqual([['c'.repeat(40), true], ['b'.repeat(40), false]]);
  });
  it('rótulo sem idioma herda o idioma do título do post', () => {
    const rels = parsePost(html('Filme Torrent (2020) Dual Áudio Download', row('1080P / 2 GB', 'd'.repeat(40))), post);
    expect(rank(rels, q)).toHaveLength(1);
  });
  it('post só legendado aparece em filme como legenda, nunca como áudio (frente W)', () => {
    expect(rank(parsePost(html('Filme Torrent (2020) Legendado Download', row('LEGENDADO 1080P', 'e'.repeat(40))), post), q).map(c => [c.audioPt, c.subPt])).toEqual([[false, true]]);
  });
});

describe('RedeTorrents: busca completa (fetch simulado)', () => {
  const saved = process.env.REDETORRENTS_URL;
  afterEach(() => { if (saved === undefined) delete process.env.REDETORRENTS_URL; else process.env.REDETORRENTS_URL = saved; });

  it('usa REDETORRENTS_URL, abre só os posts escolhidos e respeita o signal', async () => {
    process.env.REDETORRENTS_URL = 'https://redetorrents.example/';
    const pages: Record<string, string> = {
      'https://redetorrents.example/index.php?busca=Breaking%20Bad': buscaBB.replaceAll(ORIGIN, 'https://redetorrents.example'),
    };
    const asked: string[] = [];
    const fake = (async (url: string | URL) => {
      const u = String(url); asked.push(u);
      if (pages[u]) return new Response(pages[u]);
      if (u.includes('breaking-bad-2-temporada')) return new Response(postBB2);
      if (u.includes('breaking-bad-1-ate-5')) return new Response('<h1 class="movie-title">Breaking Bad 1 até 5 Temporada</h1>');
      return new Response('nada', { status: 404 });
    }) as typeof fetch;
    const out = await redetorrents.searchWith(bb23, AbortSignal.timeout(2000), fake);
    expect(asked[0]).toBe('https://redetorrents.example/index.php?busca=Breaking%20Bad');
    // duas buscas (a entre aspas dá 404 aqui: uma busca falhar não derruba a outra) + no máximo 5 posts
    expect(asked.filter(u => u.includes('busca=')).length).toBe(2);
    expect(asked.length).toBeLessThanOrEqual(2 + 5);
    expect(rank(out, bb23)).toHaveLength(2);
  });

  it('"&" no título: acha "Deadpool e Wolverine" e o release passa no rank com o título pedido', async () => {
    const q: Query = { type: 'movie', id: 'tt6263850', title: 'Deadpool & Wolverine', year: 2024 };
    const card = `<a class="cover-link" href="${ORIGIN}/deadpool-e-wolverine/"><article class="custom-card" data-title="Deadpool e Wolverine" data-tipo="Filmes"><span class="badge-audio">Dual Áudio</span></article></a>`;
    const post = `<h1 class="movie-title">Deadpool e Wolverine Torrent (2024) Dual Áudio Download</h1><div class="download-row"><div class="download-name">DUAL ÁUDIO 1080P</div><a href="magnet:?xt=urn:btih:${'f'.repeat(40)}&amp;dn=Deadpool.e.Wolverine.2024.1080p">x</a></div>`;
    const fake = (async (url: string | URL) => new Response(String(url).includes('busca=') ? card : post)) as typeof fetch;
    const out = rank(await redetorrents.searchWith(q, AbortSignal.timeout(2000), fake), q);
    expect(out).toHaveLength(1);
    expect(out[0]!.title).toContain('Deadpool e Wolverine');
  });

  it('signal abortado: não abre posts', async () => {
    const ctrl = new AbortController();
    const asked: string[] = [];
    const fake = (async (url: string | URL, init?: RequestInit) => {
      asked.push(String(url));
      ctrl.abort();
      if (init?.signal?.aborted) throw new DOMException('abortado', 'AbortError');
      return new Response(buscaBB);
    }) as typeof fetch;
    await expect(redetorrents.searchWith(bb23, ctrl.signal, fake)).rejects.toThrow();
    expect(asked.every(u => u.includes('busca='))).toBe(true);
  });

  it('403 vira BLOQUEADO (não contorna)', async () => {
    const fake = (async () => new Response('cf', { status: 403 })) as typeof fetch;
    await expect(redetorrents.searchWith(bb23, AbortSignal.timeout(2000), fake)).rejects.toThrow('BLOQUEADO');
  });

  it('é fonte brasileira e tem aquecimento', () => {
    expect(redetorrents.origin).toBe('brasileira');
    expect(typeof redetorrents.warm).toBe('function');
  });
});
