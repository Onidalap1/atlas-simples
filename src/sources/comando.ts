import * as cheerio from 'cheerio';
import type { Query, Release, Source } from '../types.js';
import { normalizeHash } from '../magnet.js';
import { episodeFit, matchesWork, yearsOf } from '../match.js';
import { getText, sourceFetch, warmOrigin } from './http.js';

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

// O dn de alguns magnets vem com a entidade HTML ainda escrita ("Os Simpsons 24&ordf; Temporada"): sem decodificar,
// o rank não lê a temporada e o pacote de outra temporada passava (bateria, frente P).
const ENTITIES: Record<string, string> = { ordf: 'ª', ordm: 'º', amp: '&', quot: '"', apos: "'", nbsp: ' ', deg: '°' };
export const decodeEntities = (s: string) =>
  s.replace(/&(#\d{1,5}|#x[0-9a-f]{1,4}|[a-z]{2,6});/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e.toLowerCase()] ?? m);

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
    try { detail = new URL(magnet).searchParams.get('dn')?.replace(/&[#a-z0-9]+;/gi, decodeEntities).replace(/^\[[^\]]*comando[^\]]*\]\s*/i, '').trim() || undefined; } catch { /* sem dn */ }
    out.push({ title: post.title, detail, hash: id, magnet, source: 'Comando', origin: 'brasileira' });
  });
  return out;
}

/** Escolhe poucos posts: obra certa, temporada/filme certo. Cada post extra custa uma requisição. */
export function pickPosts(links: PostLink[], q: Query): PostLink[] {
  return links.filter(l => {
    if (!matchesWork(l.title, q)) return false;
    const fit = episodeFit(l.title, q);
    if (fit !== 'exact' && fit !== 'pack') return false;
    if (q.type === 'movie' && q.year) {
      const years = [...l.title.matchAll(/\b(19|20)\d{2}\b/g)].map(m => +m[0]);
      if (years.length && !years.some(y => yearsOf(q).includes(y))) return false;
    }
    return true;
  }).slice(0, MAX_POSTS);
}

/**
 * Busca pelo título original e, em paralelo, por cada título PT (TMDB): o Comando publica filmes com o nome
 * traduzido ("Batman – O Cavaleiro das Trevas"). Uma busca falhar não derruba as outras; todas, sim.
 * Junta os posts mantendo o primeiro de cada link (a busca pelo original vem antes).
 */
async function searchWith(q: Query, signal: AbortSignal, f: typeof fetch = sourceFetch): Promise<Release[]> {
  const origin = base();
  const terms = [q.title, ...(q.altTitles ?? [])];
  const pages = await Promise.allSettled(terms.map(t => getText(`${origin}/?s=${encodeURIComponent(t)}`, signal, 'text/html', undefined, f)));
  const ok = pages.flatMap(p => (p.status === 'fulfilled' ? [p.value] : []));
  if (!ok.length) throw (pages[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  const links = ok.flatMap(html => parseSearch(html, origin)).filter(l => !seen.has(l.url) && !!seen.add(l.url));
  const posts = pickPosts(links, q);
  signal.throwIfAborted();
  const opened = await Promise.allSettled(posts.map(async p => parsePost(await getText(p.url, signal, 'text/html', undefined, f), p)));
  return opened.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
}

export const comando: Source & { searchWith: typeof searchWith } = {
  id: 'comando',
  origin: 'brasileira',
  types: ['movie', 'series'],
  animeViaImdb: true,
  search: (q, signal) => searchWith(q, signal),
  searchWith,
  warm: signal => warmOrigin(base(), signal),
};
