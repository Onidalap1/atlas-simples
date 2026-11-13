import type { Query } from './types.js';
import type { ParsedId } from './ids.js';
import { createSourceNetwork } from './sources/network.js';
import { describeFailure } from './failure.js';
import { normalize, usableAltTitle } from './match.js';

type Fetcher = typeof fetch;
const cache = new Map<string, { title: string; year?: number; aliases?: string[]; at: number }>();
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

type Meta = { name?: string; year?: string; releaseInfo?: string; aliases?: unknown };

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
 * Outros nomes do anime no Kitsu ("The Apothecary Diaries Season 3"): só escrita latina, específicos
 * (`usableAltTitle`: 2+ palavras, 8+ letras), sem repetir o título, no máximo 3. Releases de grupos como
 * ToonsHub só trazem o nome em inglês.
 */
function kitsuAliases(meta: Meta, title: string): string[] {
  if (!Array.isArray(meta.aliases)) return [];
  const seen = new Set([normalize(title)]), out: string[] = [];
  for (const a of meta.aliases) {
    if (typeof a !== 'string' || /[^\u0000-\u024f\u2000-\u206f×]/.test(a)) continue; // fora do latim (ex.: 俺だけ…, 나 혼자만…)
    const n = normalize(a);
    if (seen.has(n) || !usableAltTitle(a, title)) continue;
    seen.add(n);
    out.push(a.replace(/\s+/g, ' ').trim());
    if (out.length === 3) break;
  }
  return out;
}

/** TMDB (título pt-BR). A chave vem só do cli (TMDB_API_KEY); nunca vai para log, erro nem URL logada. */
export interface TmdbOptions { key: string; fetch?: Fetcher; timeoutMs?: number }
let tmdbDefault: TmdbOptions | undefined;
/** O cli liga o TMDB quando há TMDB_API_KEY. Sem isso, a busca usa só o título original (como antes). */
export function setTmdb(options: TmdbOptions | undefined) { tmdbDefault = options; }

/** Prazo curto: corre em paralelo com o Cinemeta e, se atrasar, a busca segue sem o título PT. */
const TMDB_MS = 1500;
/** Falha do TMDB fica lembrada 5 min (sem título PT), para um TMDB fora não atrasar toda consulta. */
const TMDB_FAIL_MS = 5 * 60 * 1000;
const ptCache = new Map<string, { titles: string[]; until: number }>();

/** Chave v3 (32 hex) vai em `api_key=`; token de leitura v4 (JWT "eyJ…") vai em `Authorization: Bearer`. */
export function tmdbAuth(key: string): { query?: Record<string, string>; headers?: Record<string, string> } {
  return /^eyJ[\w-]*\.[\w-]*\.[\w-]*$/.test(key) ? { headers: { authorization: `Bearer ${key}` } } : { query: { api_key: key } };
}

type TmdbFind = { movie_results?: { title?: string }[]; tv_results?: { name?: string }[] };

/** Título pt-BR do 1º resultado do `/find` por imdb_id. Lança com rótulo seguro (HTTP_401, TIMEOUT...). */
async function fetchPtTitle(imdb: string, kind: 'movie' | 'tv', signal: AbortSignal, o: TmdbOptions): Promise<string | undefined> {
  const url = new URL(`https://api.themoviedb.org/3/find/${imdb}`);
  url.searchParams.set('external_source', 'imdb_id');
  url.searchParams.set('language', 'pt-BR');
  const auth = tmdbAuth(o.key);
  for (const [k, v] of Object.entries(auth.query ?? {})) url.searchParams.set(k, v);
  const res = await (o.fetch ?? fetch)(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(o.timeoutMs ?? TMDB_MS)]),
    headers: { accept: 'application/json', ...auth.headers },
  });
  if (!res.ok) { await res.body?.cancel(); throw new MetaError(`HTTP_${res.status}`); }
  let body: TmdbFind;
  try { body = (await res.json()) as TmdbFind; } catch { throw new MetaError('RESPOSTA_INVALIDA'); }
  return kind === 'movie' ? body.movie_results?.[0]?.title : body.tv_results?.[0]?.name;
}

/** Títulos PT utilizáveis para a obra, do cache ou do TMDB. Nunca lança: falha vira [] e `tmdb:<RÓTULO>` no log. */
async function ptTitles(imdb: string, kind: 'movie' | 'tv', signal: AbortSignal, o: TmdbOptions): Promise<string[]> {
  const key = `${kind}:${imdb}`;
  const hit = ptCache.get(key);
  if (hit && hit.until > Date.now()) return hit.titles;
  const t0 = Date.now();
  let titles: string[] = [], ttl = DAY;
  try {
    const title = (await fetchPtTitle(imdb, kind, signal, o))?.replace(/\s+/g, ' ').trim();
    if (title) titles = [title];
  } catch (error) {
    log?.(`tmdb:${describeFailure(error)} ${imdb} ${Date.now() - t0}ms`);
    ttl = TMDB_FAIL_MS;
  }
  if (ptCache.size >= 2000) ptCache.delete(ptCache.keys().next().value!);
  ptCache.set(key, { titles, until: Date.now() + ttl });
  return titles;
}

/**
 * Título e ano a partir do Cinemeta (IMDb) ou Kitsu. Sem chave, sem conta.
 * Com TMDB (opcional), também o título pt-BR em `altTitles`, buscado em paralelo e só para IMDb
 * (anime/Kitsu fica de fora: as fontes brasileiras não atendem anime e o Nyaa usa o nome romanizado).
 * Falha do Cinemeta vira exceção com rótulo (describeFailure) e NUNCA vai para o cache; falha do TMDB não derruba nada.
 */
export async function resolveQuery(type: string, id: ParsedId, signal: AbortSignal, f: Fetcher = metaFetch, attemptsMs = ATTEMPTS_MS, tmdb: TmdbOptions | undefined = tmdbDefault): Promise<Query> {
  const key = `${id.kind}:${id.id}`;
  const pt = id.kind === 'imdb' && tmdb ? ptTitles(id.id, type === 'movie' ? 'movie' : 'tv', signal, tmdb) : Promise.resolve([]);
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > DAY) {
    const url = id.kind === 'imdb'
      ? `https://v3-cinemeta.strem.io/meta/${type === 'movie' ? 'movie' : 'series'}/${id.id}.json`
      : `https://anime-kitsu.strem.fun/meta/anime/kitsu:${id.id}.json`;
    const meta = await fetchMeta(url, signal, f, attemptsMs);
    const year = Number(/\d{4}/.exec(meta.year ?? meta.releaseInfo ?? '')?.[0]) || undefined;
    hit = { title: meta.name!, year, ...(id.kind === 'kitsu' ? { aliases: kitsuAliases(meta, meta.name!) } : {}), at: Date.now() };
    cache.set(key, hit);
  }
  const title = hit.title;
  const altTitles = (await pt).filter(t => usableAltTitle(t, title));
  const alt = altTitles.length ? { altTitles } : {};
  if (id.kind === 'kitsu') return { type: 'anime', id: key, title, ...(hit.aliases?.length ? { aliases: hit.aliases } : {}), year: hit.year, episode: id.episode ?? 1 };
  if (id.season !== undefined) return { type: 'series', id: id.id, title, ...alt, year: hit.year, season: id.season, episode: id.episode };
  return { type: 'movie', id: id.id, title, ...alt, year: hit.year };
}
