import { randomUUID } from 'node:crypto';
import { traces, newTrace,forkTrace, type SearchTrace, streamDecision, mediaEvidence, safeText, event } from './trace.js';
import { sourceFailure } from './source-policy.js';
import { mergeNative } from './providers/custom.js';
import { decodeConfig, ptVariants } from './config.js';
import { applyFilters, applyLimits, sortStreams,hideReadyEquivalents } from './filter.js';
import { toStremioStream, type StremioStream } from './format.js';
import { parseStremioId } from './ids.js';
import { resolveMeta } from './meta.js';
import type { Provider, Stream } from './types.js';
import { upstreamProvider } from './providers/upstream.js';
import { setTimeout as delay } from 'node:timers/promises';
import { createCustomProvider,readIndexedNative } from './providers/custom.js';
import type { SiteId } from './providers/sites.js';
import type { ResolveOptions } from './meta.js';
import type { StreamQuery } from './types.js';
import { siteStatuses, type SiteStatus } from './providers/sites.js';
import {thenkiriClient, type ThenkiriClient} from './providers/thenkiri.js';
import {telegramPublicClient,type TelegramPublicClient} from './providers/telegram-public.js';
import type {WeiClient} from './providers/wei.js';
import {classifyStream} from './media-classification.js';
import type {NativeDiscoveryStore} from './native-cache.js';
import type {NativeIndexWarmup} from './native-warmup.js';
export interface SearchDiagnostic {
    requestId?: string;
    trace?: SearchTrace;
    origin?: 'app' | 'test';
    stage?: 'metadata' | 'sources' | 'availability' | 'complete';
    state: 'searching' | 'complete' | 'invalid-id' | 'error';
    requestedAt: string;
    type: string;
    id?: string;
    title?: string;
    titlePt?: string;
    season?: number;
    episode?: number;
    tmdbRequested?: boolean;
    found?: number;
    returned?: number;
    removedByFilters?: number;
    removedByLimits?: number;
    hiddenEquivalentP2P?:number;
    seasonPacksWithoutHttp?: number;
    providerFailures?: number;
    durationMs?: number;
    responseMode?:'indexed'|'full';
    indexLookupMs?:number;
    deferredSources?:SiteId[];
    backgroundDiscovery?:'none'|'started'|'shared'|'busy'|'cooldown';
    revalidatingSources?:SiteId[];
    backgroundRevalidation?:'none'|'started'|'shared'|'busy'|'cooldown';
    sourceStatuses?: SiteStatus[];
    torboxConfigured?: boolean;
}
export interface HandlerDeps {
    telegramAccountSearch?:(query:StreamQuery,signal:AbortSignal)=>Promise<void|Stream[]>;
    thenkiri?: Pick<ThenkiriClient,'search'|'resolve'>;
    telegramPublic?: Pick<TelegramPublicClient,'search'>;
    wei?: Pick<WeiClient,'resolve'>;
    providers: Provider[];
    resolve?: typeof resolveMeta;
    providerTimeoutMs?: number;
    /** Fontes fixadas no arquivo local; não são colocadas na URL pública. */
    upstreamAddons?: string[];
    torrentSites?: SiteId[];
    siteFetch?:typeof fetch;
    siteTimeouts?:Partial<Record<SiteId,number>>;
    nativeCache?:NativeDiscoveryStore;
    nativeWarmup?:NativeIndexWarmup;
    indexFirst?:boolean;
    metaOptions?: ResolveOptions;
    prepareStreams?: (streams: Stream[], query: StreamQuery) => Stream[] | Promise<Stream[]>;
    /** Diagnóstico sem credenciais, URLs de fontes ou mensagens externas. */
    onSearch?: (diagnostic: SearchDiagnostic) => void;
}
/** Orquestra: id -> metadados -> provedores em paralelo -> filtro/ordem/limite -> formato Stremio. */
async function runHandleStream(configSegment: string, type: string, rawId: string, deps: HandlerDeps): Promise<{
    streams: StremioStream[];
}> {
    const started = Date.now();
    const parsed = parseStremioId(type, rawId);
    const diagnostic: SearchDiagnostic = { requestId: randomUUID(), stage: 'metadata', trace: traces.getStore(), state: parsed ? 'searching' : 'invalid-id', requestedAt: new Date(started).toISOString(), type: parsed?.type ?? 'unsupported', ...(parsed ? { id: parsed.rawId, season: parsed.season, episode: parsed.episode } : {}) };
    const emit = () => {
        try {
            deps.onSearch?.(structuredClone(diagnostic));
        }
        catch { /* diagnóstico não interrompe a busca */ }
    };
    emit();
    if (!parsed)
        return { streams: [] };
    try {
        const cfg = decodeConfig(configSegment);
        diagnostic.tmdbRequested = !!(cfg.tmdbKey || deps.metaOptions?.tmdbKey);
        const query = await (deps.resolve ?? resolveMeta)(parsed, { ...deps.metaOptions, episodeOrder:cfg.episodeOrder, ptVariants: ptVariants(cfg), ...(cfg.tmdbKey ? { tmdbKey: cfg.tmdbKey } : {}), onStatus: (service, state) => {
                const trace = traces.getStore();
                if (trace)
                    trace.services[service] = state;
            } });
        const contextTrace=traces.getStore();
        if(contextTrace&&query.workMedia)contextTrace.category={value:query.workMedia.category,status:query.workMedia.category==='unknown'?'unknown':'indicated',source:query.workMedia.source};
        if(contextTrace&&query.episodeMapping)contextTrace.numbering={...contextTrace.numbering,mapping:query.episodeMapping.status,details:query.episodeMapping};
        diagnostic.title = query.title ? safeText(query.title) : undefined;
        diagnostic.titlePt = query.titlePt || query.titlePtPT ? safeText(query.titlePt ?? query.titlePtPT!) : undefined;
        emit();
        const timeout = deps.providerTimeoutMs ?? 15000;
        const sources = [...new Set([...(deps.upstreamAddons ?? []), ...cfg.upstreamAddons])];
        const sites = cfg.overrideTorrentSites ? cfg.torrentSites : [...new Set([...(deps.torrentSites ?? []), ...cfg.torrentSites])];
        diagnostic.stage = 'sources';
        emit();
        const httpProviders:Provider[]=cfg.httpSources.includes('thenkiri')?[{id:'thenkiri',search:(q,s)=>(deps.thenkiri??thenkiriClient).search(q,s)}]:[];
        if(cfg.httpSources.includes('telegram-public'))httpProviders.push({id:'telegram-public',search:(q,s)=>(deps.telegramPublic??telegramPublicClient).search(q,s,cfg.telegramPublicChannels)});
        if(deps.telegramAccountSearch)httpProviders.push({id:'telegram-account',search:async(q,s)=>await deps.telegramAccountSearch!(q,s)??[]});
        const eligibleSites=sites.filter(id=>!cfg.excludedProviders.some(x=>x.toLowerCase()===id.toLowerCase()));
        const searchProviders=(list:Provider[])=>Promise.allSettled(list.filter(p=>{const excluded=cfg.excludedProviders.some(x=>x.toLowerCase()===p.id.toLowerCase());if(excluded)event('source','PROVIDER_EXCLUDED','rejected',undefined,p.id);return!excluded;}).map(async p=>{
            const controller=new AbortController();
            const work=Promise.resolve().then(()=>p.search(query,controller.signal));
            const deadline=delay(deps.siteTimeouts?.[p.id as SiteId]??timeout,undefined,{signal:controller.signal}).then(async()=>{controller.abort(new DOMException('Prazo da fonte','TimeoutError'));await delay(0);throw Error('Timeout da fonte');});
            try{return await Promise.race([work,deadline]);}
            catch(error){event('source',controller.signal.aborted?'TIMEOUT':sourceFailure(error).code,'unknown',undefined,p.id);throw error;}
            finally{controller.abort();}
        }));
        // Explicit external/HTTP/account providers remain in the current response.
        // Their own deadlines still apply; only missing public native sites can be deferred.
        const requiredPromise=searchProviders([...deps.providers,...httpProviders,...sources.map(upstreamProvider)]);
        const processResults=async(raw:Stream[],notify=true)=>{
            for(const stream of raw){classifyStream(stream,query);mediaEvidence(stream,Array.isArray(stream.extra?.languages)&&stream.extra.languages.some(v=>typeof v==='string'&&!!v.trim()));streamDecision(stream,'discovery','DISCOVERED','accepted');}
            const all=mergeNative(raw);
            if(notify){diagnostic.stage='availability';emit();}
            const prepared=(deps.prepareStreams?await deps.prepareStreams(all,query):all).map(s=>classifyStream(s,query));
            for(const stream of prepared)mediaEvidence(stream);
            const playable=prepared.filter(stream=>{const ok=(!stream.httpSource||!!stream.url)&&((!stream.seasonPack&&!stream.requiresFileSelection)||!!stream.url);if(!ok)streamDecision(stream,'file','FILE_SELECTION_REQUIRES_HTTP','rejected');return ok;});
            const filtered=applyFilters(playable,cfg,(s,code)=>streamDecision(s,'filter',code,'rejected'),query);
            const limited=applyLimits(sortStreams(filtered,cfg),cfg,(s,code)=>streamDecision(s,'limit',code,'rejected'));
            const out=hideReadyEquivalents(limited,cfg,(s,code)=>streamDecision(s,'presentation',code,'rejected'));
            for(const stream of out)streamDecision(stream,'delivery','DELIVERED','accepted');
            const counts={raw:raw.length,deduplicated:raw.length-all.length,discovered:all.length,prepared:prepared.length,playable:playable.length,filtered:filtered.length,removedByFilter:playable.length-filtered.length,removedByLimit:filtered.length-limited.length,hiddenEquivalentP2P:limited.length-out.length,returned:out.length};
            const trace=traces.getStore();if(trace)Object.assign(trace.counts,counts);
            return{out,counts};
        };
        const complete=(result:Awaited<ReturnType<typeof processResults>>,providerFailures:number)=>{
            const {counts,out}=result;
            Object.assign(diagnostic,{state:'complete',stage:'complete',found:counts.discovered,returned:out.length,removedByFilters:counts.removedByFilter,removedByLimits:counts.removedByLimit,hiddenEquivalentP2P:counts.hiddenEquivalentP2P,seasonPacksWithoutHttp:counts.prepared-counts.playable,providerFailures,durationMs:Date.now()-started});
            diagnostic.sourceStatuses=traces.getStore()?.sources.filter(status=>sites.includes(status.id))||[];emit();return{streams:out.map(toStremioStream)};
        };
        diagnostic.responseMode='full';
        if(deps.indexFirst!==false&&deps.nativeCache&&deps.nativeWarmup){
            const indexTrace=newTrace();
            const probeStarted=Date.now();
            const indexed=await traces.run(indexTrace,()=>readIndexedNative(eligibleSites,query,deps.nativeCache!,deps.siteFetch));
            diagnostic.indexLookupMs=Date.now()-probeStarted;
            if(indexed.streams.length){
                const missing=eligibleSites.filter(id=>!indexed.hits.includes(id));
                const background=deps.nativeWarmup.schedule(missing,query,{cache:deps.nativeCache,fetcher:deps.siteFetch,timeouts:deps.siteTimeouts,timeoutMs:timeout});
                const stale=indexTrace.sources.filter(s=>Date.now()-Date.parse(s.observedAt??s.checkedAt)>=6*60*60*1000).map(s=>s.id);
                const revalidation=deps.nativeWarmup.schedule(stale,query,{cache:deps.nativeCache,fetcher:deps.siteFetch,timeouts:deps.siteTimeouts,timeoutMs:timeout,forceRefresh:true});
                const required=await requiredPromise;
                const probe=forkTrace(contextTrace??newTrace());probe.sources.push(...indexTrace.sources);
                const result=await traces.run(probe,()=>processResults([...indexed.streams,...required.flatMap(r=>r.status==='fulfilled'?r.value:[])],false)).catch(()=>undefined);
                if(result?.out.length){
                    if(contextTrace)Object.assign(contextTrace,probe);
                    diagnostic.responseMode='indexed';diagnostic.deferredSources=missing;diagnostic.backgroundDiscovery=background;
                    diagnostic.revalidatingSources=stale;diagnostic.backgroundRevalidation=revalidation;
                    return complete(result,Math.max(required.filter(r=>r.status==='rejected').length,probe.sources.filter(s=>!s.ok).length));
                }
            }
        }
        const nativePromise=searchProviders(sites.map(site=>createCustomProvider([site],deps.siteFetch,true,deps.siteTimeouts?.[site],deps.nativeCache)));
        const settled=[...await requiredPromise,...await nativePromise];
        const result=await processResults(settled.flatMap(r=>r.status==='fulfilled'?r.value:[]));
        return complete(result,Math.max(settled.filter(r=>r.status==='rejected').length,traces.getStore()?.sources.filter(s=>!s.ok).length||0));
    }
    catch (error) {
        diagnostic.state = 'error';
        diagnostic.durationMs = Date.now() - started;
        emit();
        throw error;
    }
}
export function handleStream(...args: Parameters<typeof runHandleStream>) { const trace = newTrace(); return traces.run(trace, async () => { try {
    return await runHandleStream(...args);
}
finally {
    trace.closed = true;
} }); }
