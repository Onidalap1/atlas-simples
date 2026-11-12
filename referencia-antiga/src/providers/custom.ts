import type { Provider, Stream, StreamQuery } from '../types.js';
import { SITES, searchSite, type SiteId } from './sites.js';
import { sourceFetch } from '../source-network.js';
import { traces, newTrace, type SearchTrace, traceBindings, importTrace, streamDecision, bindStream } from '../trace.js';
import { sourceFailure, SourceFailure } from '../source-policy.js';
import type {NativeDiscoveryStore,NativeObservation} from '../native-cache.js';
import {isBluDVBrowserFetch,isPublicBluDVBrowserFetch} from './bludv-browser.js';
interface Result {
    streams: Stream[];
    trace: SearchTrace;
    bindings: Map<string, string>;
}
const cache = new Map<string, {
    until: number;
    result: Result;
}>();
interface Job {
    promise: Promise<Result>;
    trace: SearchTrace;
    partial: Stream[];
    controller: AbortController;
    consumers: number;
    done: boolean;
}
const pending = new Map<string, Job>();
const observed=(result:Result)=>Math.max(0,...result.trace.sources.map(s=>Date.parse(s.observedAt??s.checkedAt)||0));
const fetchIds = new WeakMap<typeof fetch, number>();
let nextFetchId = 0;
export function mergeNative(streams: Stream[]): Stream[] {
    const unique = new Map<string, Stream>();
    const external: Stream[] = [];
    for (const s of streams) {
        if (!s.display || !s.extra?.infoHash) {
            external.push(s);
            continue;
        }
        const key = String(s.extra.infoHash) + ':' + String(s.extra.fileIdx ?? '') + ':' + JSON.stringify(s.episodeSelection ?? null);
        const old = unique.get(key);
        if (old) {
            const evidence=(item:Stream):NonNullable<Stream['mediaHints']>=>[
                ...(item.languages||[]).map(language=>item.mediaHints?.find(h=>h.kind==='audio'&&h.language===language)??{kind:'audio'as const,language,provider:item.provider,source:Array.isArray(item.extra?.languages)&&item.extra.languages.length?'provider-field'as const:'release-label'as const}),
                ...(item.subtitleLanguages||[]).map(language=>item.mediaHints?.find(h=>h.kind==='subtitle'&&h.language===language)??{kind:'subtitle'as const,language,provider:item.provider,source:'release-label'as const}),
                ...(item.mediaHints||[]),
            ];
            const hints=[...evidence(old),...evidence(s)];
            old.provenance = [...new Set([...(old.provenance || [old.provider]), ...(s.provenance || [s.provider])])];
            old.languages=[...new Set([...(old.languages||[]),...(s.languages||[])])];
            old.subtitleLanguages=[...new Set([...(old.subtitleLanguages||[]),...(s.subtitleLanguages||[])])];
            if(s.display?.audioEvidence&&old.display)old.display.audioEvidence=s.display.audioEvidence;
            if(hints.length)old.mediaHints=[...new Map(hints.map(h=>[JSON.stringify(h),h])).values()].slice(0,60);
            streamDecision(s, 'deduplication', 'DUPLICATE_MERGED', 'accepted');
        }
        else {
            const copy = structuredClone(s);
            bindStream(s, copy);
            unique.set(key, copy);
        }
    }
    return [...unique.values(), ...external];
}
function snapshot(job: Job): Result { return { streams: structuredClone(job.partial), trace: structuredClone(job.trace), bindings: traceBindings(job.trace) }; }
function consume(job: Job, signal: AbortSignal, id: SiteId): Promise<Result> {
    return new Promise(resolve => {
        job.consumers++;
        let settled = false;
        const finish = (result: Result) => { if (settled)
            return; settled = true; signal.removeEventListener('abort', abort); job.consumers--; if (!job.consumers && !job.done)
            job.controller.abort(new DOMException('Sem consumidores', 'AbortError')); resolve(result); };
        const abort = () => { const result = snapshot(job); const issue = sourceFailure(signal.reason, signal); const now = new Date().toISOString(); result.trace.sources = result.trace.sources.filter(s => s.id !== id); result.trace.sources.push({ id, ok: false, message: issue.message, code: issue.code, coverage: 'partial', checkedAt: now, observedAt: now, origin: 'live' }); finish(result); };
        if (signal.aborted) {
            abort();
            return;
        }
        signal.addEventListener('abort', abort, { once: true });
        job.promise.then(finish);
    });
}
async function diskObservation(store:NativeDiscoveryStore,id:SiteId,query:StreamQuery,mode:'http'|'browser',signal:AbortSignal):Promise<NativeObservation|undefined>{
    const bounded=AbortSignal.any([signal,AbortSignal.timeout(250)]);
    return new Promise(resolve=>{
        if(bounded.aborted)return resolve(undefined);
        const stop=()=>resolve(undefined);bounded.addEventListener('abort',stop,{once:true});
        Promise.resolve().then(()=>store.get(SITES[id],query,mode,bounded)).then(resolve,()=>resolve(undefined)).finally(()=>bounded.removeEventListener('abort',stop));
    });
}
/** Bounded index-only probe. Never starts a source request on a miss. */
export async function readIndexedNative(siteIds:SiteId[],query:StreamQuery,store:NativeDiscoveryStore,fetcher:typeof fetch=sourceFetch,signal:AbortSignal=AbortSignal.timeout(300)){
    if(fetcher!==sourceFetch&&!isPublicBluDVBrowserFetch(fetcher))return{streams:[]as Stream[],hits:[]as SiteId[]};
    const records=await Promise.all(siteIds.map(async id=>({id,observation:await diskObservation(store,id,query,id==='bludv'&&isBluDVBrowserFetch(fetcher)?'browser':'http',signal)})));
    const streams:Stream[]=[],hits:SiteId[]=[];
    for(const {id,observation}of records){if(!observation?.streams.length||signal.aborted)continue;hits.push(id);streams.push(...observation.streams);const observedAt=new Date(observation.observedAt).toISOString();traces.getStore()?.sources.push({id,ok:true,code:'OK',coverage:'complete',message:'Descoberta pública recuperada do índice; disponibilidade verificada separadamente.',checkedAt:observedAt,observedAt,servedAt:new Date().toISOString(),origin:'cache',cacheStorage:'disk',requests:0});}
    return{streams,hits};
}
export function createCustomProvider(siteIds: SiteId[], fetcher: typeof fetch = sourceFetch, shared = fetcher === sourceFetch, timeoutMs = 14500, nativeCache?:NativeDiscoveryStore,forceRefresh=false): Provider {
    return { id: siteIds.length === 1 ? siteIds[0]! : 'custom', async search(query, signal) {
            const jobs = siteIds.map(async (id) => {
                if (signal.aborted) {
                    const caller = traces.getStore();
                    if (caller && !caller.closed) {
                        const issue = sourceFailure(signal.reason, signal);
                        const now = new Date().toISOString();
                        caller.sources.push({ id, ok: false, message: issue.message, code: issue.code, coverage: 'unknown', checkedAt: now, observedAt: now });
                    }
                    return [];
                }
                if (!fetchIds.has(fetcher))
                    fetchIds.set(fetcher, ++nextFetchId);
                const normalKey=JSON.stringify([fetchIds.get(fetcher),SITES[id],query]);
                const key=normalKey+(forceRefresh?':refresh':'');
                let result: Result;
                let origin: 'live' | 'cache' | 'shared' = 'live';
                const hit = shared&&!forceRefresh ? cache.get(key) : undefined;
                if (hit && hit.until > Date.now()) {
                    result = structuredClone(hit.result);
                    result.trace.sources=result.trace.sources.map(source=>({...source,cacheStorage:'memory' as const}));
                    origin = 'cache';
                }
                else {
                    const persistence=nativeCache&&(fetcher===sourceFetch||isPublicBluDVBrowserFetch(fetcher))?nativeCache:undefined;
                    const mode=id==='bludv'&&isBluDVBrowserFetch(fetcher)?'browser':'http';
                    const disk=persistence?await diskObservation(persistence,id,query,mode,signal):undefined;
                    if(signal.aborted){
                        const caller=traces.getStore();if(caller&&!caller.closed){const issue=sourceFailure(signal.reason,signal),now=new Date().toISOString();caller.sources.push({id,ok:false,message:issue.message,code:issue.code,coverage:'unknown',checkedAt:now,observedAt:now,origin:'live'});}return[];
                    }
                    if(disk&&!forceRefresh){
                        const trace=newTrace(),observedAt=new Date(disk.observedAt).toISOString();
                        trace.sources.push({id,ok:true,code:'OK',coverage:'complete',message:'Descoberta pública reaproveitada do índice local; disponibilidade e reprodução não confirmadas pelo índice.',checkedAt:observedAt,observedAt,origin:'cache',cacheStorage:'disk',requests:0});
                        trace.counts['disk:'+id]=disk.streams.length;trace.counts['raw:'+id]=disk.streams.length;
                        result={streams:disk.streams,trace,bindings:new Map()};origin='cache';
                        if(shared){if(cache.size>=200)cache.delete(cache.keys().next().value!);cache.set(key,{until:disk.until,result:structuredClone(result)});}
                        const caller=traces.getStore();if(caller)importTrace(caller,result.trace,result.bindings,origin);
                        return structuredClone(result.streams);
                    }
                    let running = shared ? pending.get(key) : undefined;
                    if (running?.controller.signal.aborted) {
                        pending.delete(key);
                        running = undefined;
                    }
                    if (running)
                        origin = 'shared';
                    if (!running) {
                        const trace = newTrace();
                        // Admit before launching any network work.
                        if (shared && pending.size >= 100) {
                            const issue = new SourceFailure('BUSY');
                            const now = new Date().toISOString();
                            trace.sources.push({ id, ok: false, message: issue.message, code: issue.code, coverage: 'unknown', checkedAt: now, observedAt: now });
                            result = { streams: [], trace, bindings: new Map() };
                            const caller = traces.getStore();
                            if (caller)
                                importTrace(caller, result.trace, result.bindings, 'live');
                            return [];
                        }
                        const job: Job = { trace, partial: [], promise: undefined!, controller: new AbortController(), consumers: 0, done: false };
                        running = job;
                        job.promise = Promise.resolve().then(() => traces.run(trace, async () => {
                            try {
                                const jobSignal = AbortSignal.any([job.controller.signal, AbortSignal.timeout(timeoutMs)]);
                                jobSignal.throwIfAborted();
                                job.partial = await searchSite(SITES[id], query, jobSignal, fetcher, streams => { job.partial = [...streams]; });
                            }
                            catch (error) {
                                const issue = sourceFailure(error);
                                const now = new Date().toISOString();
                                trace.sources.push({ id, ok: false, message: issue.message, code: issue.code, coverage: 'partial', checkedAt: now, observedAt: now });
                            }
                            job.done = true;
                            const result = snapshot(job);
                            const source=result.trace.sources.find(source=>source.id===id);
                            if(forceRefresh&&!job.controller.signal.aborted&&source?.ok&&source.coverage==='complete'&&(source.code==='OK'||source.code==='EMPTY')){
                                const observedAt=Date.parse(source.observedAt??source.checkedAt);
                                const applied=persistence?await Promise.resolve().then(()=>result.streams.length?persistence.put(SITES[id],query,mode,result.streams,observedAt,{expectedObservedAt:disk?.observedAt??null}):persistence.invalidate?.(SITES[id],query,mode,disk?.observedAt,observedAt)).catch(()=>false):true;
                                const cached=cache.get(normalKey),cachedAt=Math.max(...(cached?.result.trace.sources.map(s=>Date.parse(s.observedAt??s.checkedAt))??[0]));
                                if(applied===true&&cachedAt<=observedAt){if(shared){if(cache.size>=200&&!cache.has(normalKey))cache.delete(cache.keys().next().value!);cache.set(normalKey,{until:Date.now()+(result.streams.length?600000:30000),result:structuredClone(result)});}else cache.delete(normalKey);}
                            }
                            if(!forceRefresh&&persistence&&!job.controller.signal.aborted&&source?.ok&&source.code==='OK'&&source.coverage==='complete'&&result.streams.length){
                                const observedAt=Date.parse(source.observedAt??source.checkedAt);
                                void persistence.put(SITES[id],query,mode,result.streams,observedAt,forceRefresh?{expectedObservedAt:disk?.observedAt??null}:undefined).catch(()=>{});
                            }
                            trace.closed = true;
                            return result;
                        }));
                        if (shared) {
                            pending.set(key, running);
                            running.promise.then(result => {
                                if (job.controller.signal.aborted)
                                    return;
                                if (cache.size >= 200)
                                    cache.delete(cache.keys().next().value!);
                                const healthy = result.trace.sources.every(s => s.ok);
                                const newer=cache.get(key);if(newer&&observed(newer.result)>observed(result))return;
                                cache.set(key, { until: Date.now() + (healthy ? (result.streams.length ? 600000 : 30000) : 5000), result: structuredClone(result) });
                            }).finally(() => { if (pending.get(key) === job)
                                pending.delete(key); }).catch(() => { });
                        }
                    }
                    result = await consume(running, signal, id);
                }
                const caller = traces.getStore();
                if (caller)
                    importTrace(caller, result.trace, result.bindings, origin);
                return structuredClone(result.streams);
            });
            const settled = await Promise.allSettled(jobs);
            return mergeNative(settled.flatMap(r => r.status === 'fulfilled' ? r.value : []));
        } };
}
;
export const customProvider = createCustomProvider(['redetorrents', 'bludv']);
