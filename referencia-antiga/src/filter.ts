import type { Config } from './config.js';
import type { Stream,StreamQuery } from './types.js';
import { normalizeLanguage } from './languages.js';
const RES_RANK: Record<string, number> = { '4k': 5, '2160p': 5, '1440p': 4, '1080p': 3, '720p': 2, '480p': 1 };
const GB = 1024 ** 3;
const QUALITY_RANK: Record<string, number> = {
    'bluray remux': 8, bluray: 7, 'web-dl': 6, webrip: 5, hdtv: 4, dvdrip: 3, ts: 2, cam: 1,
};
/** Um link de debrid pode conter hash; quando há URL HTTP, ele é contado como HTTP. */
export const isP2PStream = (s: Stream): boolean => !s.url && typeof s.extra?.infoHash === 'string' && !!s.extra.infoHash;
const ci = (list: string[], v?: string): boolean => !!v && list.some((x) => x.toLowerCase() === v.toLowerCase());
const anyCi = (list: string[], vs?: string[]): boolean => !!vs && vs.some((v) => ci(list, v));
/** "Portuguese" genérico casa com Brasil e Portugal; variantes só casam com a mesma variante. */
export function langMatches(streamLang: string, cfgLang: string, forExclusion = false): boolean {
    const a = streamLang.trim().toLowerCase();
    const b = cfgLang.trim().toLowerCase();
    if (a === b)
        return true;
    const pt = (x: string): boolean => x === 'portuguese' || x.startsWith('portuguese (');
    if (!pt(a) || !pt(b))
        return false;
    // Exclusão: um stream "Portuguese" genérico (ambíguo) NÃO é excluído por uma variante específica.
    if (forExclusion)
        return b === 'portuguese';
    return a === 'portuguese' || b === 'portuguese';
}
const anyLang = (cfgList: string[], streamLangs?: string[], forExclusion = false): boolean => !!streamLangs && streamLangs.some((sl) => cfgList.some((cl) => langMatches(sl, cl, forExclusion)));
/** Aplica os filtros de exclusão da configuração. */
export function applyFilters(streams: Stream[], cfg: Config, rejected?: (s: Stream, code: string) => void,query?:StreamQuery): Stream[] {
    return streams.filter((s) => {
        const no = (code: string) => { rejected?.(s, code); return false; };
        if (cfg.streamType === 'http' && !s.url)
            return no('HTTP_REQUIRED');
        if (cfg.streamType === 'p2p' && !isP2PStream(s))
            return no('P2P_REQUIRED');
        if (ci(cfg.excludedProviders, s.provider))
            return no('PROVIDER_EXCLUDED');
        if (ci(cfg.excludedResolutions, s.resolution ?? 'unknown'))
            return no('RESOLUTION_EXCLUDED');
        if (ci(cfg.excludedQualities, s.quality))
            return no('QUALITY_EXCLUDED');
        if (ci(cfg.excludedCodecs, s.codec))
            return no('CODEC_EXCLUDED');
        if (anyCi(cfg.excludedVisuals, s.visuals))
            return no('VISUAL_EXCLUDED');
        if (anyCi(cfg.excludedAudio, s.audio))
            return no('AUDIO_FORMAT_EXCLUDED');
        if (anyLang(cfg.excludedLanguages, s.languages, true))
            return no('LANGUAGE_EXCLUDED');
        // Required audio is stricter than preference: generic Portuguese cannot
        // prove a requested regional variant, and subtitles never satisfy it.
        const portuguese=(value:string)=>normalizeLanguage(value).startsWith('Portuguese');
        if(cfg.contentLanguagePolicy==='portuguese-with-asian-subtitles'){
            const dubbed=!s.classification?.audioConflict&&s.languages?.some(portuguese);
            const category=query?.workMedia?.category??(query?.idKind==='kitsu'?'anime':'unknown');
            const asian=['anime','kdrama','cdrama','asian-drama'].includes(category);
            const originalKnown=query?.workMedia?.originalLanguages??[];
            const original=!s.classification?.audioConflict&&(!s.languages?.length||(originalKnown.length?s.languages.some(l=>originalKnown.includes(normalizeLanguage(l))):s.classification?.edition==='original'));
            if(!dubbed&&!(asian&&original&&s.subtitleLanguages?.some(portuguese)))return no('PORTUGUESE_OR_ASIAN_SUBTITLES_REQUIRED');
        }
        if (cfg.contentLanguagePolicy==='all'&&cfg.requiredAudioLanguages.length && !s.languages?.some(language => cfg.requiredAudioLanguages.some(required => {
            const actual = normalizeLanguage(language);
            const wanted = normalizeLanguage(required);
            return actual === wanted || wanted === 'Portuguese' && actual.startsWith('Portuguese (');
        }))) return no('AUDIO_LANGUAGE_REQUIRED');
        if (cfg.minSeeders !== undefined && s.seeders !== undefined && s.seeders < cfg.minSeeders)
            return no('SEEDERS_BELOW_MINIMUM');
        if (cfg.maxSizeGb !== undefined && s.sizeBytes !== undefined && s.sizeBytes > cfg.maxSizeGb * GB)
            return no('SIZE_ABOVE_MAXIMUM');
        if (cfg.excludeUnknownSize && s.sizeBytes === undefined)
            return no('SIZE_UNKNOWN');
        return true;
    });
}
/** Prioridade de idioma, critério escolhido, resolução, qualidade e tamanho. */
export function sortStreams(streams: Stream[], cfg: Config): Stream[] {
    const langScore = (s: Stream): number => {
        const idx = cfg.languagePriority.findIndex((l) => anyLang([l], s.languages));
        if (idx === -1) return cfg.languagePriority.length;
        // An explicit regional indication outranks ambiguous Portuguese.
        return idx + (s.languages?.some(l => l.toLowerCase() === cfg.languagePriority[idx]!.toLowerCase()) ? 0 : 0.5);
    };
    const res = (s: Stream): number => RES_RANK[(s.resolution ?? '').toLowerCase()] ?? 0;
    const quality = (s: Stream): number => QUALITY_RANK[(s.quality ?? '').toLowerCase()] ?? 0;
    const primary = (a: Stream, b: Stream): number => cfg.torrentSort === 'seeders'
        ? (b.seeders ?? 0) - (a.seeders ?? 0)
        : cfg.torrentSort === 'size' ? (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) : 0;
    const policyScore=(s:Stream)=>cfg.contentLanguagePolicy==='portuguese-with-asian-subtitles'&&!s.languages?.some(l=>normalizeLanguage(l).startsWith('Portuguese'))?1:0;
    return [...streams].sort((a, b) => policyScore(a)-policyScore(b)||langScore(a) - langScore(b) || (cfg.preferHttp?Number(!!b.url)-Number(!!a.url):0) || (cfg.prioritizeInstant ? Number(b.display?.torbox === 'instant') - Number(a.display?.torbox === 'instant') : 0) || primary(a, b) || res(b) - res(a) || quality(b) - quality(a) || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0));
}
/** Hide only a native P2P whose ready HTTP counterpart survived both filters and limits. */
export function hideReadyEquivalents(streams:Stream[],cfg:Config,rejected?:(stream:Stream,code:string)=>void):Stream[]{
    if(!cfg.hideReadyP2P)return streams;
    const key=(stream:Stream):string|undefined=>{
        const identity=stream.nativeSelection??(stream.magnet?{infoHash:stream.extra?.infoHash,fileIdx:stream.extra?.fileIdx}:undefined);
        if(typeof identity?.infoHash!=='string'||!/^[a-f\d]{40}$/i.test(identity.infoHash))return;
        if(identity.fileIdx!==undefined&&(!Number.isSafeInteger(identity.fileIdx)||Number(identity.fileIdx)<0))return;
        try{return JSON.stringify([identity.infoHash.toLowerCase(),identity.fileIdx??null,stream.episodeSelection??null]);}catch{return;}
    };
    const ready=new Set(streams.flatMap(stream=>{if(!stream.url||!stream.nativeSelection||stream.display?.torbox!=='instant')return[];const identity=key(stream);return identity?[identity]:[];}));
    return streams.filter(stream=>{if(stream.url||!isP2PStream(stream))return true;const identity=key(stream);if(!identity||!ready.has(identity))return true;rejected?.(stream,'READY_HTTP_EQUIVALENT');return false;});
}
/** Conta somente resultados aceitos para os limites por resolução, HTTP e P2P. */
export function applyLimits(streams: Stream[], cfg: Config, rejected?: (s: Stream, code: string) => void): Stream[] {
    const perRes = new Map<string, number>();
    let http = 0;
    let p2p = 0;
    return streams.filter((s) => {
        const key = (s.resolution ?? 'unknown').toLowerCase();
        const count = perRes.get(key) ?? 0;
        const torrent = isP2PStream(s);
        const no = (code: string) => { rejected?.(s, code); return false; };
        if (cfg.maxResultsPerQuality !== undefined && count >= cfg.maxResultsPerQuality)
            return no('QUALITY_LIMIT');
        if (s.url && cfg.limitHttp !== undefined && http >= cfg.limitHttp)
            return no('HTTP_LIMIT');
        if (torrent && cfg.limitP2P !== undefined && p2p >= cfg.limitP2P)
            return no('P2P_LIMIT');
        perRes.set(key, count + 1);
        if (s.url)
            http += 1;
        if (torrent)
            p2p += 1;
        return true;
    });
}
