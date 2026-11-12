import type { Query } from './types.js';

export const normalize = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** O release fala da obra pedida? Compara o título normalizado no início do nome. */
export function titleMatches(release: string, wanted: string): boolean {
  const r = normalize(release), w = normalize(wanted);
  return !!w && (r.startsWith(w + ' ') || r === w || r.includes(' ' + w + ' '));
}

export type EpisodeFit = 'exact' | 'pack' | 'wrong' | 'unknown';

const SXE = /\bS(\d{1,2})\s?E(\d{1,3})(?:\s?-?\s?E?(\d{1,3}))?\b/i;
const NXN = /\b(\d{1,2})x(\d{2,3})\b/;
// "1ª a 5ª Temporada", "Temporadas 1-3", "S01-S05"
const RANGE = /\b(\d{1,2})\s*[ªa]?\s*(?:a|à|ao|-|até)\s*(\d{1,2})\s*[ªa]?\s*temporadas?\b|\btemporadas?\s*(\d{1,2})\s*(?:a|à|ao|-|até)\s*(\d{1,2})\b|\bS(\d{1,2})\s*-\s*S?(\d{1,2})\b/i;
const SEASON = /\b(?:S(\d{1,2})|season\s?(\d{1,2})|temporada\s?(\d{1,2})|(\d{1,2})\s*[ªa]?\s?temporada)\b/i;

/**
 * O release é do episódio pedido?
 * - filme: o nome não pode ter marca de temporada/episódio (senão é uma série);
 * - série/anime: 'exact' (episódio certo), 'pack' (temporada que contém o episódio),
 *   'wrong' ou 'unknown'.
 */
export function episodeFit(release: string, q: Query): EpisodeFit {
  const t = release.replace(/[._]+/g, ' ');
  if (q.type === 'movie') return SXE.test(t) || NXN.test(t) || RANGE.test(t) || SEASON.test(t) ? 'wrong' : 'exact';
  if (q.episode === undefined) return 'exact';
  const sxe = SXE.exec(t) ?? NXN.exec(t);
  if (sxe) {
    const s = +sxe[1]!, e = +sxe[2]!, e2 = sxe[3] ? +sxe[3] : e;
    if (q.season !== undefined && s !== q.season) return 'wrong';
    return q.episode >= e && q.episode <= Math.max(e, e2) ? 'exact' : 'wrong';
  }
  const range = RANGE.exec(t);
  if (range) {
    const nums = range.slice(1).filter(Boolean).map(Number);
    const [from, to] = [nums[0]!, nums[1]!];
    return q.season === undefined || (q.season >= from && q.season <= to) ? 'pack' : 'wrong';
  }
  const season = SEASON.exec(t);
  if (season) {
    const s = +(season[1] ?? season[2] ?? season[3] ?? season[4]!);
    return q.season === undefined || s === q.season ? 'pack' : 'wrong';
  }
  if (q.type === 'anime') {
    const loose = /(?:\s-\s|\bE(?:P)?\s?)(\d{1,4})(?:v\d)?\b/i.exec(t);
    if (loose) return +loose[1]! === q.episode ? 'exact' : 'wrong';
    if (/\b(batch|complete|completo)\b/i.test(t)) return 'pack';
  }
  return 'unknown';
}
