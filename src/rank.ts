import type { Candidate, Query, Release } from './types.js';
import { detectLanguage, detectResolution, fileDeniesPt } from './language.js';
import { acceptsSubPt, episodeFit, matchesWork, numberedByImdb } from './match.js';

const RES_SCORE: Record<string, number> = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 };
export const MAX_RESULTS = 12;

/**
 * Regras (herdadas do projeto antigo):
 * - só mostra o que indica português; anime (Kitsu, ou japonês pelo IMDb) também aceita legenda portuguesa;
 * - episódio errado ou incerto some;
 * - pacote da temporada certa aparece, rotulado e depois dos episódios avulsos.
 */
export function rank(releases: Release[], q: Query): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const r of releases) {
    if (seen.has(r.hash)) continue;
    // Anime achado numa fonte brasileira pela consulta IMDb: obra, temporada e episódio são os do IMDb.
    const rq = r.via === 'imdb' && q.asImdb ? q.asImdb : q;
    if (!matchesWork(r.title, rq)) continue; // título original ou PT (TMDB)
    const byTitle = episodeFit(r.title, rq);
    // Um post pode reunir vários arquivos (uma temporada por magnet): o nome do arquivo manda.
    const byDetail = r.detail ? episodeFit(r.detail, rq) : 'unknown';
    if (byDetail === 'wrong') continue;
    // Post sem temporada no título ("Frieren e a Jornada para o Além (2023)"): o rótulo do magnet decide (S01E01).
    const fit = byTitle === 'unknown' && rq.type !== 'movie' ? byDetail : byTitle;
    if (fit !== 'exact' && fit !== 'pack') continue;
    // Nome do release primeiro; o indício da página (MediaInfo) só soma, nunca tira.
    const name = `${r.title} ${r.detail ?? ''}`;
    // Fonte brasileira: o "Dual Áudio" do post vale para o post todo, mas o nome do arquivo (dn/rótulo do
    // magnet) manda quando diz outra coisa (Thunderbolts* do Comando: YTS e ENG.LATINO num post "Dual").
    const fileSaysNoPt = r.origin === 'brasileira' && [r.detail, r.file].some(f => !!f && fileDeniesPt(f, name));
    const byName = fileSaysNoPt ? { ...detectLanguage(name, r.origin), audioPt: false } : detectLanguage(name, r.origin);
    const audioPt = byName.audioPt || (!fileSaysNoPt && !!r.hints?.audioPt);
    const subPt = byName.subPt || !!r.hints?.subPt;
    if (!(audioPt || (acceptsSubPt(q) && subPt))) continue;
    seen.add(r.hash);
    const ptFromPage = audioPt ? !byName.audioPt : !byName.subPt;
    // Anime (fonte internacional) numerado pelo IMDb ("S02E13" para o ep 1 do Kitsu): o /play usa a asImdb, como na brasileira.
    const imdbNumbers = rq === q && (fit === byTitle ? numberedByImdb(r.title, q) : numberedByImdb(r.detail ?? '', q));
    out.push({ ...r, audioPt, subPt, pack: fit === 'pack', resolution: detectResolution(r.detail ?? '') ?? detectResolution(r.title), ...(ptFromPage ? { ptFromPage } : {}), ...(imdbNumbers ? { via: 'imdb' as const } : {}) });
  }
  return out
    .sort((a, b) =>
      Number(b.audioPt) - Number(a.audioPt) ||
      Number(a.pack) - Number(b.pack) ||
      (RES_SCORE[b.resolution ?? ''] ?? 0) - (RES_SCORE[a.resolution ?? ''] ?? 0) ||
      (b.seeders ?? 0) - (a.seeders ?? 0))
    .slice(0, MAX_RESULTS);
}
