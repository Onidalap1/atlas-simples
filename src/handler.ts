import { parseId } from './ids.js';
import { resolveQuery } from './meta.js';
import { rank } from './rank.js';
import { toStream } from './format.js';
import type { Query } from './types.js';
import type { SearchResult } from './search.js';

export interface Deps {
  search: (q: Query) => Promise<SearchResult>;
  resolve?: typeof resolveQuery;
  onLog?: (line: string) => void;
}

/** id do Stremio -> lista de streams. O fluxo inteiro cabe nestas linhas. */
export async function handleStream(type: string, rawId: string, deps: Deps) {
  const id = parseId(rawId);
  if (!id) return { streams: [] };
  const query = await (deps.resolve ?? resolveQuery)(type, id, AbortSignal.timeout(6000));
  if (!query) return { streams: [] };
  const result = await deps.search(query);
  const candidates = rank(result.releases, query);
  const where = result.reports.map(r => `${r.id}:${r.ok ? r.count : r.error}`).join(' ');
  deps.onLog?.(`${query.title} ${query.season ?? ''}${query.episode !== undefined ? 'x' + query.episode : ''} -> ` +
    `${candidates.length}/${result.releases.length} ${result.complete ? 'completo' : 'parcial'}${result.fromCache ? ' (cache)' : ''} [${where}]`);
  return { streams: candidates.map(toStream) };
}
