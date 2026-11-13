import type { Candidate, Query, Release } from './types.js';
import { detectLanguage, detectResolution } from './language.js';
import { episodeFit, matchesWork } from './match.js';

const RES_SCORE: Record<string, number> = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 };
export const MAX_RESULTS = 12;

/**
 * Regras (herdadas do projeto antigo):
 * - só mostra o que indica português; anime também aceita legenda portuguesa;
 * - episódio errado ou incerto some;
 * - pacote da temporada certa aparece, rotulado e depois dos episódios avulsos.
 */
export function rank(releases: Release[], q: Query): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const r of releases) {
    if (seen.has(r.hash)) continue;
    if (!matchesWork(r.title, q)) continue; // título original ou PT (TMDB)
    const fit = episodeFit(r.title, q);
    if (fit !== 'exact' && fit !== 'pack') continue;
    // Um post pode reunir vários arquivos (uma temporada por magnet): o nome do arquivo manda.
    if (r.detail && episodeFit(r.detail, q) === 'wrong') continue;
    // Nome do release primeiro; o indício da página (MediaInfo) só soma, nunca tira.
    const byName = detectLanguage(`${r.title} ${r.detail ?? ''}`, r.origin);
    const audioPt = byName.audioPt || !!r.hints?.audioPt;
    const subPt = byName.subPt || !!r.hints?.subPt;
    if (!(audioPt || (q.type === 'anime' && subPt))) continue;
    seen.add(r.hash);
    const ptFromPage = audioPt ? !byName.audioPt : !byName.subPt;
    out.push({ ...r, audioPt, subPt, pack: fit === 'pack', resolution: detectResolution(r.detail ?? '') ?? detectResolution(r.title), ...(ptFromPage ? { ptFromPage } : {}) });
  }
  return out
    .sort((a, b) =>
      Number(b.audioPt) - Number(a.audioPt) ||
      Number(a.pack) - Number(b.pack) ||
      (RES_SCORE[b.resolution ?? ''] ?? 0) - (RES_SCORE[a.resolution ?? ''] ?? 0) ||
      (b.seeders ?? 0) - (a.seeders ?? 0))
    .slice(0, MAX_RESULTS);
}
