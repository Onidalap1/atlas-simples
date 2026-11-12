import type { Query } from './types.js';
import type { ParsedId } from './ids.js';

type Fetcher = typeof fetch;
const cache = new Map<string, { title: string; year?: number; at: number }>();
const DAY = 24 * 60 * 60 * 1000;

/** Título e ano a partir do Cinemeta (IMDb) ou Kitsu. Sem chave, sem conta. */
export async function resolveQuery(type: string, id: ParsedId, signal: AbortSignal, f: Fetcher = fetch): Promise<Query | undefined> {
  const key = `${id.kind}:${id.id}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > DAY) {
    const url = id.kind === 'imdb'
      ? `https://v3-cinemeta.strem.io/meta/${type === 'movie' ? 'movie' : 'series'}/${id.id}.json`
      : `https://anime-kitsu.strem.fun/meta/anime/kitsu:${id.id}.json`;
    const res = await f(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) });
    if (!res.ok) { await res.body?.cancel(); return undefined; }
    const meta = ((await res.json()) as { meta?: { name?: string; year?: string; releaseInfo?: string } }).meta;
    if (!meta?.name) return undefined;
    const year = Number(/\d{4}/.exec(meta.year ?? meta.releaseInfo ?? '')?.[0]) || undefined;
    hit = { title: meta.name, year, at: Date.now() };
    cache.set(key, hit);
  }
  if (id.kind === 'kitsu') return { type: 'anime', id: key, title: hit.title, year: hit.year, episode: id.episode ?? 1 };
  if (id.season !== undefined) return { type: 'series', id: id.id, title: hit.title, year: hit.year, season: id.season, episode: id.episode };
  return { type: 'movie', id: id.id, title: hit.title, year: hit.year };
}
