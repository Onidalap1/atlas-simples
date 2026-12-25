import * as cheerio from 'cheerio';
import type { Query, Release, Source } from '../types.js';
import { normalizeHash } from '../magnet.js';
import { episodeFit, matchesWork, nearYear, normalize } from '../match.js';
import { getText, sourceFetch, warmOrigin } from './http.js';

/**
 * Baixe Torrent (site brasileiro, WordPress com tema próprio). Em 13/11/2026: baixafilmestorrent.org →
 * baixetorrents.net → baixetorrentsv2.net → baixetorrentsv3.net → www.baixetorrent.org (o TorrentFilmesHD,
 * torrentsfilmehds.org, é espelho com os mesmos posts e hashes). O domínio muda: troque por BAIXETORRENT_URL.
 * Cada página tem ~700 KB (CSS embutido); por isso poucos posts.
 */
const base = () => (process.env.BAIXETORRENT_URL ?? 'https://www.baixetorrents3.org').replace(/\/+$/, '');
const MAX_POSTS = 4;
/** O site troca o número do domínio (hd, s8, s3…) e o antigo faz 301: card de outro número é o mesmo site. */
const SAME_SITE = /^https:\/\/www\.baixetorrent(?:hd|s\d{0,2})?\.org$/;

export interface PostLink {
  url: string;
  /** Título do card, em geral o nome em português com o ano de lançamento: "Breaking Bad: A Química do Mal 2ª Temporada (2009)". */
  title: string;
  /** Selo do card (ano de lançamento; o ano no endereço do post é o da publicação, não vale). */
  year?: number;
}

const text = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Busca: `?s=` → `article.movie-card` com título no h3 e ano no selo. */
export function searchUrls(origin: string, q: Query): string[] {
  const terms = [q.title, ...(q.altTitles ?? [])].map(t => text(t.replace(/[:]/g, ' ')));
  return [...new Set(terms.map(t => `${origin}/?s=${encodeURIComponent(t)}`))];
}

export function parseSearch(html: string, origin: string): PostLink[] {
  const $ = cheerio.load(html);
  const host = new URL(origin).origin;
  const seen = new Set<string>(); // mantém o primeiro card de cada post
  const out: PostLink[] = [];
  $('article.movie-card').each((_, card) => {
    const a = $(card).find('.movie-card__title a').first();
    const href = a.attr('href'), title = text(a.text());
    if (!href || !title) return;
    let url: URL;
    try { url = new URL(href, origin); } catch { return; }
    if ((url.origin !== host && !SAME_SITE.test(url.origin)) || seen.has(url.href)) return;
    seen.add(url.href);
    const year = Number(/\b(?:19|20)\d{2}\b/.exec($(card).find('.movie-card__badge').first().text())?.[0]) || undefined;
    out.push({ url: url.href, title, ...(year ? { year } : {}) });
  });
  return out;
}

/**
 * Poucos posts: obra certa (título original ou PT), temporada/filme certo; filme com ano a no máximo 1 do pedido.
 * Episódio exato antes de pacote (o site quase só tem temporada inteira).
 */
export function pickPosts(links: PostLink[], q: Query): PostLink[] {
  const ok = links.flatMap(l => {
    if (!matchesWork(l.title, q)) return [];
    const fit = episodeFit(l.title, q);
    if (fit !== 'exact' && fit !== 'pack') return [];
    if (q.type === 'movie' && q.year && l.year && !nearYear(l.year, q)) return [];
    return [{ l, exact: fit === 'exact' }];
  });
  return ok.sort((a, b) => Number(b.exact) - Number(a.exact)).slice(0, MAX_POSTS).map(x => x.l);
}

/**
 * Rótulo do magnet sem emoji e com "S01/S08" (todas as temporadas) escrito como intervalo "S01-S08",
 * que o `episodeFit` entende; "S01/S08" seria lido como só a 1ª temporada.
 */
function cleanLabel(s: string): string {
  return text(s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ').replace(/:\s*$/, ''))
    .replace(/\bS(\d{1,2})\s*\/\s*S(\d{1,2})\b/gi, 'S$1-S$2');
}

/** Tem letra latina? ("葬送のフリーレン" não tem: anime com o original em japonês, medido na frente L.) */
const latin = (s: string) => /[a-z]/i.test(normalize(s));

export interface Post { original?: string; releases: Release[] }

/**
 * Post: h1 com o nome PT e o ano, "Título original: X", e os magnets em dois moldes:
 * rótulo num h3 antes do link ("S02.1080p | MP4 | 4,99 GB | Dual Áudio:") ou no próprio botão
 * ("🧲 S01/S08.1080p | 74.6 GB | Dual Áudio"). Rótulo vai no `detail` (temporada, resolução e idioma
 * saem dele). O título do release leva o original na frente, para casar sem depender do TMDB.
 * O parágrafo escondido de SEO (font-size: 0) é ignorado.
 */
export function parsePost(html: string, post: Pick<PostLink, 'title'>): Post {
  const $ = cheerio.load(html);
  const h1 = text($('article .article-header h1').first().text()) || post.title;
  const original = text($('.article-original').first().text().replace(/^\s*t[íi]tulo original\s*:?/i, '')) || undefined;
  // Original em japonês (葬送のフリーレン) não ajuda a casar: só o latino vai na frente do nome PT.
  const title = original && latin(original) && !normalize(h1).startsWith(normalize(original)) ? `${original} – ${h1}` : h1;
  const releases: Release[] = [];
  const seen = new Set<string>();
  let heading = '';
  $('.article-content').find('h2, h3, h4, a[href^="magnet:"]').each((_, el) => {
    if ($(el).closest('[style*="font-size: 0"], [style*="font-size:0"]').length) return;
    if (el.tagName !== 'a') { heading = cleanLabel($(el).text()); return; }
    // Desde 07/12 o site manda "urn%3Abtih%3A": sem desfazer, o hash não era lido.
    const magnet = $(el).attr('href')!.replace(/xt=urn%3Abtih%3A/i, 'xt=urn:btih:');
    const raw = /xt=urn:btih:([a-z\d]{32,40})/i.exec(magnet)?.[1];
    const hash = raw ? normalizeHash(raw) : undefined;
    if (!hash || seen.has(hash)) return;
    seen.add(hash);
    const label = cleanLabel($(el).text()) || heading;
    let file: string | undefined;
    try { file = new URL(magnet).searchParams.get('dn')?.trim() || undefined; } catch { /* sem dn */ }
    releases.push({ title, ...(label ? { detail: label } : {}), ...(file ? { file } : {}), hash, magnet, source: 'BaixeTorrent', origin: 'brasileira' });
  });
  return { ...(original ? { original } : {}), releases };
}

/**
 * Obra certa pelo "Título original" do post: igual ao pedido (ou a um título PT), sem palavra a mais.
 * "Stranger Things: Tales from '85" (derivado) não é "Stranger Things", embora comece igual.
 */
export function sameOriginal(original: string | undefined, q: Query): boolean {
  // Sem a linha, ou original sem letra latina (anime: 呪術廻戦), fica o que o card já casou pelo nome PT.
  if (!original || !latin(original)) return true;
  const o = normalize(original).replace(/\s+(?:19|20)\d{2}$/, '');
  return [q.title, ...(q.altTitles ?? [])].some(t => normalize(t) === o);
}

/**
 * Busca pelo título original e por cada título PT, em paralelo, com o mesmo `signal` (prazo total).
 * Uma busca falhar não derruba as outras; todas, sim. Depois abre até 4 posts em paralelo.
 */
async function searchWith(q: Query, signal: AbortSignal, f: typeof fetch = sourceFetch): Promise<Release[]> {
  const origin = base();
  const pages = await Promise.allSettled(searchUrls(origin, q).map(u => getText(u, signal, 'text/html', undefined, f)));
  const ok = pages.flatMap(p => (p.status === 'fulfilled' ? [p.value] : []));
  if (!ok.length) throw (pages[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  const links = ok.flatMap(html => parseSearch(html, origin)).filter(l => !seen.has(l.url) && !!seen.add(l.url));
  const posts = pickPosts(links, q);
  signal.throwIfAborted();
  const opened = await Promise.allSettled(posts.map(async p => parsePost(await getText(p.url, signal, 'text/html', undefined, f), p)));
  return opened.flatMap(r => (r.status === 'fulfilled' && sameOriginal(r.value.original, q) ? r.value.releases : []));
}

export const baixetorrent: Source & { searchWith: typeof searchWith } = {
  id: 'baixetorrent',
  origin: 'brasileira',
  types: ['movie', 'series'],
  animeViaImdb: true,
  search: (q, signal) => searchWith(q, signal),
  searchWith,
  warm: signal => warmOrigin(base(), signal),
};
