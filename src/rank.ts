import type { Candidate, Query, Release } from './types.js';
import { detectLanguage, detectResolution } from './language.js';
import { episodeFit, titleMatches } from './match.js';

const RES_SCORE: Record<string, number> = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 };
export const MAX_RESULTS = 12;

/**
 * Regras (herdadas do projeto antigo):
 * - só mostra o que indica português; anime também aceita legenda portuguesa;
 * - episódio errado ou incerto some; pacote de temporada fica de fora por enquanto.
 */
export function rank(releases: Release[], q: Query): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const r of releases) {
    if (seen.has(r.hash)) continue;
    if (!titleMatches(r.title, q.title)) continue;
    if (episodeFit(r.title, q) !== 'exact') continue;
    const { audioPt, subPt } = detectLanguage(r.title);
    if (!(audioPt || (q.type === 'anime' && subPt))) continue;
    seen.add(r.hash);
    out.push({ ...r, audioPt, subPt, resolution: detectResolution(r.title) });
  }
  return out
    .sort((a, b) =>
      Number(b.audioPt) - Number(a.audioPt) ||
      (RES_SCORE[b.resolution ?? ''] ?? 0) - (RES_SCORE[a.resolution ?? ''] ?? 0) ||
      (b.seeders ?? 0) - (a.seeders ?? 0))
    .slice(0, MAX_RESULTS);
}
