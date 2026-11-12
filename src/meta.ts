import type { Query } from './types.js';
import type { ParsedId } from './ids.js';
import { createSourceNetwork } from './sources/network.js';

type Fetcher = typeof fetch;
const cache = new Map<string, { title: string; year?: number; at: number }>();
const DAY = 24 * 60 * 60 * 1000;
/** 1ª tentativa e a nova tentativa (mais curta). O handler ainda limita tudo pelo prazo dele. */
const ATTEMPTS_MS = [2500, 1500];

/** Os ÚNICOS hosts de metadados que podem ser recuperados por DNS sobre HTTPS. TorBox nunca. */
export const META_HOSTS = ['v3-cinemeta.strem.io', 'anime-kitsu.strem.fun'] as const;

let log: ((line: string) => void) | undefined;
/** O cli liga o aviso "DNS recuperado" no log. */
export function setMetaLog(fn: ((line: string) => void) | undefined) { log = fn; }

const network = createSourceNetwork({
  hosts: META_HOSTS,
  onRecover: (host, provider) => log?.(`dns: ${host} recuperado via ${provider}`),
  onReset: (host, step) => log?.(`rede: ${host} ECONNRESET, tentando ${step}`),
});
export const metaFetch: Fetcher = network.fetch;

/** Falha dos metadados com rótulo seguro para o log (HTTP_404, HTTP_503, SEM_TITULO). */
export class MetaError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'MetaError'; }
}

type Meta = { name?: string; year?: string; releaseInfo?: string };

/** Uma busca do JSON com nova tentativa curta para prazo/rede/5xx. 4xx e "sem título" não repetem. */
async function fetchMeta(url: string, signal: AbortSignal, f: Fetcher, attemptsMs: number[]): Promise<Meta> {
  let last: unknown = new MetaError('SEM_RESPOSTA');
  for (const ms of attemptsMs) {
    signal.throwIfAborted();
    let res: Response;
    try { res = await f(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]) }); }
    catch (error) { if (signal.aborted) throw error; last = error; continue; }
    if (res.status >= 500) { await res.body?.cancel(); last = new MetaError(`HTTP_${res.status}`); continue; }
    if (!res.ok) { await res.body?.cancel(); throw new MetaError(`HTTP_${res.status}`); }
    let meta: Meta | undefined;
    try { meta = ((await res.json()) as { meta?: Meta }).meta; } catch (error) { if (signal.aborted) throw error; last = new MetaError('RESPOSTA_INVALIDA'); continue; }
    if (!meta?.name) throw new MetaError('SEM_TITULO');
    return meta;
  }
  throw last;
}

/**
 * Título e ano a partir do Cinemeta (IMDb) ou Kitsu. Sem chave, sem conta.
 * Falha vira exceção com rótulo (describeFailure) e NUNCA vai para o cache.
 */
export async function resolveQuery(type: string, id: ParsedId, signal: AbortSignal, f: Fetcher = metaFetch, attemptsMs = ATTEMPTS_MS): Promise<Query> {
  const key = `${id.kind}:${id.id}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > DAY) {
    const url = id.kind === 'imdb'
      ? `https://v3-cinemeta.strem.io/meta/${type === 'movie' ? 'movie' : 'series'}/${id.id}.json`
      : `https://anime-kitsu.strem.fun/meta/anime/kitsu:${id.id}.json`;
    const meta = await fetchMeta(url, signal, f, attemptsMs);
    const year = Number(/\d{4}/.exec(meta.year ?? meta.releaseInfo ?? '')?.[0]) || undefined;
    hit = { title: meta.name!, year, at: Date.now() };
    cache.set(key, hit);
  }
  if (id.kind === 'kitsu') return { type: 'anime', id: key, title: hit.title, year: hit.year, episode: id.episode ?? 1 };
  if (id.season !== undefined) return { type: 'series', id: id.id, title: hit.title, year: hit.year, season: id.season, episode: id.episode };
  return { type: 'movie', id: id.id, title: hit.title, year: hit.year };
}
