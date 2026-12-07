import type { Query } from './types.js';
import type { ParsedId } from './ids.js';
import { lookup } from 'node:dns/promises';
import { createSourceNetwork } from './sources/network.js';
import { describeFailure } from './failure.js';
import { normalize, usableAltTitle } from './match.js';

type Fetcher = typeof fetch;
/** Anime: o IMDb que o Kitsu informa (filme, ou série com temporada/episódio do IMDb por episódio do Kitsu). */
type KitsuImdb = { id: string; kind: 'movie' } | { id: string; kind: 'series'; eps: Record<number, [number, number]> };
const cache = new Map<string, { title: string; year?: number; aliases?: string[]; imdb?: KitsuImdb; anime?: true; at: number }>();
const DAY = 24 * 60 * 60 * 1000;
/** 1ª tentativa e a nova tentativa (mais curta). O handler ainda limita tudo pelo prazo dele. */
const ATTEMPTS_MS = [2500, 1500];

/**
 * Os ÚNICOS hosts de metadados que podem ser recuperados por DNS sobre HTTPS. TorBox nunca.
 * TMDB (👤 14/11, frente V): o DNS do sistema levou 2,7–3,1 s só para `api.themoviedb.org` (o servidor responde em
 * ~0,5 s) e o título PT faltava na 1ª consulta. O DoH só recebe o nome do host; a chave segue só para o TMDB.
 */
export const META_HOSTS = ['v3-cinemeta.strem.io', 'anime-kitsu.strem.fun', 'api.themoviedb.org'] as const;

let log: ((line: string) => void) | undefined;
/** O cli liga o aviso "DNS recuperado" no log. */
export function setMetaLog(fn: ((line: string) => void) | undefined) { log = fn; }

type NetworkOptions = NonNullable<Parameters<typeof createSourceNetwork>[0]>;
/** A rede dos metadados (só os `META_HOSTS`); os testes trocam DNS, DoH e fetch. */
export function createMetaNetwork(extra: Omit<NetworkOptions, 'hosts'> = {}) {
  return createSourceNetwork({
    onRecover: (host, provider) => log?.(`dns: ${host} recuperado via ${provider}`),
    onReset: (host, step) => log?.(`rede: ${host} ECONNRESET, tentando ${step}`),
    // Frente U: getaddrinfo lento (>1 s) para TUDO após o Mac ficar parado deu `metadados:TIMEOUT` no Cinemeta.
    // Só os hosts da lista são sondados/recuperados; TorBox e qualquer outro seguem o fetch global.
    systemLookup: host => lookup(host),
    onSlowDns: (host, ms) => log?.(`dns: ${host} lento (>${ms}ms), recuperando via DoH`),
    ...extra,
    hosts: META_HOSTS,
  });
}
const network = createMetaNetwork();
export const metaFetch: Fetcher = network.fetch;

/** Falha dos metadados com rótulo seguro para o log (HTTP_404, HTTP_503, SEM_TITULO). */
export class MetaError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'MetaError'; }
}

type Meta = { name?: string; year?: string; releaseInfo?: string; aliases?: unknown; type?: unknown; imdb_id?: unknown; videos?: unknown; genres?: unknown; country?: unknown };

/**
 * Anime japonês no Cinemeta (frente T): gênero "Animation" e "Japan" entre os países. Medido em 14/11: Apotecária,
 * One Piece e Attack on Titan sim; South Park (EUA) e Arcane (EUA, França) não.
 */
function japaneseAnimation(meta: Meta): boolean {
  const genres = Array.isArray(meta.genres) ? meta.genres : [];
  const countries = typeof meta.country === 'string' ? meta.country.split(',').map(c => c.trim().toLowerCase()) : [];
  return genres.some(g => typeof g === 'string' && g.toLowerCase() === 'animation') && countries.includes('japan');
}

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

const imdbOk = (v: unknown): v is string => typeof v === 'string' && /^tt\d{5,12}$/.test(v);

/**
 * O IMDb do anime pelo próprio Kitsu (o mesmo dado que as legendas usam): filme pelo `imdb_id`; série pelo
 * `imdbSeason`/`imdbEpisode` de cada episódio. Medido em 13/11: 9 de 9 animes (One Piece 1 → S1E1,
 * Shippuden 33 → S2E1, Solo Leveling S2 1 → S2E1, Chihiro → filme).
 */
function kitsuImdb(meta: Meta): KitsuImdb | undefined {
  const videos = Array.isArray(meta.videos) ? (meta.videos as { episode?: unknown; imdb_id?: unknown; imdbSeason?: unknown; imdbEpisode?: unknown }[]) : [];
  if (meta.type === 'movie' && imdbOk(meta.imdb_id)) return { id: meta.imdb_id, kind: 'movie' };
  const eps: Record<number, [number, number]> = {};
  let id: string | undefined;
  for (const v of videos) {
    const ep = Number(v.episode), s = Number(v.imdbSeason), e = Number(v.imdbEpisode);
    const vid = imdbOk(v.imdb_id) ? v.imdb_id : imdbOk(meta.imdb_id) ? meta.imdb_id : undefined;
    if (!vid || !(ep > 0 && s > 0 && e > 0) || (id && vid !== id)) continue;
    id = vid;
    eps[ep] = [s, e];
  }
  if (id) return { id, kind: 'series', eps };
  if (videos.length <= 1 && imdbOk(meta.imdb_id)) return { id: meta.imdb_id, kind: 'movie' };
  return undefined;
}

/**
 * TMDB (título pt-BR). A chave vem só do cli (TMDB_API_KEY); nunca vai para log, erro nem URL logada.
 * `waitMs`: quanto a consulta espera pelo título (padrão 1,5 s). `timeoutMs`: até quando o pedido segue em
 * segundo plano para completar o cache (padrão 8 s).
 */
export interface TmdbOptions { key: string; fetch?: Fetcher; timeoutMs?: number; waitMs?: number }
let tmdbDefault: TmdbOptions | undefined;
/** O cli liga o TMDB quando há TMDB_API_KEY. Sem isso, a busca usa só o título original (como antes). */
export function setTmdb(options: TmdbOptions | undefined) { tmdbDefault = options; }

/** Espera curta: corre em paralelo com o Cinemeta e, se atrasar, a busca segue sem o título PT (`ptMissing`). */
const TMDB_MS = 1500;
/** O pedido atrasado continua até aqui, independente do prazo da consulta, e completa o cache (frente Q). */
const TMDB_BG_MS = 8000;
/** Título PT achado fica 7 dias (não muda). */
const PT_OK_MS = 7 * DAY;
/** Falha do TMDB fica lembrada 5 min (sem título PT), para um TMDB fora não atrasar toda consulta. */
const TMDB_FAIL_MS = 5 * 60 * 1000;
/** Tetos dos caches (TTLs não mudam): o mais antigo sai primeiro. */
const CINEMETA_MAX = 1000, KITSU_MAX = 200;
export const metaCacheSizes = () => ({ cinemeta: cache.size, kitsu: kitsuOfImdb.size, pt: ptCache.size });
const ptCache = new Map<string, PtInfo>();
/** Pedidos ao TMDB a caminho (um por obra): a 2ª consulta e `ptReady` esperam o mesmo. */
const ptInflight = new Map<string, Promise<PtInfo>>();
/**
 * Título PT e ano de estreia do TMDB (release_date / first_air_date), o id do TMDB e, quando o pt-BR não serve
 * (igual ao original: "Attack on Titan"), os títulos alternativos do Brasil (`alts`: "Ataque dos Titãs").
 */
type PtInfo = { titles: string[]; year?: number; tmdbId?: number; alts?: string[]; romaji?: string[]; until: number };
/** Espera pelos títulos alternativos (2º pedido, só quando o pt-BR não serve); passou disso, completa em segundo plano. */
const ALT_WAIT_MS = 700;
const ALT_MAX = 3;

/**
 * Romaji do anime nos títulos alternativos do TMDB (frente T): país JP, só letra latina, tipo "Romaji" (antes de
 * "romanized"/"Hepburn", que trazem acento: "Sōsō no Furīren"), sem temporada nem subtítulo. Medido em 14/11:
 * "Kusuriya no Hitorigoto", "Shingeki no Kyojin", "Sousou no Frieren", "Kimetsu no Yaiba"; One Piece não tem.
 */
const PARTS: Record<string, number> = { um: 1, uma: 1, i: 1, dois: 2, duas: 2, ii: 2, tres: 3, 'três': 3, iii: 3, quatro: 4, iv: 4, cinco: 5, v: 5 };
const partAsDigit = (t: string) => t.replace(/\b(parte\s+)(\p{L}+)/giu, (all, parte: string, n: string) => (PARTS[n.toLowerCase()] ? `${parte}${PARTS[n.toLowerCase()]}` : all));

function romajiOf(list: TmdbAlt[]): string[] {
  const rankOf = (t?: string) => (!t ? -1 : /^roma[jn]?i$/i.test(t.trim()) ? 0 : /roma|hepburn/i.test(t) ? 1 : -1);
  return list
    .filter(t => t.iso_3166_1 === 'JP' && t.title && rankOf(t.type) >= 0 && !/[^\u0000-\u024f]/.test(t.title) && !/[:(]|\bseason\b|\bpart\b/i.test(t.title))
    .sort((a, b) => rankOf(a.type) - rankOf(b.type))
    .map(t => t.title!.replace(/\s+/g, ' ').trim())
    .slice(0, 1);
}

/** O resultado do pedido, ou `undefined` se passar da espera (o pedido continua). */
async function within<T>(job: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), ms); });
  try { return await Promise.race([job, late]); } finally { clearTimeout(timer); }
}

/** Chave v3 (32 hex) vai em `api_key=`; token de leitura v4 (JWT "eyJ…") vai em `Authorization: Bearer`. */
export function tmdbAuth(key: string): { query?: Record<string, string>; headers?: Record<string, string> } {
  return /^eyJ[\w-]*\.[\w-]*\.[\w-]*$/.test(key) ? { headers: { authorization: `Bearer ${key}` } } : { query: { api_key: key } };
}

type TmdbFind = { movie_results?: { id?: number; title?: string; release_date?: string }[]; tv_results?: { id?: number; name?: string; first_air_date?: string }[] };
type TmdbAlt = { iso_3166_1?: string; title?: string; type?: string };
type TmdbAlts = { titles?: TmdbAlt[]; results?: TmdbAlt[] };

/**
 * Aquecimento na partida (frente V): um HEAD sem chave nenhuma (o TMDB responde 401) só para resolver o nome
 * (DNS do sistema com limite ou DoH, lembrado 24 h) antes da 1ª consulta. Falha vira rótulo no log; nunca lança.
 */
export async function warmTmdb(onLog: (line: string) => void = l => log?.(l), f: Fetcher = metaFetch): Promise<void> {
  try {
    const res = await f('https://api.themoviedb.org/3/configuration', { method: 'HEAD', signal: AbortSignal.timeout(TMDB_BG_MS) });
    await res.body?.cancel();
  } catch (error) {
    onLog(`tmdb:aquecimento:${describeFailure(error)}`);
  }
}

/** Título pt-BR e ano do 1º resultado do `/find` por imdb_id. Lança com rótulo seguro (HTTP_401, TIMEOUT...). */
async function tmdbGet<T>(path: string, params: Record<string, string>, signal: AbortSignal, o: TmdbOptions): Promise<T> {
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const auth = tmdbAuth(o.key);
  for (const [k, v] of Object.entries(auth.query ?? {})) url.searchParams.set(k, v);
  const res = await (o.fetch ?? metaFetch)(url, { signal, headers: { accept: 'application/json', ...auth.headers } });
  if (!res.ok) { await res.body?.cancel(); throw new MetaError(`HTTP_${res.status}`); }
  try { return (await res.json()) as T; } catch { throw new MetaError('RESPOSTA_INVALIDA'); }
}

async function fetchPtTitle(imdb: string, kind: 'movie' | 'tv', signal: AbortSignal, o: TmdbOptions): Promise<{ title?: string; year?: number; id?: number }> {
  const body = await tmdbGet<TmdbFind>(`find/${imdb}`, { external_source: 'imdb_id', language: 'pt-BR' }, signal, o);
  const hit = kind === 'movie' ? body.movie_results?.[0] : body.tv_results?.[0];
  const date = hit && ('release_date' in hit ? hit.release_date : 'first_air_date' in hit ? hit.first_air_date : undefined);
  const year = Number(/^\d{4}/.exec(date ?? '')?.[0]) || undefined;
  return { title: hit && ('title' in hit ? hit.title : 'name' in hit ? hit.name : undefined), ...(year ? { year } : {}), ...(typeof hit?.id === 'number' ? { id: hit.id } : {}) };
}

/** Um pedido ao TMDB por obra, com prazo próprio (não o da consulta): o resultado vai para o cache quando chegar. */
function ptFetch(key: string, imdb: string, kind: 'movie' | 'tv', o: TmdbOptions): Promise<PtInfo> {
  const running = ptInflight.get(key);
  if (running) return running;
  const t0 = Date.now();
  const job = (async () => {
    let titles: string[] = [], ttl = PT_OK_MS, year: number | undefined, tmdbId: number | undefined;
    try {
      const found = await fetchPtTitle(imdb, kind, AbortSignal.timeout(o.timeoutMs ?? TMDB_BG_MS), o);
      const title = found.title?.replace(/\s+/g, ' ').trim();
      if (title) titles = [title];
      year = found.year;
      tmdbId = found.id;
      const ms = Date.now() - t0;
      if (ms > (o.waitMs ?? TMDB_MS)) log?.(`tmdb: ${imdb} chegou depois ${ms}ms (${titles.length ? 'com' : 'sem'} título PT)`);
    } catch (error) {
      log?.(`tmdb:${describeFailure(error)} ${imdb} ${Date.now() - t0}ms`);
      ttl = TMDB_FAIL_MS;
    }
    if (ptCache.size >= 2000) ptCache.delete(ptCache.keys().next().value!);
    const info: PtInfo = { titles, ...(year ? { year } : {}), ...(tmdbId ? { tmdbId } : {}), until: Date.now() + ttl };
    ptCache.set(key, info);
    return info;
  })().finally(() => ptInflight.delete(key));
  ptInflight.set(key, job);
  return job;
}

/**
 * Títulos PT utilizáveis para a obra, do cache ou do TMDB. Nunca lança: falha vira [] e `tmdb:<RÓTULO>` no log.
 * Passou da espera: `missing` (o pedido segue e completa o cache; a busca não pode guardar esse vazio como resposta).
 */
type PtResult = Partial<PtInfo> & { titles: string[]; missing?: true };
async function ptTitles(imdb: string, kind: 'movie' | 'tv', o: TmdbOptions): Promise<PtResult> {
  const key = `${kind}:${imdb}`;
  const hit = ptCache.get(key);
  if (hit && hit.until > Date.now()) return hit;
  const t0 = Date.now();
  const info = await within(ptFetch(key, imdb, kind, o), o.waitMs ?? TMDB_MS);
  if (info) return info;
  log?.(`tmdb:LENTO ${imdb} ${Date.now() - t0}ms (segue sem o título PT; completa em segundo plano)`);
  return { titles: [], missing: true };
}

/**
 * Títulos alternativos do Brasil (`/{movie|tv}/{id}/alternative_titles`, iso_3166_1 = BR), guardados junto do
 * título pt-BR. Só quando o pt-BR não serve. Falha vira [] (lembrada como o pt-BR); nunca lança.
 */
function altFetch(key: string, info: PtInfo, kind: 'movie' | 'tv', o: TmdbOptions): Promise<string[]> {
  const k = `${key}:alt`;
  const running = altInflight.get(k);
  if (running) return running;
  const t0 = Date.now();
  const job = (async () => {
    let alts: string[] = [], romaji: string[] = [];
    try {
      const body = await tmdbGet<TmdbAlts>(`${kind}/${info.tmdbId}/alternative_titles`, {}, AbortSignal.timeout(o.timeoutMs ?? TMDB_BG_MS), o);
      const seen = new Set<string>();
      alts = (body.titles ?? body.results ?? []).filter(t => t.iso_3166_1 === 'BR' && t.title)
        .map(t => t.title!.replace(/\s+/g, ' ').trim()).filter(t => !seen.has(normalize(t)) && !!seen.add(normalize(t))).slice(0, ALT_MAX);
      romaji = romajiOf(body.titles ?? body.results ?? []);
    } catch (error) {
      log?.(`tmdb:alternativos:${describeFailure(error)} ${key} ${Date.now() - t0}ms`);
    }
    info.alts = alts;
    info.romaji = romaji;
    return alts;
  })().finally(() => altInflight.delete(k));
  altInflight.set(k, job);
  return job;
}
const altInflight = new Map<string, Promise<string[]>>();

/** Espera o TMDB que ainda estava a caminho para esta consulta (ou a `asImdb` do anime). Nunca lança. */
export async function ptReady(q: Query): Promise<void> {
  const target = q.ptMissing ? q : q.asImdb?.ptMissing ? q.asImdb : undefined;
  if (!target) return;
  const key = `${target.type === 'movie' ? 'movie' : 'tv'}:${target.id}`;
  await ptInflight.get(key)?.catch(() => undefined);
  await altInflight.get(`${key}:alt`)?.catch(() => undefined);
}

/**
 * Título e ano a partir do Cinemeta (IMDb) ou Kitsu. Sem chave, sem conta.
 * Com TMDB (opcional), também o título pt-BR em `altTitles`, buscado em paralelo e só para IMDb
 * (anime/Kitsu: as fontes brasileiras recebem `asImdb`, a consulta IMDb que o Kitsu informa, com o pt-BR dela).
 * Falha do Cinemeta vira exceção com rótulo (describeFailure) e NUNCA vai para o cache; falha do TMDB não derruba nada.
 */
export async function resolveQuery(type: string, id: ParsedId, signal: AbortSignal, f: Fetcher = metaFetch, attemptsMs = ATTEMPTS_MS, tmdb: TmdbOptions | undefined = tmdbDefault, opts: { romaji?: boolean; viaKitsu?: boolean } = {}): Promise<Query> {
  const key = `${id.kind}:${id.id}`;
  const pt = id.kind === 'imdb' && tmdb ? ptTitles(id.id, type === 'movie' ? 'movie' : 'tv', tmdb) : Promise.resolve<PtResult>({ titles: [] });
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > DAY) {
    const url = id.kind === 'imdb'
      ? `https://v3-cinemeta.strem.io/meta/${type === 'movie' ? 'movie' : 'series'}/${id.id}.json`
      : `https://anime-kitsu.strem.fun/meta/anime/kitsu:${id.id}.json`;
    const meta = await fetchMeta(url, signal, f, attemptsMs);
    const year = Number(/\d{4}/.exec(meta.year ?? meta.releaseInfo ?? '')?.[0]) || undefined;
    const imdb = id.kind === 'kitsu' ? kitsuImdb(meta) : undefined;
    hit = { title: meta.name!, year, ...(id.kind === 'kitsu' ? { aliases: kitsuAliases(meta, meta.name!) } : {}), ...(imdb ? { imdb } : {}), ...(id.kind === 'imdb' && japaneseAnimation(meta) ? { anime: true as const } : {}), at: Date.now() };
    if (cache.size >= CINEMETA_MAX) cache.delete(cache.keys().next().value!); // teto: sai o mais antigo
    cache.set(key, hit);
  }
  const title = hit.title;
  // Anime pelo IMDb (frente T): a mesma consulta de quem abre pelo catálogo de anime (Kitsu), se o anime-kitsu der o par.
  if (hit.anime && opts.viaKitsu !== false && id.kind === 'imdb' && id.season !== undefined && id.episode !== undefined) {
    const viaKitsu = await animeViaKitsu(id.id, id.season, id.episode, signal, f, attemptsMs, tmdb);
    if (viaKitsu) return viaKitsu;
  }
  const ptResult = await pt;
  let altTitles = ptResult.titles.filter(t => usableAltTitle(t, title));
  let missing = ptResult.missing;
  // pt-BR igual ao original ("Attack on Titan"): os sites usam o nome do Brasil ("Ataque dos Titãs").
  if (!altTitles.length && !missing && tmdb && ptResult.tmdbId && id.kind === 'imdb') {
    const kind = type === 'movie' ? 'movie' : 'tv';
    const info = ptCache.get(`${kind}:${id.id}`);
    const alts = ptResult.alts ?? (info ? await within(altFetch(`${kind}:${id.id}`, info, kind, tmdb), Math.min(ALT_WAIT_MS, tmdb.waitMs ?? ALT_WAIT_MS)) : []);
    if (alts) altTitles = alts.filter(t => usableAltTitle(t, title));
    else { missing = true; log?.(`tmdb:LENTO alternativos ${id.id} (segue sem o título PT; completa em segundo plano)`); }
  }
  // Filme em partes: o TMDB diz "Duna: Parte Dois" (ou "Parte II"), os sites brasileiros escrevem "Parte 2".
  if (type === 'movie') altTitles = [...new Set(altTitles.flatMap(t => [t, partAsDigit(t)]))];
  // Anime pelo IMDb (frente T): o romaji dos alternativos do TMDB vira apelido (Erai-raws/DKB só usam "Kusuriya no
  // Hitorigoto"). Só soma legendados: passou da espera, segue sem ele e a próxima consulta já o tem (sem `ptMissing`).
  let aliases: string[] = [];
  if (hit.anime && opts.romaji !== false && tmdb && ptResult.tmdbId && id.kind === 'imdb') {
    const kind = type === 'movie' ? 'movie' : 'tv';
    const info = ptCache.get(`${kind}:${id.id}`);
    if (info && !info.romaji) await within(altFetch(`${kind}:${id.id}`, info, kind, tmdb), Math.min(ALT_WAIT_MS, tmdb.waitMs ?? ALT_WAIT_MS));
    const seen = new Set([title, ...altTitles].map(normalize));
    aliases = (info?.romaji ?? []).filter(a => usableAltTitle(a, title) && !seen.has(normalize(a)));
  }
  const alt = { ...(altTitles.length ? { altTitles } : {}), ...(aliases.length ? { aliases } : {}), ...(missing ? { ptMissing: true as const } : {}), ...(hit.anime ? { anime: true as const } : {}) };
  if (id.kind === 'kitsu') {
    const episode = id.episode ?? 1;
    const asImdb = await animeAsImdb(hit, episode, signal, f, attemptsMs, tmdb);
    return { type: 'anime', id: key, title, ...(hit.aliases?.length ? { aliases: hit.aliases } : {}), year: hit.year, episode, ...(asImdb ? { asImdb } : {}) };
  }
  if (id.season !== undefined) return { type: 'series', id: id.id, title, ...alt, year: hit.year, season: id.season, episode: id.episode };
  const altYears = ptResult.year && hit.year && ptResult.year !== hit.year ? { altYears: [ptResult.year] } : {};
  return { type: 'movie', id: id.id, title, ...alt, year: hit.year, ...altYears };
}

/**
 * Anime → a consulta IMDb das fontes brasileiras (Cinemeta + título pt-BR do TMDB, com a temporada e o episódio
 * do IMDb). O romaji e os apelidos do Kitsu entram em `aliases` (o site às vezes usa "Sousou no Frieren").
 * Filme fica com o ano do Kitsu (estreia no Japão; o Cinemeta dá 2003 para Chihiro, os sites 2001).
 * Nunca lança: sem IMDb, episódio sem par ou Cinemeta falhando, a consulta de anime segue sem `asImdb`.
 */
async function animeAsImdb(hit: { title: string; year?: number; aliases?: string[]; imdb?: KitsuImdb }, episode: number, signal: AbortSignal, f: Fetcher, attemptsMs: number[], tmdb: TmdbOptions | undefined): Promise<Query | undefined> {
  const m = hit.imdb;
  if (!m) return undefined;
  const pair = m.kind === 'series' ? m.eps[episode] : undefined;
  if (m.kind === 'series' && !pair) return undefined;
  const t0 = Date.now();
  try {
    const q = await resolveQuery(m.kind, { kind: 'imdb', id: m.id, ...(pair ? { season: pair[0], episode: pair[1] } : {}) }, signal, f, attemptsMs.slice(0, 1), tmdb, { romaji: false, viaKitsu: false });
    const seen = new Set([normalize(q.title)]);
    const aliases = [hit.title, ...(hit.aliases ?? [])].filter(a => !seen.has(normalize(a)) && !!seen.add(normalize(a)) && usableAltTitle(a, q.title));
    return { ...q, ...(aliases.length ? { aliases } : {}), ...(m.kind === 'movie' && hit.year ? { year: hit.year } : {}) };
  } catch (error) {
    log?.(`metadados: anime→imdb:${describeFailure(error)} ${m.id} ${Date.now() - t0}ms`);
    return undefined;
  }
}

/** IMDb → Kitsu por episódio ("s:e" → [kitsu_id, kitsuEpisode]), lembrado por um dia. Falha não vai para o cache. */
const kitsuOfImdb = new Map<string, { eps: Record<string, [string, number]>; at: number }>();

/**
 * Anime aberto pelo IMDb → a consulta do Kitsu (frente T, 👤 14/11 "para todos"). Pelo IMDb o anime é série, e o
 * legendado de fansub vem só com o número ("Shingeki no Kyojin - 01"): numa série esse episódio incerto some (AoT
 * 1x1: 2 pelo IMDb, 5 pelo Kitsu; Demon Slayer 1x1: 2 e 12). O anime-kitsu dá, por episódio do IMDb, o `kitsu_id`
 * e o `kitsuEpisode` (medido em 14/11: AoT, Demon Slayer, Jujutsu S2, Frieren, Solo Leveling S2, One Piece,
 * Apotecária S3). A consulta do Kitsu já leva a do IMDb em `asImdb` (fontes brasileiras, /play).
 * Nunca lança: anime-kitsu fora, episódio sem par ou Kitsu falhando, segue a série do IMDb.
 */
async function animeViaKitsu(imdb: string, season: number, episode: number, signal: AbortSignal, f: Fetcher, attemptsMs: number[], tmdb: TmdbOptions | undefined): Promise<Query | undefined> {
  const t0 = Date.now();
  try {
    let map = kitsuOfImdb.get(imdb);
    if (!map || Date.now() - map.at > DAY) {
      const meta = await fetchMeta(`https://anime-kitsu.strem.fun/meta/series/${imdb}.json`, signal, f, attemptsMs.slice(0, 1));
      const videos = Array.isArray(meta.videos) ? (meta.videos as { season?: unknown; episode?: unknown; kitsu_id?: unknown; kitsuEpisode?: unknown }[]) : [];
      const eps: Record<string, [string, number]> = {};
      for (const v of videos) {
        const s = Number(v.season), e = Number(v.episode), k = String(v.kitsu_id ?? ''), ke = Number(v.kitsuEpisode);
        if (s > 0 && e > 0 && /^\d{1,8}$/.test(k) && ke > 0) eps[`${s}:${e}`] = [k, ke];
      }
      map = { eps, at: Date.now() };
      if (kitsuOfImdb.size >= KITSU_MAX) kitsuOfImdb.delete(kitsuOfImdb.keys().next().value!);
      kitsuOfImdb.set(imdb, map);
    }
    const pair = map.eps[`${season}:${episode}`];
    if (!pair) return undefined;
    const q = await resolveQuery('anime', { kind: 'kitsu', id: pair[0], episode: pair[1] }, signal, f, attemptsMs, tmdb);
    // O Kitsu tem de devolver este mesmo episódio do IMDb; senão a consulta do IMDb é a certa.
    if (q.asImdb?.id !== imdb || q.asImdb.season !== season || q.asImdb.episode !== episode) return undefined;
    return q;
  } catch (error) {
    log?.(`metadados: imdb→kitsu:${describeFailure(error)} ${imdb} ${Date.now() - t0}ms`);
    return undefined;
  }
}
