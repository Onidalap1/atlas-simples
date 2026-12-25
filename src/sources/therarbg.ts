import * as cheerio from 'cheerio';
import type { Query, Release, Source } from '../types.js';
import { normalizeHash } from '../magnet.js';
import { acceptsSubPt, episodeFit, normalize, matchesWork, yearsOf } from '../match.js';
import { searchTerms } from './queries.js';
import { SourceError, getText, sourceFetch } from './http.js';

const ORIGIN = 'https://therarbg.com';
/** Cada detalhe é uma requisição (a busca não traz magnet). */
const MAX_DETAILS = 4;
const UNMARKED_DETAILS = 3;

export interface Listing { url: string; title: string; sizeBytes?: number; seeders?: number }

const UNITS: Record<string, number> = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };
function parseSize(text: string): number | undefined {
  const m = /([\d.]+)\s*([kmgt]i?b)/i.exec(text);
  return m ? Math.round(+m[1]! * UNITS[m[2]!.toLowerCase().replace('i', '')]!) : undefined;
}
const intOf = (text: string) => { const m = /\d+/.exec(text.replace(/[.,](?=\d{3})/g, '')); return m ? +m[0] : undefined; };

/** Página de busca: um link /post-detail por linha, com tamanho e seeders. Mantém o primeiro de cada link. */
export function parseSearch(html: string, origin = ORIGIN): Listing[] {
  const $ = cheerio.load(html);
  const out: Listing[] = [];
  const seen = new Set<string>();
  $('tr.list-entry').each((_, tr) => {
    const a = $(tr).find('td.n a[href*="/post-detail/"]').first();
    const href = a.attr('href');
    const title = (a.attr('title') || a.text()).replace(/\s+/g, ' ').trim();
    if (!href || !title) return;
    let url: URL;
    try { url = new URL(href, origin); } catch { return; }
    if (url.origin !== new URL(origin).origin || seen.has(url.href)) return;
    seen.add(url.href);
    out.push({ url: url.href, title, sizeBytes: parseSize($(tr).find('td.s').text()), seeders: intOf($(tr).find('td.se').text()) });
  });
  return out;
}

const PT_AUDIO = /\b(?:por|portuguese|portugu[eê]s|pt[ -]?br|ptbr|pt|brazilian)\b/i;
// Cabeçalho de seção do MediaInfo/Verifile: "Audio", "Audio #2", "  Audio:", "Text #1", "Video".
const HEADER = /^(audio|video|text|subtitles?|subtitle\(s\)|general|menu|chapters?)(?:\s*#\s*\d+)?\s*:?$/i;
const INLINE_SUBS = /^(?:subtitles?|subtitle\(s\)|text)\s*:\s*(.+)$/i;
const INLINE_AUDIO = /^audio\s*:\s*(.+)$/i;

/**
 * Lê as trilhas do bloco MediaInfo/Verifile da descrição.
 * POR/Portuguese (com ou sem Brazil) DENTRO da seção Audio = áudio PT; nas legendas = legenda PT.
 * Fora dessas seções (nome do arquivo, sinopse) não conta. Spanish/Latin America não é português.
 */
export function parseMediaInfo(text: string): { audioPt: boolean; subPt: boolean } {
  let audioPt = false, subPt = false;
  let section: 'audio' | 'sub' | 'other' | undefined;
  for (const raw of text.replace(/\[\/?[a-z]+\]/gi, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { section = undefined; continue; }
    const header = HEADER.exec(line);
    if (header) {
      const h = header[1]!.toLowerCase();
      section = h === 'audio' ? 'audio' : h.startsWith('sub') || h === 'text' ? 'sub' : 'other';
      continue;
    }
    const subs = INLINE_SUBS.exec(line);
    if (subs) { if (PT_AUDIO.test(subs[1]!)) subPt = true; section = undefined; continue; }
    const audio = INLINE_AUDIO.exec(line);
    if (audio) { if (PT_AUDIO.test(audio[1]!)) audioPt = true; continue; }
    if (!section || section === 'other') continue;
    // "Track 8 : AAC / stereo / 192 kb/s / POR / Brazil", "Language : Portuguese", "Format: AAC | ... | PT-BR"
    const value = line.includes(':') ? line.slice(line.indexOf(':') + 1) : line;
    if (PT_AUDIO.test(value)) { if (section === 'audio') audioPt = true; else subPt = true; }
  }
  return { audioPt, subPt };
}

/** Página de detalhe: nome (h1), magnet, tamanho, seeders e o indício do MediaInfo. */
export function parseDetail(html: string): Release | undefined {
  const $ = cheerio.load(html);
  const magnet = $('a[href^="magnet:"]').first().attr('href');
  const hash = magnet ? normalizeHash(/xt=urn:btih:([a-z\d]{32,40})/i.exec(magnet)?.[1] ?? '') : undefined;
  const title = $('h1').first().text().replace(/\s+/g, ' ').trim();
  if (!magnet || !hash || !title) return undefined;
  const dd = (label: string) => $('dt').filter((_, el) => $(el).text().trim() === label).first().next('dd').text();
  const lang = parseMediaInfo($('.desc').first().text());
  const release: Release = { title, hash, magnet, source: 'TheRARBG', origin: 'internacional', sizeBytes: parseSize(dd('Size')), seeders: intOf(/(\d[\d,.]*)\s*seeders/i.exec(dd('Peers'))?.[1] ?? '') };
  if (lang.audioPt || lang.subPt) release.hints = { ...(lang.audioPt ? { audioPt: true } : {}), ...(lang.subPt ? { subPt: true } : {}), source: 'page-label' };
  return release;
}

// Marcas no nome/slug que valem abrir o detalhe, em ordem de chance de ter áudio PT.
const TIERS: RegExp[] = [
  /\b(?:dublad[oa]s?|pt br|ptbr|nacional|legendad[oa]s?|portugu[eê]s|portuguese|brazilian|por)\b/,
  /\bmulti ?audios?\b|\bmultiaudios?\b/,
  /\bmulti\b(?! ?subs?\b)/,
  /\bdual\b/,
];
const SUBS_ONLY = /\bmulti ?subs?\b|\bmultisubs?\b/;

function tierOf(title: string, q: Query): number | undefined {
  const t = normalize(title);
  const i = TIERS.findIndex(re => re.test(t));
  if (i >= 0) return i;
  // Anime aceita legenda PT: "Multi-Subs" pode trazer POR nas legendas.
  return acceptsSubPt(q) && SUBS_ONLY.test(t) ? TIERS.length : undefined;
}

/**
 * Escolhe até 4 detalhes: obra e episódio certos E marca PT ou multi/dual no nome.
 * Sem detalhe aberto não há magnet, então o resto não entra.
 */
export function pickDetails(links: Listing[], q: Query): Listing[] {
  const scored: { link: Listing; tier: number; pack: boolean; i: number }[] = [];
  const unmarked: Listing[] = [];
  links.forEach((link, i) => {
    if (!matchesWork(link.title, q)) return;
    const fit = episodeFit(link.title, q);
    if (fit !== 'exact' && fit !== 'pack') return;
    if (q.type === 'movie' && q.year) {
      const years = [...link.title.matchAll(/\b(19|20)\d{2}\b/g)].map(m => +m[0]);
      if (years.length && !years.some(y => yearsOf(q).includes(y))) return;
    }
    const tier = tierOf(link.title, q);
    if (tier !== undefined) scored.push({ link, tier, pack: fit === 'pack', i });
    else if (fit === 'exact' && !SUBS_ONLY.test(normalize(link.title))) unmarked.push(link);
  });
  const picked = scored
    .sort((a, b) => a.tier - b.tier || Number(a.pack) - Number(b.pack) || a.i - b.i)
    .slice(0, MAX_DETAILS)
    .map(s => s.link);
  // Release de streaming não diz "PT" no nome, mas o MediaInfo mostra a legenda (estreia de Harry Potter, 25/12):
  // sem nenhum nome com PT explícito, as vagas que sobrarem (até 3) abrem os sem marca mais compartilhados.
  if (scored.some(s => s.tier === 0)) return picked;
  return [...picked, ...unmarked.sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0)).slice(0, Math.min(UNMARKED_DETAILS, MAX_DETAILS - picked.length))];
}

/**
 * Termos: o mesmo das outras fontes e ele + "dublado". O site ignora palavra que não casa,
 * mas sobe os posts que têm "dublado" para a primeira página (medido em 13/11/2026).
 * Anime do Kitsu ("X 3rd Season", episódio 1) vira "X S03E01", como os releases se chamam.
 */
export function searchQueries(q: Query): string[] {
  const season = /^(.+?)\s+(?:(\d{1,2})(?:st|nd|rd|th)\s+season|season\s+(\d{1,2}))$/i.exec(q.title);
  const term = q.type === 'anime' && season && q.episode !== undefined
    ? `${season[1]} S${String(+(season[2] ?? season[3]!)).padStart(2, '0')}E${String(q.episode).padStart(2, '0')}`
    : searchTerms(q)[0]!;
  // ":" separa filtros na URL do site (keywords:x:tag:y) e "/" separa caminho: viram espaço.
  const clean = term.replace(/[:/]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [clean, `${clean} dublado`];
}

/**
 * 👤 12/12 (frente RG): desde dezembro o site responde à busca com uma página "Searching…" sem resultado
 * até o cliente mandar o cookie `tgok=1` (o navegador grava e recarrega). O Atlas lia 0 posts, mudo.
 * Mandamos só esse cookie e só na busca; se a página continuar vindo, falha com o rótulo VERIFICACAO
 * (nunca vira "0" silencioso). Qualquer passo além do cookie (captcha, desafio) não se contorna.
 */
const GATE = /<title>\s*Searching\.\.\.\s*<\/title>/i;
const withSearchCookie = (f: typeof fetch): typeof fetch =>
  ((input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('Cookie', 'tgok=1');
    return f(input, { ...init, headers });
  }) as typeof fetch;

export function createTheRarbg(f: typeof fetch = sourceFetch): Source {
  const searchFetch = withSearchCookie(f);

  async function searchOne(q: Query, signal: AbortSignal): Promise<Release[]> {
    const url = (term: string) => `${ORIGIN}/get-posts/keywords:${encodeURIComponent(term)}/`;
    const page = async (term: string) => {
      const html = await getText(url(term), signal, 'text/html', 3_000_000, searchFetch);
      if (GATE.test(html)) throw new SourceError('VERIFICACAO');
      return html;
    };
    const pages = await Promise.allSettled(searchQueries(q).map(page));
    const ok = pages.filter((p): p is PromiseFulfilledResult<string> => p.status === 'fulfilled');
    if (!ok.length) throw (pages[0] as PromiseRejectedResult).reason;
    // A busca com "dublado" vem primeiro: em empate de marca, os posts PT-BR ganham.
    const seen = new Set<string>();
    const links = [...ok].reverse().flatMap(p => parseSearch(p.value)).filter(l => !seen.has(l.url) && !!seen.add(l.url));
    const picked = pickDetails(links, q);
    signal.throwIfAborted();
    const details = await Promise.allSettled(picked.map(async l => parseDetail(await getText(l.url, signal, 'text/html', 3_000_000, f))));
    return details.flatMap(d => (d.status === 'fulfilled' && d.value ? [d.value] : []));
  }

  return {
    id: 'therarbg',
    origin: 'internacional',
    async search(q, signal) {
      // Anime do Kitsu: "Overlord 01" só acha o pacote; o release avulso se chama "Overlord S01E01" (nome do IMDb,
      // frente RG, 17/12). A 2ª consulta usa o nome/temporada do IMDb e o release sai marcado `via: 'imdb'`,
      // como nas fontes brasileiras. Falha da 2ª não derruba a 1ª.
      if (q.type !== 'anime' || !q.asImdb) return searchOne(q, signal);
      const [own, imdb] = await Promise.allSettled([searchOne(q, signal), searchOne(q.asImdb, signal)]);
      if (own.status === 'rejected' && imdb.status === 'rejected') throw own.reason;
      const first = own.status === 'fulfilled' ? own.value : [];
      const have = new Set(first.map(r => r.hash));
      const second = imdb.status === 'fulfilled'
        ? imdb.value.filter(r => !have.has(r.hash)).map(r => ({ ...r, via: 'imdb' as const }))
        : [];
      return [...first, ...second];
    },
  };
}

export const therarbg = createTheRarbg();
