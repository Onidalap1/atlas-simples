import type { Query, Release, Source } from '../types.js';
import { buildMagnet, normalizeHash } from '../magnet.js';
import * as cheerio from 'cheerio';
import { episodeFit, matchesWork } from '../match.js';
import { pageLanguage } from '../language.js';
import { getText, sourceFetch } from './http.js';
import { searchTerms } from './queries.js';

const tag = (item: string, name: string) =>
  new RegExp(String.raw`<${name}>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</${name}>`).exec(item)?.[1]?.trim();
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

const PT_TAG = /pt[ _-]?br|portugu[eê]s|portuguese/i;
const DUB_MARK = /dublad|\bdub(?:bed)?\b|multi[ -]?dub|dual[ -]?audio|[áa]udio|audio|ac3[ -]?pt/i;
/**
 * Frente AC (medido em 14/11): no Nyaa, "[PT-BR]" / "[DUAL][PT-BR]" de WF, FênixFansub, Lelouch… é a LEGENDA
 * (página: "Legenda: Softsub, Idioma: Português Brasileiro"; "Dual" = japonês + inglês). Só conta como áudio
 * com marca de dublagem no nome (Dublado, Dual-Audio, Multi-Dub, AC3-PT).
 */
export function ptTagIsSubtitle(title: string): boolean {
  return PT_TAG.test(title) && !DUB_MARK.test(title);
}

export function parseNyaa(raw: string): Release[] {
  const out: Release[] = [];
  for (const item of raw.split('<item>').slice(1)) {
    const title = tag(item, 'title'), hash = normalizeHash(tag(item, 'nyaa:infoHash') ?? '');
    if (!title || !hash) continue;
    const t = decode(title);
    out.push({ title: t, hash, magnet: buildMagnet(hash, t), source: 'Nyaa', seeders: Number(tag(item, 'nyaa:seeders')) || 0, ...(ptTagIsSubtitle(t) ? { hints: { tagIsSub: true, source: 'name-tag' as const } } : {}) });
  }
  return out;
}

/** Endereço da página de detalhe (`/view/<id>`) de cada item do RSS, na ordem de `parseNyaa`. */
export function viewUrls(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of raw.split('<item>').slice(1)) {
    const hash = normalizeHash(tag(item, 'nyaa:infoHash') ?? ''), id = /<guid[^>]*>[^<]*\/view\/(\d+)/.exec(item)?.[1]; // <guid isPermaLink="true">
    if (hash && id) out[hash] = `https://nyaa.si/view/${id}`;
  }
  return out;
}

/**
 * Frente X: só a descrição de grupos que escrevem "Audio: ... Subtitles: ..." (ToonsHub e afins; 7 de 10 páginas
 * medidas, ~0,5 s cada). Lista de outro formato ("INFOS AUDIO ... FRENCH....") não é lida: sem indício.
 */
export function parseView(html: string): Release['hints'] | undefined {
  const text = cheerio.load(html)('#torrent-description').text().replace(/[*_`]/g, '').replace(/\s+/g, ' ');
  const at = text.search(/(?<![\p{L}])(?:Audio|Languages?)\s*:/iu);
  if (at < 0) return undefined;
  const page = pageLanguage(text.slice(at, at + 1500));
  return Object.keys(page).length ? { ...page, source: 'page-label' } : undefined;
}

const MULTI = /multi|dual|dub|\bpor\b|portugu|pt-?br/i;
const MAX_VIEWS = 4;

/** Candidatos à página: obra e episódio certos e marca de multi/dual no nome, mais semeados primeiro. */
export function pickViews(releases: Release[], q: Query): Release[] {
  return releases
    .filter(r => MULTI.test(r.title) && matchesWork(r.title, q) && ['exact', 'pack'].includes(episodeFit(r.title, q)))
    .sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0))
    .slice(0, MAX_VIEWS);
}

const rssUrl = (term: string) => `https://nyaa.si/?page=rss&f=0&c=1_0&q=${encodeURIComponent(term)}`;

async function searchWith(q: Query, signal: AbortSignal, f: typeof fetch = sourceFetch): Promise<Release[]> {
  // Frente AC: o RSS devolve só 75 por data; dublagens antigas (IceBlue, AnimesTorrent) somem. 2ª consulta: título + Dublado.
  const urls = [rssUrl(searchTerms(q)[0]!), rssUrl(`${q.title} Dublado`)];
  const got = await Promise.allSettled(urls.map(u => getText(u, signal, 'application/rss+xml, application/xml', undefined, f)));
  const ok = got.flatMap(r => (r.status === 'fulfilled' ? [r.value] : []));
  if (!ok.length) throw (got[0] as PromiseRejectedResult).reason;
  const raw = ok.join('');
  const seen = new Set<string>();
  const releases = parseNyaa(raw).filter(r => !seen.has(r.hash) && !!seen.add(r.hash)), views = viewUrls(raw);
  const hints = new Map<string, NonNullable<Release['hints']>>();
  await Promise.allSettled(pickViews(releases, q).map(async r => {
    const v = views[r.hash];
    const h = v ? parseView(await getText(v, signal, 'text/html', undefined, f)) : undefined;
    if (h) hints.set(r.hash, h);
  }));
  return releases.map(r => (hints.has(r.hash) ? { ...r, hints: hints.get(r.hash)! } : r));
}

export const nyaa: Source & { searchWith: typeof searchWith } = {
  id: 'nyaa',
  origin: 'internacional',
  types: ['anime'],
  search: (q, signal) => searchWith(q, signal),
  searchWith,
};
