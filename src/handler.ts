import { parseId } from './ids.js';
import { resolveQuery } from './meta.js';
import { rank } from './rank.js';
import { toStream, type CacheMark } from './format.js';
import { pickFile } from './episode-file.js';
import type { TorBox } from './torbox.js';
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
  search: (q: Query) => Promise<SearchResult>;
  resolve?: typeof resolveQuery;
  onLog?: (line: string) => void;
  /** Com TORBOX_API_KEY: o addon resolve o episódio e entrega uma url /play. Sem isso, infoHash puro. */
  torbox?: TorBoxDeps;
  /** Endereço público do addon (ATLAS_PUBLIC_URL); sem ele vale o Host da requisição. */
  publicUrl?: string;
}

const CHECK_MS = 2500;

/** SÓ LEITURA no TorBox: marca o que já está em cache e confirma o episódio nos arquivos. Falha = sem marca. */
async function cacheMarks(torbox: TorBox, candidates: Candidate[], q: Query): Promise<Map<string, CacheMark>> {
  const marks = new Map<string, CacheMark>();
  if (!candidates.length) return marks;
  try {
    const cached = await torbox.cached(candidates.map(c => c.hash), { signal: AbortSignal.timeout(CHECK_MS) });
    for (const c of candidates) {
      const entry = cached.get(c.hash);
      const want = { type: q.type, ...(q.season !== undefined ? { season: q.season } : {}), ...(q.episode !== undefined ? { episode: q.episode } : {}), exactRelease: !c.pack };
      marks.set(c.hash, !entry ? 'uncached' : pickFile(entry.files, want) ? 'cached' : 'missing-episode');
    }
  } catch { /* o TorBox falhou: a lista sai igual, só sem as marcas */ }
  return marks;
}

const claimOf = (c: Candidate, q: Query): PlayClaim =>
  ({ h: c.hash, k: q.type, ...(q.season !== undefined ? { s: q.season } : {}), ...(q.episode !== undefined ? { e: q.episode } : {}), ...(c.pack ? {} : { x: true }) });

/** id do Stremio -> lista de streams. `origin` é o endereço pelo qual o cliente chegou (para montar o /play). */
export async function handleStream(type: string, rawId: string, deps: Deps, origin = deps.publicUrl) {
  const id = parseId(rawId);
  if (!id) return { streams: [] };
  const query = await (deps.resolve ?? resolveQuery)(type, id, AbortSignal.timeout(6000));
  if (!query) return { streams: [] };
  const result = await deps.search(query);
  const candidates = rank(result.releases, query);
  const where = result.reports.map(r => `${r.id}:${r.ok ? r.count : r.error}`).join(' ');
  const useTorbox = deps.torbox && origin;
  const marks = useTorbox ? await cacheMarks(deps.torbox!.client, candidates, query) : new Map<string, CacheMark>();
  deps.onLog?.(`${query.title} ${query.season ?? ''}${query.episode !== undefined ? 'x' + query.episode : ''} -> ` +
    `${candidates.length}/${result.releases.length} ${result.complete ? 'completo' : 'parcial'}${result.fromCache ? ' (cache)' : ''} [${where}]` +
    (useTorbox ? ` torbox:⚡${[...marks.values()].filter(m => m === 'cached').length}` : ''));
  if (!useTorbox) return { streams: candidates.map(c => toStream(c)) };
  return {
    streams: candidates.map(c => {
      const cache = marks.get(c.hash);
      return toStream(c, { url: `${origin}/play/${deps.torbox!.tokens.sign(claimOf(c, query))}`, ...(cache ? { cache } : {}) });
    }),
  };
}
