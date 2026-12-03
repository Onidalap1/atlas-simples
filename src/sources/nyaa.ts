import type { Query, Release, Source } from '../types.js';
import { buildMagnet, normalizeHash } from '../magnet.js';
import * as cheerio from 'cheerio';
import { episodeFit, matchesWork, normalize } from '../match.js';
import { OTHER_WORD, PT_WORD, pageLanguage } from '../language.js';
import { getText, sourceFetch } from './http.js';
import { searchTerms } from './queries.js';

const tag = (item: string, name: string) =>
  new RegExp(String.raw`<${name}>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</${name}>`).exec(item)?.[1]?.trim();
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

// "[POR-BR]" (Erai-raws, lista de legendas) também (frente AQ: a Part 3 do Stone Ocean só tinha esse).
const PT_TAG = /pt[ _-]?br|por[ _-]br|portugu[eê]s|portuguese/i;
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
  // Frente AP: lista MediaInfo "Audios (15): Japanese, AAC2.0 @ 128 kbps │ … │ Portuguese (Brazilian) … Subtitles (36): …"
  // (VARYG, Netflix): longa demais para o rótulo genérico (300 caracteres); lê o bloco inteiro até "Subtitles".
  // Frente AQ: GST escreve com pontilhado ("Audio.........: … Subtitle…: … Brazilian Portuguese").
  const list = /(?<![\p{L}])Audios?\s*(?:\(\d+\))?[\s.…]*:(.{1,3000}?)(?<![\p{L}])Subtitles?\s*(?:\(\d+\))?[\s.…]*:(.{0,3000})/iu.exec(text);
  if (list) {
    const audio = list[1]!, subs = list[2]!.split(/(?<![\p{L}])(?:Chapters?|Video|Notes?)\s*:/iu)[0]!;
    const h = { ...(PT_WORD.test(audio) ? { audioPt: true } : OTHER_WORD.test(audio) ? { audioOther: true } : {}), ...(PT_WORD.test(subs) ? { subPt: true } : {}) };
    return Object.keys(h).length ? { ...h, source: 'page-label' } : undefined;
  }
  const at = text.search(/(?<![\p{L}])(?:Audio|Languages?)\s*:/iu);
  if (at < 0) return undefined;
  const page = pageLanguage(text.slice(at, at + 1500));
  return Object.keys(page).length ? { ...page, source: 'page-label' } : undefined;
}

const MULTI = /multi|dual|dub|\bpor\b|portugu|pt-?br/i;
// Frente AP: "DUAL … (Dual-Audio, Multi-Subs)" é japonês + inglês; "MULTi"/"Multi-Audio"/"Multi-Dub" (Netflix) é que
// costuma trazer PT. "Multi-Subs", "Multiple Subtitle" e "[POR-BR]" de lista de legendas (Erai) não contam.
const MULTI_AUDIO = /\bmulti(?:[ -]?(?:audio|dub))?\b(?![ -]?subs?\b)|dub|portugu|pt-?br/i;
const MAX_VIEWS = 4, EXTRA_MULTI_VIEWS = 2;

/**
 * Candidatos à página: obra e episódio certos e marca de multi/dual no nome. Os 4 mais semeados (como antes) e
 * até 2 a mais de multi-áudio que ficaram de fora (JoJo T6: o ToonsHub DUAL tem 498 seeders, os MULTi 30–62).
 */
export function pickViews(releases: Release[], q: Query): Release[] {
  const ok = releases
    .filter(r => MULTI.test(r.title) && matchesWork(r.title, q) && ['exact', 'pack'].includes(episodeFit(r.title, q)))
    .sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0));
  const top = ok.slice(0, MAX_VIEWS);
  return [...top, ...ok.slice(MAX_VIEWS).filter(r => MULTI_AUDIO.test(r.title)).slice(0, EXTRA_MULTI_VIEWS)];
}

/**
 * Frente AP: anime do Kitsu com `asImdb`: os releases da Netflix (ToonsHub, VARYG, MULTi com PT-BR) usam o nome
 * do IMDb + SxxEyy ("JoJos Bizarre Adventure S06E01"), que a busca "<Kitsu> 01" não acha.
 */
export function imdbTerm(q: Query): string | undefined {
  const imdb = q.asImdb;
  if (q.type !== 'anime' || imdb?.season === undefined || imdb.episode === undefined) return undefined;
  return `${normalize(imdb.title)} S${String(imdb.season).padStart(2, '0')}E${String(imdb.episode).padStart(2, '0')}`;
}

const rssUrl = (term: string) => `https://nyaa.si/?page=rss&f=0&c=1_0&q=${encodeURIComponent(term)}`;

async function searchWith(q: Query, signal: AbortSignal, f: typeof fetch = sourceFetch): Promise<Release[]> {
  // Frente AC: o RSS devolve só 75 por data; dublagens antigas (IceBlue, AnimesTorrent) somem. 2ª consulta: título + Dublado.
  const byImdb = imdbTerm(q);
  // Frente AQ: pacote sem o número do episódio no nome ("[aKraa] … Stone Ocean [Multi-Audio]", Erai "Part 2 - 01 ~ 12
  // [Multiple Subtitle]") não volta com "<título> 08". "<título> Multi" acha MULTi/Multi-Audio/Multiple Subtitle.
  // Junto com o "Dublado" (com "|") não serve: o RSS corta em 75 por data e as dublagens IceBlue somem (medido).
  const urls = [rssUrl(searchTerms(q)[0]!), rssUrl(`${q.title} Dublado`), rssUrl(`${q.title} Multi`), ...(byImdb ? [rssUrl(byImdb)] : [])];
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
