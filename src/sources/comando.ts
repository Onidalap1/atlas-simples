import * as cheerio from 'cheerio';
import type { Query, Release, Source } from '../types.js';
import { normalizeHash } from '../magnet.js';
import { episodeFit, titleMatches } from '../match.js';
import { getText, warmOrigin } from './http.js';

/** O domínio do Comando muda de tempos em tempos; troque por COMANDO_URL sem mexer no código. */
const base = () => (process.env.COMANDO_URL ?? 'https://comando1.com').replace(/\/+$/, '');
const MAX_POSTS = 4;

export interface PostLink { url: string; title: string }

/** Página de busca (WordPress): título e link de cada post. */
export function parseSearch(html: string, origin: string): PostLink[] {
  const $ = cheerio.load(html);
  const out: PostLink[] = [];
  $('.entry-title a, article h2 a').each((_, a) => {
    const href = $(a).attr('href'), title = $(a).text().replace(/\s+/g, ' ').trim();
    if (!href || !title) return;
    try {
      const url = new URL(href, origin);
      if (url.origin === new URL(origin).origin) out.push({ url: url.href, title });
    } catch { /* link inválido */ }
  });
  return [...new Map(out.map(p => [p.url, p])).values()];
}

/** Post: todos os magnets, com o nome do arquivo (dn) que diferencia 720p de 1080p. */
export function parsePost(html: string, post: PostLink): Release[] {
  const $ = cheerio.load(html);
  const out: Release[] = [];
  const seen = new Set<string>();
  $('a[href^="magnet:"]').each((_, a) => {
    const magnet = $(a).attr('href')!;
    const hash = /xt=urn:btih:([a-z\d]{32,40})/i.exec(magnet)?.[1];
    const id = hash ? normalizeHash(hash) : undefined;
    if (!id || seen.has(id)) return; // o primeiro link de cada hash é o que tem o nome do arquivo
    seen.add(id);
    let detail: string | undefined;
    try { detail = new URL(magnet).searchParams.get('dn')?.replace(/^\[[^\]]*comando[^\]]*\]\s*/i, '').trim() || undefined; } catch { /* sem dn */ }
    out.push({ title: post.title, detail, hash: id, magnet, source: 'Comando', origin: 'brasileira' });
  });
  return out;
}

/** Escolhe poucos posts: obra certa, temporada/filme certo. Cada post extra custa uma requisição. */
export function pickPosts(links: PostLink[], q: Query): PostLink[] {
  return links.filter(l => {
    if (!titleMatches(l.title, q.title)) return false;
    const fit = episodeFit(l.title, q);
    if (fit !== 'exact' && fit !== 'pack') return false;
    if (q.type === 'movie' && q.year) {
      const years = [...l.title.matchAll(/\b(19|20)\d{2}\b/g)].map(m => +m[0]);
      if (years.length && !years.includes(q.year)) return false;
    }
    return true;
  }).slice(0, MAX_POSTS);
}

export const comando: Source = {
  id: 'comando',
  origin: 'brasileira',
  types: ['movie', 'series'],
  async search(q, signal) {
    const origin = base();
    const html = await getText(`${origin}/?s=${encodeURIComponent(q.title)}`, signal, 'text/html');
    const posts = pickPosts(parseSearch(html, origin), q);
    const pages = await Promise.allSettled(posts.map(async p => parsePost(await getText(p.url, signal, 'text/html'), p)));
    return pages.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
  },
  warm: signal => warmOrigin(base(), signal),
};
