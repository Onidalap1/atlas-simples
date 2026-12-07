import * as cheerio from 'cheerio';
import type { Query, Release, Source } from '../types.js';
import { normalizeHash } from '../magnet.js';
import { episodeFit, matchesWork, yearsOf } from '../match.js';
import { pageLanguage } from '../language.js';
import { getText, SourceError, sourceFetch, warmOrigin } from './http.js';

/** O domínio do Comando muda de tempos em tempos; troque por COMANDO_URL sem mexer no código. */
const base = () => (process.env.COMANDO_URL ?? 'https://comando1.com').replace(/\/+$/, '');
const MAX_POSTS = 4;

export interface PostLink { url: string; title: string }

/** Página de busca (WordPress): título e link de cada post. */
export function parseSearch(html: string, origin: string): PostLink[] {
  const $ = cheerio.load(html);
  const out: PostLink[] = [];
  $('.entry-title a, article h2 a, .post .title a').each((_, a) => {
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
export function parsePost(html: string, post: PostLink, source = 'Comando'): Release[] {
  const $ = cheerio.load(html);
  const out: Release[] = [];
  const seen = new Set<string>();
  // Frente X: o bloco "Informações" do post diz Idioma/Legenda; já está no HTML em mãos (custo zero).
  $('script,style,noscript').remove();
  const all = $.root().text(), at = all.search(/INFORMA[ÇC]/i);
  const page = at >= 0 ? pageLanguage(all.slice(at, at + 900)) : {}; // só o primeiro bloco: o resto da página tem outros posts
  const hints: Release['hints'] | undefined = Object.keys(page).length ? { ...page, source: 'page-label' } : undefined;
  $('a[href^="magnet:"]').each((_, a) => {
    const magnet = $(a).attr('href')!;
    const hash = /xt=urn:btih:([a-z\d]{32,40})/i.exec(magnet)?.[1];
    const id = hash ? normalizeHash(hash) : undefined;
    if (!id || seen.has(id)) return; // o primeiro link de cada hash é o que tem o nome do arquivo
    seen.add(id);
    let detail: string | undefined;
    try { detail = new URL(magnet).searchParams.get('dn')?.replace(/&[#a-z0-9]+;/gi, decodeEntities).replace(/^\[[^\]]*(?:comando|torrentdosfilmes|bludv)[^\]]*\]\s*/i, '').trim() || undefined; } catch { /* sem dn */ }
    out.push({ title: post.title, detail, hash: id, magnet, source, origin: 'brasileira', ...(hints ? { hints } : {}) });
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

/** Post vindo da API REST: link, título e o HTML do conteúdo (onde ficam os magnets). */
export interface RestPost extends PostLink { content: string }

/**
 * Resposta de `/wp-json/wp/v2/posts`: só posts do próprio domínio, título com entidades decodificadas
 * (a API manda "&#8211;"; a busca HTML já vinha decodificada). Não é a lista esperada? Lança e o chamador volta ao HTML.
 */
export function parseRest(json: string, origin: string): RestPost[] {
  const data = JSON.parse(json) as unknown;
  if (!Array.isArray(data)) throw new SourceError('API_INVALIDA');
  const host = new URL(origin).origin;
  const out: RestPost[] = [];
  for (const item of data as { link?: unknown; title?: { rendered?: unknown }; content?: { rendered?: unknown } }[]) {
    const link = item?.link, title = item?.title?.rendered, content = item?.content?.rendered;
    if (typeof link !== 'string' || typeof title !== 'string') continue;
    try {
      const url = new URL(link, origin);
      if (url.origin !== host) continue;
      const text = cheerio.load(`<p>${title}</p>`)('p').text().replace(/\s+/g, ' ').trim();
      if (text) out.push({ url: url.href, title: text, content: typeof content === 'string' ? content : '' });
    } catch { /* link inválido */ }
  }
  return out;
}

// Frente S: a API REST pública do WordPress, ordenada por relevância e com 12 por página, devolve a mesma lista
// da busca HTML e já traz o conteúdo dos posts: uma etapa em vez de duas (medido: busca ~2,3 s + posts ~1,2 s).
// Se a API não responder com a lista (404, desligada, HTML no lugar), a fonte volta à busca HTML por 30 min.
const PER_PAGE = 12;
const REST_OFF_MS = 30 * 60_000;
const restOff = new Map<string, number>(); // por origem (Comando e Torrent dos Filmes são sites diferentes)
/** Testes: esquece que a API estava fora. */
export function resetComandoRest() { restOff.clear(); }

async function viaRest(origin: string, term: string, signal: AbortSignal, f: typeof fetch): Promise<RestPost[] | undefined> {
  if ((restOff.get(origin) ?? 0) > Date.now()) return undefined;
  const url = `${origin}/wp-json/wp/v2/posts?search=${encodeURIComponent(term)}&orderby=relevance&per_page=${PER_PAGE}&_fields=link,title,content`;
  try {
    return parseRest(await getText(url, signal, 'application/json', undefined, f), origin);
  } catch (error) {
    if (signal.aborted || !(error instanceof SourceError || error instanceof SyntaxError)) throw error;
    restOff.set(origin, Date.now() + REST_OFF_MS); // 404, 403 só da API, JSON quebrado: o caminho de sempre (HTML)
    return undefined;
  }
}

async function searchTerm(origin: string, term: string, signal: AbortSignal, f: typeof fetch): Promise<(PostLink & { content?: string })[]> {
  const rest = await viaRest(origin, term, signal, f);
  if (rest) return rest;
  return parseSearch(await getText(`${origin}/?s=${encodeURIComponent(term)}`, signal, 'text/html', undefined, f), origin);
}

/**
 * Busca pelo título original e, em paralelo, por cada título PT (TMDB): o Comando publica filmes com o nome
 * traduzido ("Batman – O Cavaleiro das Trevas"). Uma busca falhar não derruba as outras; todas, sim.
 * Junta os posts mantendo o primeiro de cada link (a busca pelo original vem antes). O post que veio pela API
 * com magnet no conteúdo não é aberto; sem magnet (ou pela busca HTML), abre a página como antes.
 */
interface WpSite { id: string; label: string; base: () => string; types: Query['type'][]; animeViaImdb?: boolean }

async function searchSite(site: WpSite, q: Query, signal: AbortSignal, f: typeof fetch = sourceFetch): Promise<Release[]> {
  const origin = site.base();
  const terms = [q.title, ...(q.altTitles ?? [])];
  const pages = await Promise.allSettled(terms.map(t => searchTerm(origin, t, signal, f)));
  const ok = pages.flatMap(p => (p.status === 'fulfilled' ? [p.value] : []));
  if (!ok.length) throw (pages[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  const links = ok.flat().filter(l => !seen.has(l.url) && !!seen.add(l.url));
  const posts = pickPosts(links, q) as (PostLink & { content?: string })[];
  signal.throwIfAborted();
  const opened = await Promise.allSettled(posts.map(async p => {
    const inline = p.content && /href=["']magnet:/i.test(p.content) ? parsePost(p.content, p, site.label) : [];
    return inline.length ? inline : parsePost(await getText(p.url, signal, 'text/html', undefined, f), { url: p.url, title: p.title }, site.label);
  }));
  return opened.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
}

/** Fonte WordPress no molde do Comando (API REST + magnets no conteúdo do post). */
function wordpressSource(site: WpSite): Source & { searchWith: (q: Query, signal: AbortSignal, f?: typeof fetch) => Promise<Release[]> } {
  const searchWith = (q: Query, signal: AbortSignal, f?: typeof fetch) => searchSite(site, q, signal, f);
  return {
    id: site.id, origin: 'brasileira', types: site.types, ...(site.animeViaImdb ? { animeViaImdb: true } : {}),
    search: (q, signal) => searchWith(q, signal), searchWith,
    warm: signal => warmOrigin(site.base(), signal),
  };
}

/**
 * Busca pelo título original e, em paralelo, por cada título PT (TMDB): o Comando publica filmes com o nome
 * traduzido ("Batman – O Cavaleiro das Trevas"). Uma busca falhar não derruba as outras; todas, sim.
 * Junta os posts mantendo o primeiro de cada link (a busca pelo original vem antes). O post que veio pela API
 * com magnet no conteúdo não é aberto; sem magnet (ou pela busca HTML), abre a página como antes.
 */
export const comando = wordpressSource({ id: 'comando', label: 'Comando', base, types: ['movie', 'series'], animeViaImdb: true });

/**
 * Torrent dos Filmes (frente AM; medição em docs/MEDICAO-FONTES-BR-AE.md): mesmo WordPress do Comando
 * (API REST com magnet no conteúdo, bloco »INFORMAÇÕES«). Só filme. O domínio muda: TDF_URL.
 */
const tdfBase = () => (process.env.TDF_URL ?? 'https://torrentdosfilmes-v2.xyz').replace(/\/+$/, '');
export const torrentdosfilmes = wordpressSource({ id: 'torrentdosfilmes', label: 'Torrent dos Filmes', base: tdfBase, types: ['movie'] });

/**
 * BluDV (07/12): o endereço antigo (`bludvfilmes2.xyz`, com desafio do Cloudflare em 13/11) redireciona para
 * `bludv2.com`, que responde a GET simples. Mesmo WordPress. Se o desafio voltar: 403 = BLOQUEADO, não contornar.
 */
const bludvBase = () => (process.env.BLUDV_URL ?? 'https://bludv2.com').replace(/\/+$/, '');
export const bludv = wordpressSource({ id: 'bludv', label: 'BluDV', base: bludvBase, types: ['movie', 'series'], animeViaImdb: true });
