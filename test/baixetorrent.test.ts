import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { baixetorrent, parsePost, parseSearch, pickPosts, sameOriginal, searchUrls } from '../src/sources/baixetorrent.js';
import { rank, rankAll } from '../src/rank.js';
import { toStream } from '../src/format.js';
import type { Query } from '../src/types.js';

// Fixtures: trecho <main> das páginas reais de 13/11/2026 (sem o CSS embutido de ~670 KB).
const ORIGIN = 'https://www.baixetorrent.org';
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const buscaBB = fixture('baixetorrent-busca-breaking-bad.html');
const buscaST = fixture('baixetorrent-busca-stranger-things.html');
const postBB2 = fixture('baixetorrent-post-breaking-bad-2.html');
const postGoT = fixture('baixetorrent-post-game-of-thrones.html');
const postCamino = fixture('baixetorrent-post-el-camino.html');
const postST4 = fixture('baixetorrent-post-stranger-things-4.html');
const postST85 = fixture('baixetorrent-post-stranger-things-85.html');

const bb23: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
const got12: Query = { type: 'series', id: 'tt0944947', title: 'Game of Thrones', season: 1, episode: 2 };
const st41: Query = { type: 'series', id: 'tt4574334', title: 'Stranger Things', season: 4, episode: 1 };
const camino: Query = { type: 'movie', id: 'tt9243946', title: 'El Camino: A Breaking Bad Movie', year: 2019, altTitles: ['El Camino: A Breaking Bad Film'] };
const HEX40 = /^[0-9a-f]{40}$/;

describe('Baixe Torrent: busca', () => {
  it('lê título e ano do selo de cada card; o ano do endereço (publicação) não vale', () => {
    const links = parseSearch(buscaBB, ORIGIN);
    expect(links).toHaveLength(7);
    const s2 = links.find(l => l.url.includes('2a-temporada'))!;
    expect(s2).toEqual({ url: `${ORIGIN}/breaking-bad-a-quimica-do-mal-2a-temporada-2025/`, title: 'Breaking Bad: A Química do Mal 2ª Temporada (2009)', year: 2009 });
  });
  it('ignora card de outro domínio e repetido', () => {
    const extra = `<article class="movie-card"><h3 class="movie-card__title"><a href="https://outro.com/x/">Breaking Bad 2ª Temporada (2009)</a></h3></article>`;
    const again = parseSearch(buscaBB.replace('</body>', `${extra}</body>`) + buscaBB, ORIGIN);
    expect(again.map(l => l.url)).toEqual(parseSearch(buscaBB, ORIGIN).map(l => l.url));
  });
  it('busca ?s= pelo título original e por cada título PT, ":" vira espaço', () => {
    expect(searchUrls(ORIGIN, camino)).toEqual([
      `${ORIGIN}/?s=El%20Camino%20A%20Breaking%20Bad%20Movie`,
      `${ORIGIN}/?s=El%20Camino%20A%20Breaking%20Bad%20Film`,
    ]);
  });
});

describe('Baixe Torrent: escolha dos posts', () => {
  it('série 2x3: só o post da 2ª temporada', () => {
    expect(pickPosts(parseSearch(buscaBB, ORIGIN), bb23).map(l => l.url)).toEqual([`${ORIGIN}/breaking-bad-a-quimica-do-mal-2a-temporada-2025/`]);
  });
  it('filme: sem marca de temporada e ano perto do pedido (o card só casa pelo título PT)', () => {
    const links = parseSearch(buscaBB, ORIGIN);
    expect(pickPosts(links, camino).map(l => l.url)).toEqual([`${ORIGIN}/el-camino-a-breaking-bad-film-2025/`]);
    expect(pickPosts(links, { ...camino, year: 2009 })).toEqual([]);
  });
  it('Stranger Things 4: abre a 4ª temporada; o derivado "Histórias de 85" só entra na temporada dele', () => {
    const links = parseSearch(buscaST, ORIGIN);
    expect(pickPosts(links, st41).map(l => l.url)).toEqual([`${ORIGIN}/stranger-things-4a-temporada-2022/`]);
    // na 1ª temporada o card do derivado casa pelo começo do nome; quem tira é o "Título original" do post
    expect(pickPosts(links, { ...st41, season: 1 }).some(l => l.url.includes('historias-de-85'))).toBe(true);
  });
});

describe('Baixe Torrent: post', () => {
  it('rótulo no h3 antes do link: temporada, resolução, tamanho e "Dual Áudio" no detail', () => {
    const { original, releases } = parsePost(postBB2, { title: 'x' });
    expect(original).toBe('Breaking Bad');
    expect(releases).toHaveLength(2);
    expect(releases[0]).toMatchObject({ title: 'Breaking Bad: A Química do Mal 2ª Temporada (2009)', detail: 'S02.1080p | MP4 | 4,99 GB | Dual Áudio', hash: 'f32eb77f755f0d349271a74e930b1cc4bb37bb49', source: 'BaixeTorrent', origin: 'brasileira' });
  });
  it('rótulo no botão, hash em base32 vira hex, "S01/S08" vira intervalo, parágrafo de SEO escondido fica de fora', () => {
    const { releases } = parsePost(postGoT, { title: 'x' });
    expect(releases).toHaveLength(6);
    expect(releases.every(r => HEX40.test(r.hash))).toBe(true);
    expect(releases[0]).toMatchObject({ hash: '00f32a20b6afa030a403a8659621bdb05cba5cfd', detail: 'S01-S08.1080p | 74.6 GB | Dual Áudio' });
    expect(releases.some(r => /a fim de|grátis/i.test(r.detail ?? ''))).toBe(false);
  });
  it('título PT diferente do original: o original vai na frente (casa sem o TMDB)', () => {
    const { original, releases } = parsePost(postCamino, { title: 'x' });
    expect(original).toBe('El Camino: A Breaking Bad Movie');
    expect(releases[0]!.title).toBe('El Camino: A Breaking Bad Movie – El Camino: A Breaking Bad Film (2019)');
    expect(rank(releases, { ...camino, altTitles: undefined })).toHaveLength(1);
  });
  it('derivado com o mesmo começo de nome não é a obra pedida', () => {
    const { original } = parsePost(postST85, { title: 'x' });
    expect(original).toBe('Stranger Things: Tales from ’85');
    expect(sameOriginal(original, st41)).toBe(false);
    expect(sameOriginal('Stranger Things', st41)).toBe(true);
    expect(sameOriginal(undefined, st41)).toBe(true);
  });
});

describe('Baixe Torrent: rank e saída', () => {
  it('BB 2x3: os 2 pacotes da 2ª temporada, áudio PT, infoHash 40 hex', () => {
    const out = rank(parsePost(postBB2, { title: 'x' }).releases, bb23);
    expect(out).toHaveLength(2);
    expect(out.every(c => c.audioPt && c.pack && c.resolution === '1080p')).toBe(true);
    const s = toStream(out[0]!) as Record<string, unknown>;
    expect(s.infoHash).toMatch(HEX40);
    expect(s.url).toBeUndefined();
  });
  it('GoT: pacote 1ª–8ª serve para a 1ª e para a 8ª; nenhuma temporada fora do intervalo', () => {
    const rel = parsePost(postGoT, { title: 'x' }).releases;
    expect(rankAll(rel, got12)).toHaveLength(6);
    expect(rankAll(rel, { ...got12, season: 8 })).toHaveLength(6);
    // Frente W (👤 14/11, "6 versões em 1080 da mesma fonte"): mesmo grupo = no máximo 2.
    expect(rank(rel, got12)).toHaveLength(2);
    expect(rank(rel, { ...got12, season: 9 })).toHaveLength(0);
  });
  it('ST 4x1: Parte 1 como pacote da 4ª; a Parte 2 não tem o ep 1 (frente P: a lista real do TorBox é E08–E09)', () => {
    const out = rank(parsePost(postST4, { title: 'x' }).releases, st41);
    expect(out.map(c => c.detail)).toEqual(['S04.1080p | Parte_01 | Dual Áudio']);
  });
  it('rótulo "Legendado" não vira áudio PT: fica como legenda, abaixo do dublado (frente W)', () => {
    const html = postBB2.replace('S02.1080p | MP4 | 4,99 GB | Dual Áudio', 'S02.1080p | MP4 | 4,99 GB | Legendado');
    expect(rank(parsePost(html, { title: 'x' }).releases, bb23).map(c => c.audioPt)).toEqual([true, false]);
  });
});

describe('Baixe Torrent: busca completa (fetch simulado)', () => {
  afterEach(() => { delete process.env.BAIXETORRENT_URL; });

  it('usa BAIXETORRENT_URL, abre só os posts escolhidos', async () => {
    process.env.BAIXETORRENT_URL = 'https://baixe.example/';
    const asked: string[] = [];
    const fake = (async (url: string | URL) => {
      const u = String(url); asked.push(u);
      return new Response(u.includes('?s=') ? buscaBB.replaceAll(ORIGIN, 'https://baixe.example') : postBB2);
    }) as typeof fetch;
    const out = await baixetorrent.searchWith(bb23, AbortSignal.timeout(2000), fake);
    expect(asked).toEqual(['https://baixe.example/?s=Breaking%20Bad', 'https://baixe.example/breaking-bad-a-quimica-do-mal-2a-temporada-2025/']);
    expect(rank(out, bb23)).toHaveLength(2);
  });

  it('post de derivado ("Título original" diferente) fica de fora', async () => {
    const fake = (async (url: string | URL) => new Response(String(url).includes('?s=') ? buscaST : postST85)) as typeof fetch;
    expect(await baixetorrent.searchWith({ ...st41, season: 1 }, AbortSignal.timeout(2000), fake)).toEqual([]);
  });

  it('uma busca falhar não derruba a outra; todas falharem lança', async () => {
    process.env.BAIXETORRENT_URL = ORIGIN; // as fixtures de 13/11 têm os links no domínio antigo
    const half = (async (url: string | URL) => {
      const u = String(url);
      if (u.includes('Movie')) return new Response('x', { status: 500 });
      return new Response(u.includes('?s=') ? buscaBB : postCamino);
    }) as typeof fetch;
    expect(rank(await baixetorrent.searchWith(camino, AbortSignal.timeout(2000), half), camino)).toHaveLength(1);
    const none = (async () => new Response('x', { status: 500 })) as typeof fetch;
    await expect(baixetorrent.searchWith(camino, AbortSignal.timeout(2000), none)).rejects.toThrow('HTTP_500');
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
    await expect(baixetorrent.searchWith(bb23, ctrl.signal, fake)).rejects.toThrow();
    expect(asked.every(u => u.includes('?s='))).toBe(true);
  });

  it('403 vira BLOQUEADO (não contorna)', async () => {
    const fake = (async () => new Response('cf', { status: 403 })) as typeof fetch;
    await expect(baixetorrent.searchWith(bb23, AbortSignal.timeout(2000), fake)).rejects.toThrow('BLOQUEADO');
  });

  it('é fonte brasileira de filmes e séries, com aquecimento', () => {
    expect(baixetorrent.origin).toBe('brasileira');
    expect(baixetorrent.types).toEqual(['movie', 'series']);
    expect(typeof baixetorrent.warm).toBe('function');
  });
});

describe('Baixe Torrent: domínio novo e magnet codificado (07/12, R.J. Decker)', () => {
  // Trecho com o molde do site em 07/12 (magnet "urn%3Abtih%3A"). 17/12: o domínio mudou de novo, baixetorrenthd.org → baixetorrents8.org
  // (o antigo redireciona, mas o card de outro domínio é descartado: a fonte devolvia 0 em tudo). O padrão agora é o novo.
  const NOVO = 'https://www.baixetorrents3.org';
  const post = `${NOVO}/r-j-decker-investigador-privado-1a-temporada-2026/`;
  const busca = `<article class="movie-card"><h3 class="movie-card__title"><a href="${post}">R.J. Decker: Investigador Privado 1ª Temporada (2026)</a></h3></article>`;
  const pagina = `<article><div class="article-header"><h1>R.J. Decker: Investigador Privado 1ª Temporada (2026)</h1></div>
    <p class="article-original">Título original: R.J. Decker</p><div class="article-content">
    <a href="magnet:?xt=urn%3Abtih%3A${'7ab5'.repeat(10)}&amp;tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337">🧲 S01.1080p | 16.21 GB | Dual Áudio</a></div></article>`;
  const q: Query = { type: 'series', id: 'tt37063558', title: 'R.J. Decker', year: 2026, season: 1, episode: 1 };

  it('acha o post no domínio novo e lê o magnet codificado', async () => {
    const f = (async (u: any) => new Response(String(u) === post ? pagina : busca)) as typeof fetch;
    const r = await baixetorrent.searchWith(q, AbortSignal.timeout(2000), f);
    expect(r).toHaveLength(1);
    expect(r[0]!.hash).toBe('7ab5'.repeat(10));
    expect(r[0]!.magnet).toMatch(/^magnet:\?xt=urn:btih:/);
    expect(r[0]!.detail).toContain('Dual Áudio');
  });
});

describe('Baixe Torrent: troca de domínio não deixa a fonte muda (25/12)', () => {
  // 3ª troca em um mês (.org → hd → s8 → s3): o 301 leva à página nova, cujos cards apontam para o domínio novo.
  const card = (host: string) => `<article class="movie-card"><h3 class="movie-card__title"><a href="https://${host}/x-1a-temporada/">X 1ª Temporada (2026)</a></h3></article>`;
  it('aceita cards de um número novo do mesmo site; recusa outro site', () => {
    const base = 'https://www.baixetorrents3.org';
    expect(parseSearch(card('www.baixetorrents12.org'), base)).toHaveLength(1);
    expect(parseSearch(card('www.baixetorrenthd.org'), base)).toHaveLength(1);
    expect(parseSearch(card('baixetorrents.example.com'), base)).toHaveLength(0);
    expect(parseSearch(card('www.baixetorrents3.org.evil.net'), base)).toHaveLength(0);
    expect(parseSearch(card('outro.example'), base)).toHaveLength(0);
  });
});
