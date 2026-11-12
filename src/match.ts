import type { Query } from './types.js';

export const normalize = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** O release fala da obra pedida? Compara o título normalizado no início do nome. */
export function titleMatches(release: string, wanted: string): boolean {
  const r = normalize(release), w = normalize(wanted);
  return !!w && (r.startsWith(w + ' ') || r === w || r.includes(' ' + w + ' '));
}

export type EpisodeFit = 'exact' | 'pack' | 'wrong' | 'unknown';

/** O release é do episódio pedido? Pacotes de temporada são marcados à parte. */
export function episodeFit(release: string, q: Query): EpisodeFit {
  if (q.type === 'movie' || q.episode === undefined) return 'exact';
  const t = release.replace(/[._]+/g, ' ');
  const sxe = /\bS(\d{1,2})\s?E(\d{1,3})(?:\s?-?\s?E?(\d{1,3}))?\b/i.exec(t) ?? /\b(\d{1,2})x(\d{2,3})\b/.exec(t);
  if (sxe) {
    const s = +sxe[1]!, e = +sxe[2]!, e2 = sxe[3] ? +sxe[3] : e;
    if (q.season !== undefined && s !== q.season) return 'wrong';
    return q.episode >= e && q.episode <= Math.max(e, e2) ? 'exact' : 'wrong';
  }
  const season = /\b(?:S(\d{1,2})|season\s?(\d{1,2})|temporada\s?(\d{1,2})|(\d{1,2})[ªa]?\s?temporada)\b/i.exec(t);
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
