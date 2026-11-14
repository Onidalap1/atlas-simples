import * as cheerio from 'cheerio';
import type { Query, Release, Source } from '../types.js';
import { normalizeHash } from '../magnet.js';
import { episodeFit, matchesWork, nearYear, titleMatches } from '../match.js';
import { pageLanguage } from '../language.js';
import { getText, sourceFetch, warmOrigin } from './http.js';

/**
 * RedeTorrents (site brasileiro, HTML próprio). Em 13/11/2026: redetorrent.com → 301 → redestorrents.com.
 * O domínio muda; troque por REDETORRENTS_URL sem mexer no código.
 */
const base = () => (process.env.REDETORRENTS_URL ?? 'https://redestorrents.com').replace(/\/+$/, '');
/** Cada post é uma requisição (a busca não traz magnet). */
const MAX_POSTS = 5;

export interface PostLink {
  url: string;
  /** Título do card (data-title), em geral o título em português, às vezes "PT / Original". */
  title: string;
  /** "Filmes", "Séries", "Desenhos", "Jogos"... */
  tipo?: string;
  /** Selo de áudio do card: "Dual Áudio", "Dublado", "Legendado"... */
  audio?: string;
  /** Ano do JSON-LD da página de busca (copyrightYear). */
  year?: number;
}

/** O site escreve "Deadpool e Wolverine" onde o Cinemeta tem "Deadpool & Wolverine". */
const siteTitle = (title: string) => title.replace(/\s*&\s*/g, ' e ');

/**
 * A busca do site é `index.php?busca=` (o `?s=` do WordPress devolve a página inicial). ":" vira espaço.
 * Com 2+ palavras, busca também a frase entre aspas: medido em 13/11/2026, "El Camino" solto não traz
 * o filme na 1ª página e entre aspas traz; já "Breaking Bad" entre aspas volta vazio. Por isso as duas.
 */
export function searchUrls(origin: string, q: Query): string[] {
  const urls: string[] = [];
  // Título original primeiro; depois cada título PT do TMDB ("Batman - O Cavaleiro das Trevas"), com as mesmas duas formas.
  for (const title of [q.title, ...(q.altTitles ?? [])]) {
    const term = siteTitle(title).replace(/[:]/g, ' ').replace(/\s+/g, ' ').trim();
    urls.push(`${origin}/index.php?busca=${encodeURIComponent(term)}`);
    if (term.includes(' ')) urls.push(`${origin}/index.php?busca=${encodeURIComponent(`"${term}"`)}`);
  }
  return [...new Set(urls)];
}

/** Página de busca: um card por post (link, título, tipo, selo de áudio); o ano vem do JSON-LD. */
export function parseSearch(html: string, origin: string): PostLink[] {
  const $ = cheerio.load(html);
  const years = new Map<string, number>();
  $('script[type="application/ld+json"]').each((_, s) => {
    const walk = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      const o = n as Record<string, unknown>;
      const y = Number(o.copyrightYear);
      if (typeof o.url === 'string' && y > 1900 && !years.has(o.url)) years.set(o.url, y);
      Object.values(o).forEach(walk);
    };
    try { walk(JSON.parse($(s).text())); } catch { /* JSON-LD inválido: sem ano */ }
  });
  const out: PostLink[] = [];
  const seen = new Set<string>(); // mantém o primeiro card de cada post
  const host = new URL(origin).origin;
  $('a.cover-link').each((_, a) => {
    const href = $(a).attr('href');
    const card = $(a).find('article.custom-card').first();
    const title = (card.attr('data-title') || ($(a).attr('title') ?? '').replace(/\s+Torrent\s*$/i, '')).replace(/\s+/g, ' ').trim();
    if (!href || !title) return;
    let url: URL;
    try { url = new URL(href, origin); } catch { return; }
    if (url.origin !== host || seen.has(url.href)) return;
    seen.add(url.href);
    const tipo = card.attr('data-tipo')?.trim() || undefined;
    const audio = $(a).find('.badge-audio').first().text().replace(/\s+/g, ' ').trim() || undefined;
    const year = years.get(url.href);
    out.push({ url: url.href, title, ...(tipo ? { tipo } : {}), ...(audio ? { audio } : {}), ...(year ? { year } : {}) });
  });
  return out;
}

const SERIES_TYPES = new Set(['Séries', 'Desenhos', 'Animes']);
const MOVIE_TYPES = new Set(['Filmes', 'Desenhos']);
const onlySubs = (s = '') => /legendad/i.test(s) && !/dublad|dual|nacional/i.test(s);
/** O pedido casa com o card/post? Também na grafia do site ("&" → "e") e pelo título PT (TMDB). */
const sameWork = (text: string, q: Query) => matchesWork(text, q) || titleMatches(text, siteTitle(q.title));
/** O card e o h1 não trazem o ano (vem do JSON-LD): junto ao nome, para o título PT de uma palavra casar com o ano (frente Q). */
const withYear = (title: string, year?: number) => (year && !/\b(?:19|20)\d{2}\b/.test(title) ? `${title} (${year})` : title);

/**
 * Poucos posts: obra certa, temporada/filme certo, tipo certo, e nada só legendado (não traz áudio PT).
 * A ordem do site é mantida (a busca simples antes da frase).
 * Episódio exato antes de pacote. Filme: ano do card a no máximo 1 do pedido (estreia no Brasil atrasa).
 */
export function pickPosts(links: PostLink[], q: Query): PostLink[] {
  const ok = links.flatMap(l => {
    if (!sameWork(withYear(l.title, l.year), q)) return [];
    // O selo de áudio do card manda ("Deadpool Wolverine - Legendado" tem selo Dual Áudio); sem selo, o título.
    if (onlySubs(l.audio ?? l.title)) return [];
    if (l.tipo && !(q.type === 'movie' ? MOVIE_TYPES : SERIES_TYPES).has(l.tipo)) return [];
    const fit = episodeFit(l.title, q);
    // Série/anime sem temporada no card ("Frieren e a Jornada para o Além"): abre por último; o rótulo de cada magnet decide (S01E01).
    const loose = fit === 'unknown' && q.type !== 'movie';
    if (fit !== 'exact' && fit !== 'pack' && !loose) return [];
    if (q.type === 'movie' && q.year && l.year && !nearYear(l.year, q)) return [];
    return [{ l, order: fit === 'exact' ? 0 : fit === 'pack' ? 1 : 2 }];
  });
  return ok.sort((a, b) => a.order - b.order).slice(0, MAX_POSTS).map(x => x.l);
}

const UNITS: Record<string, number> = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
const LANG_WORD = /\b(?:dual[\s-]*[áa]udio|dual|dublad[oa]s?|legendad[oa]s?|nacional)\b/i;
const LANG_WORDS = new RegExp(LANG_WORD.source, 'gi');
const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/\s+([)\]])/g, '$1').replace(/^[\s\-–|·/]+|[\s\-–|·/]+$/g, '').trim();

/** Nome do arquivo sem propaganda de site: "[WWW.BLUDV.TV]", "Acesse o ORIGINAL ...", "BAIXARAPIDO.COM-". */
function cleanDn(dn: string): string {
  return tidy(dn
    .replace(/\[[^\]]*\.(?:tv|com|net|org|me|to|vip|biz)\b[^\]]*\]/gi, ' ')
    .replace(/acesse\s+o\s+original\s+\S+/gi, ' ')
    .replace(/\b(?:www\.)?[a-z0-9-]+\.(?:com|tv|net|org|vip|biz)\b[-.]*/gi, ' '));
}

/**
 * Post: cada linha "download-row" tem um rótulo (temporada, idioma, resolução, tamanho) e um magnet.
 * Um post pode juntar várias temporadas (o de "2ª Temporada" traz da 1ª à 5ª): rótulo + dn vão no
 * `detail`, e o rank descarta o que for de outra temporada. Se o rótulo diz o idioma, ele manda
 * (um "Legendado" num post "Dual Áudio" não vira PT); senão vale o título do post.
 */
export function parsePost(html: string, post: Pick<PostLink, 'url' | 'title'>): Release[] {
  const $ = cheerio.load(html);
  const h1 = $('h1.movie-title').first().text().replace(/\s+/g, ' ').trim() || post.title;
  const bareTitle = tidy(h1.replace(/\b(?:torrent|download)\b/gi, ' '));
  // Frente X: o cartão "Idioma / Áudio" da página (12 de 12 posts medidos); a página já está aberta, custo 0.
  const card = $('main, article, body').first().text().replace(/\s+/g, ' ');
  const at = card.search(/Idioma\s*\/\s*[ÁA]udio/i);
  const page = at >= 0 ? pageLanguage(card.slice(at, at + 400)) : {};
  const hints: Release['hints'] | undefined = Object.keys(page).length ? { ...page, source: 'page-label' } : undefined;
  const out: Release[] = [];
  const seen = new Set<string>(); // o primeiro link de cada hash é o que tem o rótulo
  $('a[href^="magnet:"]').each((_, a) => {
    const magnet = $(a).attr('href')!;
    const raw = /xt=urn:btih:([a-z\d]{32,40})/i.exec(magnet)?.[1];
    const hash = raw ? normalizeHash(raw) : undefined;
    if (!hash || seen.has(hash)) return;
    seen.add(hash);
    const rawLabel = $(a).closest('.download-row').find('.download-name').first().text().replace(/\s+/g, ' ').trim();
    const sizeM = /\/?\s*([\d.,]+)\s*(kb|mb|gb|tb)\b/i.exec(rawLabel);
    const sizeBytes = sizeM ? Math.round(+sizeM[1]!.replace(',', '.') * UNITS[sizeM[2]!.toLowerCase()]!) : undefined;
    const label = tidy(rawLabel.replace(sizeM?.[0] ?? '\u0000', ' ').replace(/\b(?:download|torrent|baixar)\b/gi, ' '));
    let dn: string | undefined;
    try { dn = new URL(magnet).searchParams.get('dn') ?? undefined; } catch { /* sem dn */ }
    const file = dn ? cleanDn(dn) : '';
    const detail = [label, file].filter(Boolean).join(' · ') || undefined;
    const title = LANG_WORD.test(label) ? tidy(bareTitle.replace(LANG_WORDS, ' ')) : bareTitle;
    out.push({ title, ...(detail ? { detail } : {}), ...(file ? { file } : {}), hash, magnet, source: 'RedeTorrents', origin: 'brasileira', ...(sizeBytes ? { sizeBytes } : {}), ...(hints ? { hints } : {}) });
  });
  return out;
}

/**
 * Duas buscas em paralelo (termo e frase) → junta (a simples primeiro) → até 5 posts em paralelo,
 * tudo com o mesmo `signal` (prazo total da busca). Uma busca falhar não derruba a outra; as duas, sim.
 * Título com "&": o release achado pela grafia do site leva o título pedido na frente, para o rank casar.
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
  const opened = await Promise.allSettled(posts.map(async p => parsePost(await getText(p.url, signal, 'text/html', undefined, f), p)
    .map(r => (q.type === 'movie' ? { ...r, title: withYear(r.title, p.year) } : r))));
  return opened.flatMap(r => (r.status === 'fulfilled' ? r.value : []))
    .map(r => (matchesWork(r.title, q) || !sameWork(r.title, q) ? r : { ...r, title: `${q.title} – ${r.title}` }));
}

export const redetorrents: Source & { searchWith: typeof searchWith } = {
  id: 'redetorrents',
  origin: 'brasileira',
  types: ['movie', 'series'],
  animeViaImdb: true,
  search: (q, signal) => searchWith(q, signal),
  searchWith,
  warm: signal => warmOrigin(base(), signal),
};
