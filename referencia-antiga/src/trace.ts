import { AsyncLocalStorage } from 'node:async_hooks';
import type { SiteStatus } from './providers/sites.js';
import type { Stream } from './types.js';
export interface Decision {
    candidateId?: string;
    source?: string;
    stage: string;
    code: string;
    outcome: 'accepted' | 'rejected' | 'unknown';
    mode?: 'http' | 'p2p';
}
export interface Candidate {
    id: string;
    kind: 'page' | 'release';
    sources: string[];
    evidence?: MediaEvidence[];
    observedNumbering?: string[];
    numberingEvidence?: {
        literal: string;
        source: string;
    }[];
}
export interface MediaEvidence {
    kind: 'audio' | 'subtitle';
    language?: string;
    provider?: string;
    source: 'provider-field' | 'release-label' | 'page-label' | 'message-label' | 'filename' | 'user-playback';
    status: 'declared' | 'indicated' | 'unknown' | 'confirmed';
    subtitleType?: 'unknown';
}
export interface ServiceEvent {
    service: string;
    operation: string;
    state: string;
    httpStatus?: number;
    observedAt?:string;
    origin?:'live'|'cache';
}
export interface NameObservation {
    name: string;
    role: 'base' | 'localized' | 'original' | 'alternative';
    source: string;
    localeRequested?: string;
    localeConfirmed?: string;
    country?: string;
    type?: string;
    origin: 'returned' | 'cache';
}
export interface SearchTrace {
    sources: SiteStatus[];
    searchPlans: { site: string; availableNames: number; deferredNames: number; terms: { term: string; name: string; reason: string; source: string; role: string }[] }[];
    terms: {
        site: string;
        term: string;
        name?: string;
        reason?: string;
        role?: string;
        source?: string;
    }[];
    rejected: Record<string, number>;
    services: Record<string, string>;
    counts: Record<string, number>;
    candidates: Candidate[];
    decisions: Decision[];
    serviceEvents: ServiceEvent[];
    names: NameObservation[];
    category: {
        value: 'anime'|'kdrama'|'cdrama'|'asian-drama'|'general'|'unknown';
        status: 'unknown'|'indicated';
        source?:string;
    };
    numbering: {
        mapping: 'not_evaluated' | import('./episode-mapping.js').EpisodeMapping['status'];
        details?: import('./episode-mapping.js').EpisodeMapping;
    };
    truncated: boolean;
    closed: boolean;
}
export const traces = new AsyncLocalStorage<SearchTrace>();
export const newTrace = (): SearchTrace => ({ sources: [], searchPlans: [], terms: [], rejected: {}, services: {}, counts: {}, candidates: [], decisions: [], serviceEvents: [], names: [], category: { value: 'unknown', status: 'unknown' }, numbering: { mapping: 'not_evaluated' }, truncated: false, closed: false });
const LIMIT = 500, CANDIDATES = 200;
export const observation = new AsyncLocalStorage<{
    source?: string;
    candidateId?: string;
    stage: string;
}>();
const bindings = new WeakMap<SearchTrace, Map<string, string>>();
/** Speculative processing keeps candidate bindings while leaving the request trace untouched. */
export function forkTrace(source:SearchTrace):SearchTrace{const target=structuredClone(source);bindings.set(target,new Map(bindings.get(source)||[]));return target;}
const streamKeys = new WeakMap<Stream, string>();
export function safeText(raw: string, max = 180): string {
    return raw.replace(/https?:\/\/\S+|magnet:\?\S+|\bp_[a-f\d]{48}\b|\b[a-f\d]{40}\b|\b[A-Za-z0-9_-]{48,}\b|[A-Za-z]:[\\/][^\s]+/gi, '[omitido]').replace(/[\u0000-\u001f]/g, ' ').slice(0, max);
}
function append<T>(array: T[], value: T, trace: SearchTrace, limit = LIMIT) { if (trace.closed)
    return; if (array.length < limit)
    array.push(value);
else
    trace.truncated = true; }
function pushDecision(trace:SearchTrace,value:Decision){
    if(trace.closed)return;
    if(value.stage==='request'&&trace.decisions.filter(e=>e.stage==='request').length>=100){trace.truncated=true;return;}
    if(trace.decisions.length>=LIMIT){
        const priorities:Record<string,number>={request:0,dns:0,source:1,identity:1,episode:1,discovery:2,deduplication:2,availability:3,file:3,filter:4,limit:5,delivery:6};
        const priority=(e:Decision)=>priorities[e.stage]??1;
        let at=-1;for(let i=0;i<trace.decisions.length;i++)if(priority(trace.decisions[i]!)<priority(value)&&(at<0||priority(trace.decisions[i]!)<priority(trace.decisions[at]!)))at=i;
        if(at>=0){trace.decisions.splice(at,1);trace.truncated=true;}
    }
    append(trace.decisions,value,trace);
}
export function candidate(kind: Candidate['kind'], key: string, source?: string): string | undefined {
    const t = traces.getStore();
    if (!t || t.closed)
        return;
    let map = bindings.get(t);
    if (!map) {
        map = new Map();
        bindings.set(t, map);
    }
    const binding = kind + ':' + key;
    let id = map.get(binding);
    if (!id) {
        if (t.candidates.length >= CANDIDATES) {
            t.truncated = true;
            return;
        }
        id = 'c' + (t.candidates.length + 1);
        map.set(binding, id);
        t.candidates.push({ id, kind, sources: source ? [safeText(source, 60)] : [] });
    }
    const item = t.candidates.find(c => c.id === id)!;
    if (source && !item.sources.includes(safeText(source, 60)))
        item.sources.push(safeText(source, 60));
    return id;
}
export function withCandidate<T>(source: string, kind: Candidate['kind'], key: string, work: () => T): T {
    return observation.run({ source, candidateId: candidate(kind, key, source), stage: kind === 'page' ? 'identity' : 'episode' }, work);
}
export function event(stage: string, code: string, outcome: Decision['outcome'], candidateId?: string, source?: string, mode?: Decision['mode']) {
    const t = traces.getStore();
    if (!t || t.closed)
        return;
    const o = observation.getStore();
    const provider = source ?? o?.source;
    if(stage==='request'){const key='request:'+code;t.counts[key]=(t.counts[key]||0)+1;}
    pushDecision(t, { stage: safeText(stage, 40), code: safeText(code, 60), outcome, candidateId: candidateId ?? o?.candidateId, source: provider ? safeText(provider, 60) : undefined, ...(mode ? { mode } : {}) });
}
export function rejection(code: string): false { const t = traces.getStore(); if (t && !t.closed)
    t.rejected[code] = (t.rejected[code] || 0) + 1; event(observation.getStore()?.stage || 'source', code, 'rejected'); return false; }
export function keyForStream(stream: Stream): string {
    let key = streamKeys.get(stream);
    if (!key) {
        key = typeof stream.extra?.infoHash === 'string' ? stream.extra.infoHash + ':' + String(stream.extra.fileIdx ?? '') : stream.url || stream.name;
        streamKeys.set(stream, key);
    }
    return key;
}
export function bindStream(from: Stream, to: Stream) { streamKeys.set(to, keyForStream(from)); }
export function streamDecision(stream: Stream, stage: string, code: string, outcome: Decision['outcome']) {
    const id = candidate('release', keyForStream(stream), stream.provider);
    event(stage, code, outcome, id, stream.provider, stream.url ? 'http' : 'p2p');
}
function mergeEvidence(existing: MediaEvidence[] | undefined, incoming: MediaEvidence[], trace: SearchTrace): MediaEvidence[] {
    const unique = new Map((existing || []).map(e => [JSON.stringify(e), e]));
    for (const e of incoming) {
        const key = JSON.stringify(e);
        if (unique.has(key))
            continue;
        if (unique.size >= 30) {
            trace.truncated = true;
            continue;
        }
        unique.set(key, e);
    }
    return [...unique.values()];
}
export function mediaEvidence(stream: Stream, declared = false) {
    const t = traces.getStore();
    if (!t || t.closed)
        return;
    const id = candidate('release', keyForStream(stream), stream.provider);
    const c = t.candidates.find(x => x.id === id);
    if (!c)
        return;
    const evidence: MediaEvidence[] = [...(stream.languages || []).map(language => {
        const hint=stream.mediaHints?.find(h=>h.kind==='audio'&&h.language===language);
        return { kind: 'audio' as const, language: safeText(language, 50), source: hint?.source??(declared?'provider-field' as const:'release-label' as const), status: hint?.source==='user-playback'?'confirmed' as const:hint?.source==='provider-field'||!hint&&declared?'declared' as const:'indicated' as const,...(hint?{provider:safeText(hint.provider,60)}:{}) };
    }), ...(stream.subtitleLanguages || []).map(language => {
        const hint=stream.mediaHints?.find(h=>h.kind==='subtitle'&&h.language===language);
        return { kind: 'subtitle' as const, language: safeText(language, 50), source: hint?.source??'release-label' as const, status: 'indicated' as const, subtitleType: 'unknown' as const,...(hint?{provider:safeText(hint.provider,60)}:{}) };
    })].slice(0, 30);
    if (!evidence.some(e => e.kind === 'audio'))
        evidence.push({ kind: 'audio', source: 'release-label', status: 'unknown' });
    if (!evidence.some(e => e.kind === 'subtitle'))
        evidence.push({ kind: 'subtitle', source: 'release-label', status: 'unknown', subtitleType: 'unknown' });
    for (const e of evidence)
        e.provider ??= safeText(stream.provider, 60);
    c.evidence = mergeEvidence(c.evidence, evidence, t);
    const hints = stream.extra?.behaviorHints as Record<string, unknown> | undefined;
    const fields: [
        unknown,
        string
    ][] = [[stream.display?.context, 'page-label'], [stream.display?.release, 'release-label'], [stream.extra?.title, 'provider-title'], [stream.display?.filename ?? hints?.filename, 'filename'], [stream.name, 'provider-name']];
    const numbers = c.numberingEvidence || [];
    for (const [label, source] of fields)
        if (typeof label === 'string')
            for (const literal of label.match(/\bS\d{1,3}(?:[ ._-]*E\d{1,4}(?:-E?\d{1,4})?)?|\b\d{1,3}x\d{1,4}|\b(?:Ep|Episode|Epis[oó]dio)[ ._-]*\d{1,4}/gi) || []) {
                if (numbers.some(n => n.source === source && n.literal === literal))
                    continue;
                if (numbers.length < 20)
                    numbers.push({ literal, source });
                else
                    t.truncated = true;
            }
    c.numberingEvidence = numbers;
    c.observedNumbering = [...new Set(numbers.map(n => n.literal))];
}
export function serviceEvent(value: ServiceEvent) { const t = traces.getStore(); if (t && !t.closed) {
    t.services[value.service] = value.state;
    append(t.serviceEvents, { ...value }, t);
} }
export function nameObservation(value: NameObservation) { const t = traces.getStore(); if (t && !t.closed)
    append(t.names, { ...value, name: safeText(value.name) }, t, 100); }
/** Private bindings are kept out of the serializable report. */
export function traceBindings(trace: SearchTrace) { return new Map(bindings.get(trace) || []); }
export function importTrace(target: SearchTrace, source: SearchTrace, privateBindings: Map<string, string>, origin: 'live' | 'cache' | 'shared') {
    if (target.closed)
        return;
    const remap = new Map<string, string | undefined>();
    for (const [key, id] of privateBindings) {
        const separator = key.indexOf(':');
        remap.set(id, candidate(key.slice(0, separator) as Candidate['kind'], key.slice(separator + 1)));
    }
    for (const c of source.candidates) {
        const id = remap.get(c.id);
        const local = target.candidates.find(x => x.id === id);
        if (local) {
            local.sources = [...new Set([...local.sources, ...c.sources])];
            local.evidence = mergeEvidence(local.evidence, structuredClone(c.evidence || []), target);
            local.observedNumbering = [...new Set([...(local.observedNumbering || []), ...(c.observedNumbering || [])])].slice(0, 20);
            local.numberingEvidence = [...new Map([...(local.numberingEvidence || []), ...(c.numberingEvidence || [])].map(n => [JSON.stringify(n), n])).values()].slice(0, 20);
        }
    }
    target.sources.push(...source.sources.map(s => ({ ...s, origin, servedAt: new Date().toISOString() })));
    for (const plan of source.searchPlans) append(target.searchPlans, structuredClone(plan), target, 20);
    for (const term of source.terms)
        append(target.terms, { ...term, site: term.site, term: safeText(term.term), ...(term.name ? { name: safeText(term.name) } : {}) }, target, 100);
    for (const e of source.decisions)
        pushDecision(target, { ...e, candidateId: remap.get(e.candidateId || '') });
    for (const [k, v] of Object.entries(source.rejected))
        target.rejected[k] = (target.rejected[k] || 0) + v;
    for (const [k, v] of Object.entries(source.counts))
        target.counts[k] = (target.counts[k] || 0) + v;
    target.truncated ||= source.truncated;
}
