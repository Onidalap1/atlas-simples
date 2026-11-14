import type { Query } from '../types.js';

// Anos divergentes (Cinemeta × TMDB): busca sem o ano; o rank filtra pelos dois.

/** Termos de busca em ordem de precisão. Poucos, para não gastar requisições. */
export function searchTerms(q: Query): string[] {
  if (q.type === 'movie') return [q.year && !q.altYears?.length ? `${q.title} ${q.year}` : q.title];
  if (q.type === 'anime') return [q.episode !== undefined ? `${q.title} ${String(q.episode).padStart(2, '0')}` : q.title];
  const s = String(q.season ?? 1).padStart(2, '0'), e = String(q.episode ?? 1).padStart(2, '0');
  return [`${q.title} S${s}E${e}`];
}
