import { parseId, type ParsedId } from './ids.js';
import { resolveQuery } from './meta.js';
import { rank } from './rank.js';
import { toStream, type CacheMark } from './format.js';
import { pickFile } from './episode-file.js';
import { describeFailure } from './failure.js';
import { TorBoxError, type TorBox } from './torbox.js';
import type { PlayClaim, Tokens } from './tokens.js';
import type { Candidate, Query } from './types.js';
import type { SearchResult } from './search.js';

export interface TorBoxDeps {
  client: TorBox;
  tokens: Tokens;
  /** ATLAS_PREPARE=1 */
  prepare?: boolean;
}

export interface Deps {
  search: (q: Query, opts?: { deadlineMs?: number }) => Promise<SearchResult>;
  resolve?: (type: string, id: ParsedId, signal: AbortSignal) => Promise<Query | undefined>;
  onLog?: (line: string) => void;
  /** Com TORBOX_API_KEY: o addon resolve o episódio e entrega uma url /play. Sem isso, infoHash puro. */
  torbox?: TorBoxDeps;
  /** Endereço público do addon (ATLAS_PUBLIC_URL); sem ele vale o Host da requisição. */
  publicUrl?: string;
}

/** Prazo total da resposta, dividido entre metadados, fontes e a marcação do TorBox. */
const TOTAL_MS = 8000;
const META_MS = 4500;
const CHECK_MS = 2500;
/** Quanto do prazo fica guardado para o checkcached quando há TorBox. */
const CHECK_RESERVE_MS = 1500;
const MARGIN_MS = 200;

interface Marks { marks: Map<string, CacheMark>; ms: number; error?: string }

/** SÓ LEITURA no TorBox: marca o que já está em cache e confirma o episódio nos arquivos. Falha = sem marca, com rótulo no log. */
async function cacheMarks(torbox: TorBox, candidates: Candidate[], q: Query, budgetMs: number): Promise<Marks> {
  const marks = new Map<string, CacheMark>();
  const t0 = Date.now();
  if (!candidates.length) return { marks, ms: 0 };
  try {
    const cached = await torbox.cached(candidates.map(c => c.hash), { signal: AbortSignal.timeout(budgetMs) });
    for (const c of candidates) {
      const entry = cached.get(c.hash);
      const want = { type: q.type, ...(q.season !== undefined ? { season: q.season } : {}), ...(q.episode !== undefined ? { episode: q.episode } : {}), exactRelease: !c.pack };
      marks.set(c.hash, !entry ? 'uncached' : pickFile(entry.files, want) ? 'cached' : 'missing-episode');
    }
    return { marks, ms: Date.now() - t0 };
  } catch (error) {
    // o TorBox falhou: a lista sai igual, só sem as marcas. O motivo (rótulo, nunca mensagem) vai para o log.
    return { marks, ms: Date.now() - t0, error: error instanceof TorBoxError ? error.reason : describeFailure(error) };
  }
}

const claimOf = (c: Candidate, q: Query): PlayClaim =>
  ({ h: c.hash, k: q.type, ...(q.season !== undefined ? { s: q.season } : {}), ...(q.episode !== undefined ? { e: q.episode } : {}), ...(c.pack ? {} : { x: true }) });

/** id do Stremio -> lista de streams. `origin` é o endereço pelo qual o cliente chegou (para montar o /play). */
export async function handleStream(type: string, rawId: string, deps: Deps, origin = deps.publicUrl) {
  const t0 = Date.now();
  const elapsed = () => Date.now() - t0;
  const id = parseId(rawId);
  if (!id) return { streams: [] };
  const label = `${id.kind === 'kitsu' ? 'kitsu:' : ''}${id.id}${'season' in id && id.season !== undefined ? `:${id.season}` : ''}${id.episode !== undefined ? `:${id.episode}` : ''}`;

  let query: Query | undefined;
  try {
    query = await (deps.resolve ?? resolveQuery)(type, id, AbortSignal.timeout(META_MS));
  } catch (error) {
    deps.onLog?.(`${label} -> 0 streams: metadados:${describeFailure(error)} ${elapsed()}ms (sem título, nada buscado)`);
    return { streams: [] };
  }
  if (!query) {
    deps.onLog?.(`${label} -> 0 streams: metadados:SEM_TITULO ${elapsed()}ms (sem título, nada buscado)`);
    return { streams: [] };
  }
  const metaMs = elapsed();

  const useTorbox = deps.torbox && origin;
  const searchBudget = TOTAL_MS - metaMs - MARGIN_MS - (useTorbox ? CHECK_RESERVE_MS : 0);
  const result = await deps.search(query, { deadlineMs: Math.max(0, searchBudget) });
  const candidates = rank(result.releases, query);
  const where = result.reports.map(r => `${r.id}:${r.ok ? r.count : r.error} ${r.ms}ms`).join(' ');
  const anyOk = result.reports.some(r => r.ok);
  const why = anyOk ? '' : result.complete ? ' sem resposta: todas as fontes falharam' : ' sem resposta: nenhuma fonte respondeu no prazo';

  const marks: Marks = useTorbox
    ? await cacheMarks(deps.torbox!.client, candidates, query, Math.max(1, Math.min(CHECK_MS, TOTAL_MS - elapsed() - MARGIN_MS)))
    : { marks: new Map(), ms: 0 };
  const torboxLog = !useTorbox ? ''
    : marks.error ? ` torbox:${marks.error} ${marks.ms}ms`
    : ` torbox:⚡${[...marks.marks.values()].filter(m => m === 'cached').length} ${marks.ms}ms`;
  deps.onLog?.(`${query.title} ${query.season ?? ''}${query.episode !== undefined ? 'x' + query.episode : ''} -> ` +
    `${candidates.length}/${result.releases.length} ${result.complete ? 'completo' : 'parcial'}${result.fromCache ? ' (cache)' : ''} ` +
    `[metadados:${metaMs}ms ${where}]${why}${torboxLog} total ${elapsed()}ms`);
  if (!useTorbox) return { streams: candidates.map(c => toStream(c)) };
  return {
    streams: candidates.map(c => {
      const cache = marks.marks.get(c.hash);
      return toStream(c, { url: `${origin}/play/${deps.torbox!.tokens.sign(claimOf(c, query))}`, ...(cache ? { cache } : {}) });
    }),
  };
}
