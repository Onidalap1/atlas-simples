import type { Candidate, Query, Release } from './types.js';
import type { CacheMark } from './format.js';
import { detectLanguage, detectResolution, fileDeniesPt } from './language.js';
import { episodeFit, matchesWork, numberedByImdb } from './match.js';

const RES_SCORE: Record<string, number> = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 };
export const MAX_RESULTS = 12;
/** 👤 14/11 (frente W): até 2 versões por grupo (mesma fonte + resolução + pacote/avulso + dublado/legendado). */
export const PER_GROUP = 2;
/** Quantos candidatos (já ordenados) vão ao checkcached antes do corte: o ⚡ não pode sumir no corte em 12. */
export const CHECK_WINDOW = 40;

/**
 * Regras (herdadas do projeto antigo):
 * - só mostra o que indica português; anime (Kitsu, ou japonês pelo IMDb) também aceita legenda portuguesa;
 * - episódio errado ou incerto some;
 * - pacote da temporada certa aparece, rotulado e depois dos episódios avulsos.
 * - 👤 14/11 (frente W): filme e série também aceitam legenda PT explícita, sempre abaixo do dublado.
 */
export function rank(releases: Release[], q: Query): Candidate[] {
  return finalize(rankAll(releases, q));
}

/**
 * Lista final (frente W, 👤 14/11, revisto): dublado sempre acima do legendado; dentro de cada um, o que toca
 * (⚡ ou sem marca) antes de ⏳/⚠️, e depois a ordem do rank. Depois, no máximo PER_GROUP por grupo e corte em MAX_RESULTS.
 */
export function finalize(ordered: Candidate[], marks: ReadonlyMap<string, CacheMark> = new Map()): Candidate[] {
  const blocked = (c: Candidate) => { const m = marks.get(c.hash); return m === 'uncached' || m === 'missing-episode'; };
  const sorted = ordered.map((c, i) => ({ c, i })).sort((a, b) =>
    Number(b.c.audioPt) - Number(a.c.audioPt) || Number(blocked(a.c)) - Number(blocked(b.c)) || a.i - b.i).map(x => x.c);
  const count = new Map<string, number>();
  const out: Candidate[] = [];
  for (const c of sorted) {
    const key = `${c.source}|${c.resolution ?? ''}|${c.pack}|${c.audioPt}`;
    const n = count.get(key) ?? 0;
    if (n >= PER_GROUP) continue;
    count.set(key, n + 1);
    out.push(c);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

/** Todos os candidatos, ordenados, sem agrupar nem cortar (o handler marca o cache antes do corte). */
export function rankAll(releases: Release[], q: Query): Candidate[] {
  // Mesmo torrent em duas fontes (Comando e RedeTorrents são espelhos): o 1º fica, salvo se outra o rotula só
  // legendado. 👤 14/11 (ouvido): "Dual Áudio" do post × "LEGENDADO" do arquivo = legendado, em qualquer ordem.
  const at = new Map<string, number>();
  const out: Candidate[] = [];
  for (const r of releases) {
    const prev = at.get(r.hash);
    if (prev !== undefined && !out[prev]!.audioPt) continue;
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
    // Frente X: o bloco "Informações" do post diz o áudio; "Idioma: Inglês" (sem português) nega o "Dual Áudio" do título.
    const fileSaysNoPt = r.origin === 'brasileira' && (!!r.hints?.audioOther || [r.detail, r.file].some(f => !!f && fileDeniesPt(f, name)));
    const byName = fileSaysNoPt || r.hints?.tagIsSub ? { ...detectLanguage(name, r.origin), audioPt: false, ...(r.hints?.tagIsSub ? { subPt: true } : {}) } : detectLanguage(name, r.origin);
    // Frente AU (04/12): "Legendado" no nome (sem marca de dublado) vence o "Idioma: Português" da página
    // (Torrent dos Filmes copia o modelo: "Normal (2026) CAMRip Legendado" com "Idioma : Portugues | Inglês").
    const nameSaysSub = byName.subPt && !byName.audioPt && /\blegendad[oa]s?\b/i.test(name.replace(/[._]+/g, ' '));
    const audioPt = byName.audioPt || (!fileSaysNoPt && !nameSaysSub && !!r.hints?.audioPt);
    const subPt = byName.subPt || !!r.hints?.subPt;
    if (!(audioPt || subPt)) continue;
    if (prev !== undefined && audioPt) continue;
    const ptFromPage = audioPt ? !byName.audioPt : !byName.subPt;
    // Anime (fonte internacional) numerado pelo IMDb ("S02E13" para o ep 1 do Kitsu): o /play usa a asImdb, como na brasileira.
    const imdbNumbers = rq === q && (fit === byTitle ? numberedByImdb(r.title, q) : numberedByImdb(r.detail ?? '', q));
    const c: Candidate = { ...r, audioPt, subPt, pack: fit === 'pack', resolution: detectResolution(r.detail ?? '') ?? detectResolution(r.title), ...(ptFromPage ? { ptFromPage } : {}), ...(imdbNumbers ? { via: 'imdb' as const } : {}) };
    if (prev !== undefined) out[prev] = c; // a versão legendada substitui a dublada no mesmo lugar
    else { at.set(r.hash, out.length); out.push(c); }
  }
  return out
    .sort((a, b) =>
      Number(b.audioPt) - Number(a.audioPt) ||
      Number(a.pack) - Number(b.pack) ||
      (RES_SCORE[b.resolution ?? ''] ?? 0) - (RES_SCORE[a.resolution ?? ''] ?? 0) ||
      (b.seeders ?? 0) - (a.seeders ?? 0));
}
