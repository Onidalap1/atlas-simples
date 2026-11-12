import type { StreamQuery, TitleAlias } from './types.js';
import { createHash } from 'node:crypto';
import { serviceEvent, nameObservation, traces, type NameObservation } from './trace.js';
import { resolveEpisodeMapping, clearEpisodeMappingCache, catalogObservation, catalogSnapshotValid, type CatalogEpisode } from './episode-mapping.js';
import {workMedia} from './media-classification.js';
import {tvmazeMetadata,clearTvmazeMetadata} from './tvmaze-meta.js';
const CINEMETA = 'https://v3-cinemeta.strem.io/meta';
const KITSU = 'https://anime-kitsu.strem.fun/meta';
const TMDB = 'https://api.themoviedb.org/3';
const TTL = 6 * 60 * 60 * 1000;
type Fetch = typeof fetch;
type Meta = Partial<Pick<StreamQuery, 'title' | 'year' | 'titlePt' | 'titlePtPT' | 'titleOriginal' | 'aka' | 'aliases'|'workMedia'>> & { tmdbSeriesId?:number; catalog?:CatalogEpisode[]; catalogComplete?:boolean; catalogObservation?:number };
export interface ResolveOptions {
    onStatus?: (service: string, state: string) => void;
    fetch?: Fetch;
    /** chave v3 (api_key) ou token v4 (começa com "eyJ"). Nunca é registrada em log. */
    tmdbKey?: string;
    /** variantes de português a buscar; padrão ['pt-BR'] */
    ptVariants?: ('pt-BR' | 'pt-PT')[];
    episodeOrder?: 'strict' | 'cinemeta';
}
const cache = new Map<string, {
    at: number;
    v: Meta;
    names: NameObservation[];
}>();
const yearOf = (raw: unknown): number | undefined => {
    const n = raw ? Number.parseInt(String(raw), 10) : Number.NaN;
    return Number.isFinite(n) ? n : undefined;
};
async function getJson<T>(f: Fetch, url: string, headers?: Record<string, string>): Promise<T | null> {
    const service = url.startsWith(TMDB) ? 'tmdb' : url.startsWith(KITSU) ? 'kitsu' : 'cinemeta';
    const operation = service === 'tmdb' ? (url.includes('alternative_titles') ? 'alternative_titles' : url.includes('language=pt-PT') ? 'find_ptPT' : 'find_ptBR') : 'base';
    try {
        const res = await f(url, { signal: AbortSignal.timeout(4000), ...(headers ? { headers } : {}) });
        if (!res.ok) {
            serviceEvent({ service, operation, state: 'http_error', httpStatus: res.status });
            await res.body?.cancel();
            return null;
        }
        try {
            const data = await res.json() as T;
            serviceEvent({ service, operation, state: 'ok', httpStatus: res.status });
            return data;
        }
        catch {
            serviceEvent({ service, operation, state: 'parse_error', httpStatus: res.status });
            return null;
        }
    }
    catch (error) {
        serviceEvent({ service, operation, state: (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'network_error' });
        return null;
    }
}
async function fromCinemeta(q: StreamQuery, f: Fetch, observe: (value: NameObservation) => void): Promise<Meta> {
    const observation=catalogObservation();
    const url = q.idKind === 'imdb'
        ? `${CINEMETA}/${q.type === 'movie' ? 'movie' : 'series'}/${q.id}.json`
        : `${KITSU}/anime/kitsu:${q.id}.json`;
    const body = await getJson<{
        meta?: {
            id?: string;
            name?: string;
            year?: string | number;
            releaseInfo?: string;
            videos?: {id?:string;season?:number;episode?:number;released?:string}[];
            genres?:string[];genre?:string[];country?:string|string[];language?:string|string[];
        };
    }>(f, url);
    const v: Meta = {};
    if(body?.meta?.id===q.id||q.idKind==='kitsu'&&body?.meta?.id===`kitsu:${q.id}`){
        const m=body!.meta!;const list=(x:string|string[]|undefined)=>Array.isArray(x)?x:typeof x==='string'?x.split(/,\s*/):[];
        v.workMedia=workMedia({source:q.idKind==='kitsu'?'kitsu':'cinemeta',type:q.type,countries:list(m.country),genres:m.genres??m.genre??[],originalLanguages:list(m.language)});
    }
    if (body?.meta?.name) {
        v.title = body.meta.name;
        observe({ name: v.title, role: 'base', source: q.idKind === 'imdb' ? 'cinemeta' : 'kitsu', origin: 'returned' });
    }
    const year = yearOf(body?.meta?.year ?? body?.meta?.releaseInfo);
    if (year !== undefined)
        v.year = year;
    if(q.idKind==='imdb' && q.type!=='movie' && body?.meta?.id===q.id && Array.isArray(body?.meta?.videos)) {
        v.catalogObservation=observation;
        v.catalogComplete=catalogSnapshotValid(body.meta.videos,q.id);
        if(v.catalogComplete)v.catalog=body.meta.videos.map(ep=>({id:ep.id!,season:ep.season!,episode:ep.episode!,...(typeof ep.released==='string'?{released:ep.released}:{})}));
    }
    return v;
}
interface TmdbFind {
    movie_results?: {
        id: number;
        title?: string;
        original_title?: string;
        release_date?: string;
    }[];
    tv_results?: {
        id: number;
        name?: string;
        original_name?: string;
        first_air_date?: string;
    }[];
}
interface TmdbAlt {
    titles?: {
        title: string;
        iso_3166_1?: string;
        type?: string;
    }[]; // filmes
    results?: {
        title: string;
        iso_3166_1?: string;
        type?: string;
    }[]; // séries
}
/** Títulos via TMDB (somente ids tt…). Devolve {} se a chave faltar ou a API falhar. */
async function fromTmdb(q: StreamQuery, f: Fetch, key: string, variants: ('pt-BR' | 'pt-PT')[], observe: (value: NameObservation) => void): Promise<Meta> {
    if (q.idKind !== 'imdb')
        return {};
    const bearer = key.startsWith('eyJ');
    const headers = bearer ? { Authorization: `Bearer ${key}` } : undefined;
    const auth = bearer ? '' : `&api_key=${encodeURIComponent(key)}`;
    const lang1 = variants[0] ?? 'pt-BR';
    const found = await getJson<TmdbFind>(f, `${TMDB}/find/${q.id}?external_source=imdb_id&language=${lang1}${auth}`, headers);
    const isMovie = q.type === 'movie';
    const hit = isMovie ? found?.movie_results?.[0] : found?.tv_results?.[0];
    if (!hit) {
        if (found)
            serviceEvent({ service: 'tmdb', operation: 'find', state: 'no_match' });
        return {};
    }
    const m = hit as Record<string, string | number | undefined>;
    const titlePt = (isMovie ? m.title : m.name) as string | undefined;
    const titleOriginal = (isMovie ? m.original_title : m.original_name) as string | undefined;
    if (titlePt)
        observe({ name: titlePt, role: 'localized', source: 'tmdb', localeRequested: lang1, origin: 'returned' });
    if (titleOriginal)
        observe({ name: titleOriginal, role: 'original', source: 'tmdb', origin: 'returned' });
    const year = yearOf(String(isMovie ? (m.release_date ?? '') : (m.first_air_date ?? '')).slice(0, 4));
    const [alt,details] = await Promise.all([
        getJson<TmdbAlt>(f, `${TMDB}/${isMovie ? 'movie' : 'tv'}/${hit.id}/alternative_titles?x=1${auth}`, headers),
        getJson<{id?:number;original_language?:string;origin_country?:string[];production_countries?:{iso_3166_1?:string}[];genres?:{name?:string}[]}>(f,`${TMDB}/${isMovie?'movie':'tv'}/${hit.id}?language=en${auth}`,headers),
    ]);
    const names = [titlePt, titleOriginal, ...(alt?.titles ?? alt?.results ?? []).map((t) => t.title)];
    for (const item of (alt?.titles ?? alt?.results ?? []).slice(0, 80))
        if (item.title)
            observe({ name: item.title, role: 'alternative', source: 'tmdb', country: item.iso_3166_1, type: item.type, origin: 'returned' });
    const aka = [...new Set(names.filter((n): n is string => !!n && n.trim() !== '').map((n) => n.trim()))];
    const v: Meta = { aka };
    if((isMovie?found?.movie_results:found?.tv_results)?.length===1&&details?.id===hit.id)v.workMedia=workMedia({source:'tmdb',type:q.type,countries:details.origin_country??(Array.isArray(details.production_countries)?details.production_countries.flatMap(c=>c?.iso_3166_1?[c.iso_3166_1]:[]):[]),genres:Array.isArray(details.genres)?details.genres.flatMap(g=>g?.name?[g.name]:[]):[],originalLanguages:typeof details.original_language==='string'?[details.original_language]:[]});
    if(!isMovie && found?.tv_results?.length===1 && Number.isSafeInteger(hit.id) && hit.id>0) v.tmdbSeriesId=hit.id;
    if (titlePt)
        v.titlePt = titlePt;
    if (variants.includes('pt-PT') && variants[0] !== 'pt-PT') {
        const other = await getJson<TmdbFind>(f, `${TMDB}/find/${q.id}?external_source=imdb_id&language=pt-PT${auth}`, headers);
        const o = (isMovie ? other?.movie_results?.[0] : other?.tv_results?.[0]) as Record<string, string> | undefined;
        const t = isMovie ? o?.title : o?.name;
        if (t) {
            v.titlePtPT = t;
            observe({ name: t, role: 'localized', source: 'tmdb', localeRequested: 'pt-PT', origin: 'returned' });
        }
    }
    if (variants[0] === 'pt-PT' && titlePt) {
        v.titlePtPT = titlePt;
        delete v.titlePt;
    }
    if (titleOriginal)
        v.titleOriginal = titleOriginal;
    if (year !== undefined)
        v.year = year;
    return v;
}
/**
 * Preenche título/ano (Cinemeta ou Kitsu) e, com chave TMDB, titlePt/titleOriginal/aka.
 * Qualquer falha de rede é silenciosa: devolve a query com o que foi possível obter.
 */
export async function resolveMeta(q: StreamQuery, opts: ResolveOptions = {}): Promise<StreamQuery> {
    const notify = (service: string, state: string) => { try {
        opts.onStatus?.(service, state);
    }
    catch { /* Observation must not change metadata resolution. */ } };
    const f = opts.fetch ?? fetch;
    const complete = async (meta: Meta):Promise<StreamQuery> => {
        const {catalog,tmdbSeriesId,catalogComplete,catalogObservation,...publicMeta}=meta;
        const result={...q,...publicMeta};
        if(catalogComplete&&catalog?.length)result.seriesCatalog={source:'cinemeta',seasons:[...new Set(catalog.filter(e=>e.season>0).map(e=>e.season))],requestedEpisodeKnown:catalog.some(e=>e.season===q.season&&e.episode===q.episode)};
        const mapping=await resolveEpisodeMapping(result,{order:opts.episodeOrder,tmdbId:tmdbSeriesId,catalog,catalogComplete,catalogObservation,key:opts.tmdbKey,fetch:f});
        return mapping?{...result,episodeMapping:mapping}:result;
    };
    // A impressão da chave separa tentativas com credenciais diferentes sem guardá-la na chave do Map.
    const variants = opts.ptVariants?.length ? opts.ptVariants : (['pt-BR'] as ('pt-BR' | 'pt-PT')[]);
    const cacheKey = `${q.type}:${q.idKind}:${q.id}:${opts.tmdbKey ? 'tmdb:' + createHash('sha256').update(opts.tmdbKey).digest('hex') + ':' + variants.join('+') : 'base'}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < TTL) {
        notify('cache', 'ok');
        serviceEvent({ service: 'metadata', operation: 'reuse', state: 'cached' });
        for (const name of hit.names)
            nameObservation({ ...name, origin: 'cache' });
        return complete(hit.v);
    }
    const names: NameObservation[] = [];
    const observe = (value: NameObservation) => { if (names.length < 100)
        names.push(value); nameObservation(value); };
    const [base, tmdb] = await Promise.all([
        fromCinemeta(q, async (input, init) => { try {
            const r = await f(input, init);
            notify(q.idKind === 'imdb' ? 'cinemeta' : 'kitsu', r.ok ? 'ok' : `http_${r.status}`);
            return r;
        }
        catch (error) {
            notify(q.idKind === 'imdb' ? 'cinemeta' : 'kitsu', 'unavailable');
            throw error;
        } }, observe),
        opts.tmdbKey ? fromTmdb(q, async (input, init) => { try {
            const r = await f(input, init);
            notify('tmdb', r.ok ? 'ok' : `http_${r.status}`);
            return r;
        }
        catch (error) {
            notify('tmdb', 'unavailable');
            throw error;
        } }, opts.tmdbKey, variants, observe) : Promise.resolve({} as Meta),
    ]);
    let v: Meta = { ...base, ...tmdb, ...(base.title ? { title: base.title } : {}) };
    if(!q.title&&!q.titlePt&&!q.titleOriginal&&!v.title&&!v.titlePt&&!v.titleOriginal&&q.type!=='movie'&&q.idKind==='imdb'){
        const fallback=await tvmazeMetadata(f).resolve({...q,...(v.year?{year:v.year}:{})});notify('tvmaze',fallback.state);serviceEvent({service:'tvmaze',operation:'exact_imdb_fallback',state:fallback.state});
        if(fallback.meta){v={...v,...fallback.meta,catalogComplete:false};for(const alias of fallback.meta.aliases??[])observe({...alias,origin:'returned'});}
    }
    const roleOrder = { localized: 0, base: 1, original: 2, alternative: 3 };
    if (names.length) v.aliases = names.map(({ origin: _origin, localeConfirmed: _confirmed, ...name }) => name as TitleAlias)
        .sort((a,b) => roleOrder[a.role]-roleOrder[b.role] || a.source.localeCompare(b.source) || (a.localeRequested ?? '').localeCompare(b.localeRequested ?? '') || a.name.localeCompare(b.name) || (a.country ?? '').localeCompare(b.country ?? '') || (a.type ?? '').localeCompare(b.type ?? ''));
    if (v.title||v.titlePt||v.titleOriginal||v.year||v.tmdbSeriesId||v.catalog?.length) {
        if (cache.size >= 1000)
            cache.delete(cache.keys().next().value!);
        const partial = v.catalogComplete===false || !!opts.tmdbKey&&(!v.titlePt&&!v.titlePtPT||v.workMedia?.source!=='tmdb');
        cache.set(cacheKey, { at: Date.now() - (partial ? TTL - 30000 : 0), v, names });
    }
    return complete(v);
}
export function clearMetaCache(): void {
    cache.clear();
    clearEpisodeMappingCache();
    clearTvmazeMetadata();
}
