import { traces, rejection, observation, withCandidate, mediaEvidence, event, safeText } from '../trace.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { SourceFailure, sourceFailure, policyFor, retryAfter, SourcePolicy, type SourceCode } from '../source-policy.js';
import { load } from 'cheerio';
import type { StreamQuery, Stream } from '../types.js';
import { parseMagnet, absoluteEpisodeMatches, episodeMatches, seasonPackMatches, seasonNumbers, hasEpisodeNumber, multipleEpisodes } from '../torrents.js';
import { episodeSelection } from '../episode-mapping.js';
import { continuationConflict,partOrCourConflict } from '../work-match.js';
import { fromUpstream } from './upstream.js';
import { sourceFetch } from '../source-network.js';
import { nameKey, planSearch, titleNames } from '../search-plan.js';
import {nyaaPage,knabenPage,pirateBayPage,indexedStream,indexSearchPlan} from './international.js';
import {asianIndexPage} from './asian-index.js';
import {torrent9Search,torrent9Detail} from './torrent9.js';
import {streamLanguages} from '../languages.js';
import {declaredPublicPostUrl, publicPostHtml} from './bludv-public-post.js';
import {isBluDVBrowserFetch} from './bludv-browser.js';
export const SITE_IDS = ['redetorrents', 'bludv', 'comando', 'torrentdosfilmes', 'bludvplay', 'vaca', 'starck', 'hdrtorrents', 'nyaa', 'knaben', 'animetosho', 'aniraws', 'thepiratebay', 'torrent9'] as const;
export type SiteId = typeof SITE_IDS[number];
export interface TorrentSite {
    id: SiteId;
    name: string;
    baseUrl: string;
    searchPath: string;
    searchParam: string;
    resultSelector: string;
    experimental?: boolean;
}
export const SITES: Record<SiteId, TorrentSite> = {
    redetorrents: { id: 'redetorrents', name: 'RedeTorrents', baseUrl: 'https://redestorrents.com', searchPath: '/index.php', searchParam: 'busca', resultSelector: 'a.cover-link' },
    // Domain announced by the site's own notice (user capture, 2026-10-22); automated GET still returns 403.
    bludv: { id: 'bludv', name: 'BluDV', baseUrl: 'https://bludvfilmes2.xyz', searchPath: '/', searchParam: 's', resultSelector: 'article h2 a, article h3 a, .entry-title a, .post-title a, main .post > .title a' },
    comando: { id: 'comando', name: 'Comando', baseUrl: 'https://comando1.com', searchPath: '/', searchParam: 's', resultSelector: '.entry-title a, article h2 a' },
    torrentdosfilmes: { id: 'torrentdosfilmes', name: 'Torrents dos Filmes', baseUrl: 'https://torrentdosfilmes-v2.xyz', searchPath: '/', searchParam: 's', resultSelector: '.title a, .entry-title a' },
    bludvplay: { id: 'bludvplay', name: 'BluDVPlay', baseUrl: 'https://bludvplay1.xyz', searchPath: '/', searchParam: 's', resultSelector: '.result-item .title a, .result-item h3 a, .title a, h3 a' },
    vaca: { id: 'vaca', name: 'Vaca Torrent', baseUrl: 'https://vaqueirofilmes.com', searchPath: '/wp-admin/admin-ajax.php?action=search_posts&lang=pt-BR', searchParam: 's', resultSelector: '.source-result a', experimental: true },
    starck: { id: 'starck', name: 'Starck Filmes', baseUrl: 'https://www.starck-oficial.com', searchPath: '/', searchParam: 's', resultSelector: 'a.title[href*="/catalog/"]', experimental: true },
    hdrtorrents: { id: 'hdrtorrents', name: 'HDRTorrents', baseUrl: 'https://hdrtorrents.net', searchPath: '/index.php', searchParam: 'busca', resultSelector: 'main a.media-card-link', experimental: true },
    nyaa: {id:'nyaa',name:'Nyaa',baseUrl:'https://nyaa.si',searchPath:'/?page=rss&f=0&c=1_0',searchParam:'q',resultSelector:'',experimental:true},
    knaben: {id:'knaben',name:'Knaben',baseUrl:'https://api.knaben.org',searchPath:'/v2/search?s=60&o=seeders&dead',searchParam:'q',resultSelector:'',experimental:true},
    animetosho: {id:'animetosho',name:'AnimeTosho',baseUrl:'https://animetosho.org',searchPath:'/search',searchParam:'q',resultSelector:'',experimental:true},
    aniraws: {id:'aniraws',name:'Aniraws',baseUrl:'https://aniraws.org',searchPath:'/',searchParam:'q',resultSelector:'',experimental:true},
    thepiratebay: {id:'thepiratebay',name:'ThePirateBay',baseUrl:'https://apibay.org',searchPath:'/q.php',searchParam:'q',resultSelector:'',experimental:true},
    torrent9: {id:'torrent9',name:'Torrent9',baseUrl:'https://www7.torrent9.to',searchPath:'/search_torrent/',searchParam:'',resultSelector:'',experimental:true},
};
export interface SiteStatus {
    id: SiteId;
    ok: boolean;
    message: string;
    checkedAt: string;
    code?: SourceCode;
    coverage?: 'complete' | 'partial' | 'unknown';
    observedAt?: string;
    servedAt?: string;
    origin?: 'live' | 'cache' | 'shared';
    cacheStorage?:'memory'|'disk';
    retryAt?: string;
    httpStatus?: number;
    requests?: number;
}
interface SiteRun {
    id: SiteId;
    policy: SourcePolicy;
    requests: number;
    issues: SourceFailure[];
    progress?: (streams: Stream[]) => void;
}
const siteRuns = new AsyncLocalStorage<SiteRun>();
const torrent9Policies=new WeakMap<typeof fetch,SourcePolicy>();
function torrent9Policy(f:typeof fetch):SourcePolicy{
    let policy=torrent9Policies.get(f);
    if(!policy){policy=new SourcePolicy({concurrency:1,intervalMs:f===sourceFetch?1500:0});torrent9Policies.set(f,policy);}
    return policy;
}
const statuses = new Map<SiteId, SiteStatus>();
export const siteStatuses = (): SiteStatus[] => [...statuses.values()];
const note = (id: SiteId, ok: boolean, message: string) => {
    const run = siteRuns.getStore();
    const issue = run?.issues.find(e => e.code === 'RATE_LIMITED') || run?.issues.find(e=>e.code==='BLOCKED') || run?.issues.at(-1);
    const effectiveRetryAt=run?.policy.recovery(id)??issue?.retryAt;
    const now = new Date().toISOString();
    const status: SiteStatus = { id, ok: ok && !issue, message: safeText(message, 350), checkedAt: now, observedAt: now, servedAt: now, origin: 'live', code: issue?.code ?? (ok ? 'OK' : 'NETWORK_ERROR'), coverage: issue ? 'partial' : 'complete', requests: run?.requests ?? 0, ...(issue?.httpStatus ? { httpStatus: issue.httpStatus } : {}), ...(effectiveRetryAt&&Number.isFinite(new Date(effectiveRetryAt).getTime()) ? { retryAt: new Date(effectiveRetryAt).toISOString() } : {}) };
    statuses.set(id, status);
    const trace = traces.getStore();
    if (trace) {
        trace.sources = trace.sources.filter(s => s.id !== id);
        trace.sources.push(status);
    }
};
const normalize = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cleanTitle = (s: string): string => normalize(s.replace(/\b(?:torrent|download|dublado|legendado|dual\s+[áa]udio)\b.*$/i, '').replace(/\(?\b(?:19|20)\d{2}\b\)?/g, '').replace(/[-–:]?\s*\d+[ªºa]?\s*temporada.*$/i, '').replace(/\s+S\d{1,3}(?:E\d{1,4})?\b.*$/i, '').replace(/\b(?:4k|1080p|720p)\b/gi, ''));
export function explicitlyEmpty(html:string):boolean {
    const $=load(html);$('script,style,nav,header,footer,aside').remove();
    // WordPress can declare an empty search without a visible message (Torrents dos Filmes).
    if ($('body.search.search-no-results').length && $('main .titleGeral h1').length && !$('main .post,main .title a,main .entry-title a').length) return true;
    return $('.no-results,.no-result,.not-found,main .empty-state,.form-404 h2,.st-result .st-msg,.search-results,.search-content,.alert,#search-results,main,article,body > p').toArray().some(node=>{
        const text=$(node).text().replace(/\s+/g,' ').trim();
        return text.length<500 && /^(?:nenhum[as]?\s+(?:resultado|registro|torrent|filme|série|serie|conte[uú]do)|nada encontrad|no results|nothing found|não encontr|nao encontr|0 resultado|sem resultados para mostrar|desculpe, não encontramos nenhum filme ou série correspondente)/i.test(text);
    });
}
export function searchTitles(q: StreamQuery): string[] {
    return [...new Set(titleNames(q).map(alias => alias.name))];
}
/** Numbered sequels require canonical title evidence, never a general IMDb alone. */
function sequelConflict(label: string, q: StreamQuery): boolean {
    return continuationConflict(label,[q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((v):v is string=>!!v));
}
/** A part/cour is a separate dimension, never an implicit season conversion. */
function partConflict(label: string, q: StreamQuery): boolean {
    return partOrCourConflict(label,[q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((v):v is string=>!!v));
}
function declaredOrder(text:string):'absolute'|'tmdb-aired'|'ambiguous'|undefined {
    const absolute=/\b(?:numera[cç][aã]o|ordem)[ .:_-]*absoluta\b|\babsolute[ .:_-]*(?:episode[ ._-]*)?(?:numbering|order)\b/i.test(text);
    const tmdb=/\bordem[ .:_-]*tmdb\b|\btmdb[ .:_-]*(?:episode[ ._-]*)?order\b/i.test(text);
    return absolute&&tmdb?'ambiguous':absolute?'absolute':tmdb?'tmdb-aired':undefined;
}
const ignoredContent='aside,footer,nav,.related,.related-posts,.widget,.slider';
function contentDocument(html:string){const $=load(html);$(ignoredContent).remove();return $;}
function pageOrder(html:string):ReturnType<typeof declaredOrder>{
    const $=contentDocument(html);
    return declaredOrder($('h1,.release-order,.entry-content,.post-content,main').toArray().map(node=>$(node).text()).join(' ').slice(0,16000));
}
function nativeCoordinate(q:StreamQuery,order:ReturnType<typeof declaredOrder>):StreamQuery {
    const selection=order==='tmdb-aired'?episodeSelection(q,order):undefined;
    return selection?{...q,season:selection.targetSeason,episode:selection.targetEpisode}:q;
}
function releaseLabel(raw: string, q: StreamQuery): string {
    if (!/^(?:www\.)?[\w-]+\.(?:com|net|org|xyz)[.-]/i.test(raw))
        return raw;
    // Remove o prefixo publicitário somente quando o título validado também está no nome.
    const positions = searchTitles(q).map(title => raw.toLocaleLowerCase().indexOf(title.toLocaleLowerCase())).filter(p => p > 0);
    return positions.length ? raw.slice(Math.min(...positions)) : raw;
}
interface SearchLink {
    url: string;
    score: number;
    titleScore: number;
}
/** Ordena a lista de busca antes do limite de páginas, sem dispensar a validação do post. */
export function rankedSearchLinks(html: string, pageUrl: string, query: StreamQuery, selector: string): SearchLink[] {
    const $ = load(html);
    const origin = new URL(pageUrl).origin;
    const titles = searchTitles(query).map(cleanTitle).filter(Boolean);
    const links = new Map<string, SearchLink>();
    $(selector).each((_, node) => {
        try {
            const anchor = $(node);
            if (anchor.closest('aside,nav,footer,.widget,.related,.related-posts,.slider').length) return;
            const url = new URL(anchor.attr('href') ?? '', pageUrl);
            if (url.origin !== origin || url.pathname === '/' || url.search)
                return;
            const labelled = anchor.find('[data-title]').first();
            const rawNames = [labelled.attr('data-title'), anchor.attr('title'), anchor.find('img').first().attr('alt'), anchor.find('h2,h3,.entry-title').first().text(), anchor.text(), decodeURIComponent(url.pathname).replaceAll('/', ' ')].filter((value): value is string => !!value);
            const names = rawNames.map(cleanTitle);
            let score = Math.max(0, ...names.flatMap(name => titles.map(title => name === title ? 100 : name.startsWith(title + ' ') || name.endsWith(' ' + title) ? 50 : 0)));
            const titleScore = score;
            const seasonText = rawNames.join(' ');
            const season = /\b(\d+)[ªºa]?\s*temporada/i.exec(seasonText)?.[1] ?? /\bS(\d{1,3})(?:\b|E)/i.exec(seasonText)?.[1];
            if (query.season !== undefined && season)
                score += Number(season) === query.season ? 50 : -100;
            const type = labelled.attr('data-tipo') ?? '';
            if ((query.type === 'movie' && /s[eé]rie/i.test(type)) || (query.type !== 'movie' && /filme/i.test(type)))
                score -= 80;
            if (!links.has(url.href) || links.get(url.href)!.score < score)
                links.set(url.href, { url: url.href, score, titleScore });
        }
        catch { /* link inválido */ }
    });
    return [...links.values()].sort((a, b) => b.score - a.score);
}
/** Segue somente o próximo link declarado pelo site, com origem idêntica e limite externo de duas páginas. */
function nextSearchPage(html: string, pageUrl: string): string | undefined {
    const $ = load(html);
    const page = new URL(pageUrl);
    const current = Number(/\/pagina\/(\d+)\//i.exec(page.pathname)?.[1] ?? 1);
    let next: string | undefined;
    $('.pagination a.page-link').each((_, node) => {
        try {
            const link = new URL($(node).attr('href') ?? '', pageUrl);
            const number = Number(/\/pagina\/(\d+)\//i.exec(link.pathname)?.[1]);
            if (!next && link.origin === page.origin && number === current + 1)
                next = link.href;
        }
        catch { /* link inválido */ }
    });
    return next;
}
/** IDs estruturados são prioritários; nunca aceita um IMDb diferente só pelo título. */
export function pageMatches(html: string, q: StreamQuery): boolean {
    const $ = contentDocument(html);
    const h1 = $('h1.entry-title, h1.post-title, .sheader h1, h1').first().text();
    const order=pageOrder(html);
    if(q.type!=='movie' && order && (order==='ambiguous'||!episodeSelection(q,order)))return rejection('EPISODE_ORDER_UNVERIFIED');
    const coordinate=nativeCoordinate(q,order);
    const primary: Record<string, unknown>[] = [];
    const visit = (v: unknown): void => {
        if (!v || typeof v !== 'object')
            return;
        if (Array.isArray(v)) {
            v.forEach(visit);
            return;
        }
        const o = v as Record<string, unknown>;
        if (['Movie', 'TVSeries', 'TVEpisode'].includes(String(o['@type'])))
            primary.push(o);
        if (o['@graph'])
            visit(o['@graph']);
    };
    $('script[type="application/ld+json"]').each((_, el) => { try {
        visit(JSON.parse($(el).text()));
    }
    catch { /* metadado opcional */ } });
    const structuredIds=primary.map(o=>JSON.stringify({sameAs:o.sameAs,identifier:o.identifier,url:o.url})).join(' ');
    // A name-only schema must not hide the work's explicit IMDb link.
    const idText = /\btt\d{5,}\b/.test(structuredIds) ? structuredIds : $('a[href*="imdb.com/"]').filter((_, a) => !$(a).closest('aside, .related, .related-posts, #dt-episodes').length).map((_, a) => $(a).attr('href')).get().join(' ');
    const ids: string[] = idText.match(/\btt\d{5,}\b/g) ?? [];
    if(q.idKind==='imdb' && new Set(ids).size>1)return rejection('PRIMARY_IDENTITY_AMBIGUOUS');
    if (q.idKind === 'imdb' && ids.length && !ids.includes(q.id))
        return rejection('IMDB_CONFLICT');
    if (sequelConflict(h1, q))
        return rejection('SEQUEL_CONFLICT');
    if(partConflict(h1,q))return rejection('PART_OR_COUR_UNMAPPED');
    if (q.type === 'movie' && primary.length && primary.every(o => o['@type'] !== 'Movie'))
        return rejection('TYPE_CONFLICT');
    if (q.type !== 'movie' && primary.length && primary.every(o => o['@type'] === 'Movie'))
        return rejection('TYPE_CONFLICT');
    const seasons = seasonNumbers(h1);
    const season = seasons[0];
    if (coordinate.season !== undefined && seasons.some(s=>s!==coordinate.season))
        return rejection('SEASON_CONFLICT');
    if (q.idKind === 'imdb' && ids.includes(q.id))
        return true;
    const year = /\b((?:19|20)\d{2})\b/.exec(h1)?.[1];
    // O ano de uma temporada posterior não é o ano de estreia da série.
    if (q.year && year && q.year !== Number(year) && !(q.type !== 'movie' && season && Number(season) === coordinate.season))
        return rejection('YEAR_CONFLICT');
    const names = [h1, ...primary.flatMap(v => [v.name, ...(Array.isArray(v.alternateName) ? v.alternateName : [v.alternateName])]).filter((v): v is string => typeof v === 'string')].map(cleanTitle).filter(Boolean);
    return searchTitles(q).map(cleanTitle).some(title => names.includes(title)) || rejection('TITLE_OR_YEAR_MISMATCH');
}
export function pageStreams(html: string, q: StreamQuery, site: TorrentSite): Stream[] {
    if (!pageMatches(html, q))
        return [];
    const $ = contentDocument(html);
    const pageDeclaration=pageOrder(html);
    // A page-level audio field may describe its dual/dubbed release only.
    // Never propagate it to the separate subtitled alternatives on the same page.
    const starckDescription = site.id === 'starck' ? $('main .post-section .post-description').first() : undefined;
    const article = starckDescription?.length ? starckDescription : $('.entry-content,.post-content').first();
    const metadataDocument = (article.length ? article : $('body')).clone();
    metadataDocument.find('br').replaceWith('\n');
    metadataDocument.find('p,div,li,section,tr,dt,dd').append('\n');
    const metadata = metadataDocument.text().split(/sinopse/i)[0]!.slice(0,12000);
    const pageAudioFields = [...metadata.matchAll(/(?:[áa]udio|idiomas?)\s*:\s*([^:\n]{1,140}?)(?=\s+(?:[áa]udio|idiomas?|legendas?|formato|tamanho|qualidade|dura[çc][aã]o|servidor)\b|\n|$)/giu)]
        .map(m => streamLanguages(undefined,m[1]!,site.name)).filter(l => l.length);
    const uniquePageAudio = new Map(pageAudioFields.map(l => [JSON.stringify([...l].sort()), l]));
    const pageAudio = uniquePageAudio.size === 1 ? pageAudioFields[0]! : [];
    const out: Stream[] = [];
    const seen = new Set<string>();
    // HDR's observed download contract is scoped to the main work's download rows.
    const downloadLinks=$(site.id==='hdrtorrents'?'main .item-downloads .download-row a[href^="magnet:"]':'a[href],a[data-u]');
    if(site.id==='hdrtorrents' && !downloadLinks.length){siteRuns.getStore()?.issues.push(new SourceFailure('LAYOUT_UNRECOGNIZED'));event('source','DOWNLOAD_ROWS_UNRECOGNIZED','unknown');}
    downloadLinks.each((_, el) => {
        if ($(el).closest('aside,nav,footer,.widget,.related,.related-posts,.slider').length) return;
        let magnetRaw = $(el).attr('href') || '';
        if (site.id === 'starck' && $(el).attr('data-u')) {
            const encoded = $(el).attr('data-u')!;
            const decoded = [...encoded.slice(0, 16000)].filter((_, i) => i % 3 === 0).join('');
            const decodedMagnet = /^magnet:\?xt=urn:btih:(?:[a-f0-9]{40}|[a-z2-7]{32})(?=&|$)/i.exec(decoded)?.[0];
            if (decodedMagnet) magnetRaw = decodedMagnet;
            else if (!parseMagnet(magnetRaw)) siteRuns.getStore()?.issues.push(new SourceFailure('UNSUPPORTED_LINKS'));
        }
        const magnet = parseMagnet(magnetRaw);
        if(!magnet&&site.id==='hdrtorrents')siteRuns.getStore()?.issues.push(new SourceFailure('PARSE_ERROR'));
        if (!magnet || seen.has(magnet.infoHash))
            return;
        return withCandidate(site.id, 'release', magnet.infoHash + ':', () => {
            const row = $(el).closest('.download-row, .buttons-content, tr, li');
            const container = row.length ? row : $(el).parent();
            const cells = container.find('td');
            const context = (site.id==='hdrtorrents'?container.find('.download-name').first().text():cells.length ? cells.map((_, td) => $(td).text()).get().join(' · ') : container.text()).replace(/\s+/g, ' ').trim();
            // BluDVPlay remove espaços do dn em alguns links ("CrimeS022026WEB-DL").
            // Restaura apenas separadores de temporada+ano; nunca transforma S02 em episódio.
            const magnetName = site.id === 'bludvplay' ? magnet.name?.replace(/S(\d{1,3})((?:19|20)\d{2})(?=(?:WEB|BLU|HD|\d{3,4}p))/i, '.S$1.$2.') : magnet.name;
            // Observed HDR row: "06º EPISÓDIO 1ª TEMPORADA". The number after
            // EPISÓDIO belongs to TEMPORADA, not another episode. Keep the original
            // label for diagnostics, while comparing its explicit coordinates.
            const matchingContext=site.id==='hdrtorrents'?context.replace(/\b(\d{1,4})[ºoª]?\s+EPIS[ÓO]DIO\s+(\d{1,3})[ªaº]?\s+TEMPORADA\b/gi,(_all,e:string,s:string)=>`S${s.padStart(2,'0')}E${e.padStart(2,'0')}`):context;
            const name = [matchingContext.trim(), magnetName].filter(Boolean).join(' · ');
            if (sequelConflict(magnetName || '', q) || partConflict(magnetName || '', q)) {
                rejection('RELEASE_SEQUEL_CONFLICT');
                return;
            }
            const pageSeasons = seasonNumbers($('h1').first().text());
            const releaseSeasons = seasonNumbers(magnetName || context);
            const declared=declaredOrder(context)??pageDeclaration;
            const selection=declared&&declared!=='ambiguous'?episodeSelection(q,declared):undefined;
            const coordinate=nativeCoordinate(q,declared);
            if(q.type!=='movie'&&declared&&!selection){rejection('EPISODE_ORDER_UNVERIFIED');return;}
            if (coordinate.season !== undefined && releaseSeasons.some(s => s !== coordinate.season)) {
                rejection('RELEASE_SEASON_CONFLICT');
                return;
            }
            const mappedEpisode = !!selection && (selection.order==='absolute'?absoluteEpisodeMatches(magnetName||context,selection.absolute!):episodeMatches(name,coordinate.season,coordinate.episode));
            const exactEpisode = q.type === 'movie' || !declared && episodeMatches(name, q.season, q.episode) && (releaseSeasons.length > 0 || pageSeasons.includes(q.season!));
            const heading = $('h1').first().text();
            // Algumas fontes dizem apenas S02. Exige temporada explícita no post e no magnet;
            // continua sendo um candidato HTTP: só o TorBox pode selecionar o episódio.
            const seasonInPost = /\b(\d+)[ªºa]?\s*temporada/i.exec(heading)?.[1];
            const seasonInMagnet = /(?:\b|_)S(\d{1,3})(?:\b|_)/i.exec(magnetName ?? '')?.[1];
            const unnumberedPack = q.episode !== undefined && q.season !== undefined && Number(seasonInPost) === q.season && Number(seasonInMagnet) === q.season
                && !hasEpisodeNumber(name);
            const seasonPack = !declared && !exactEpisode && (seasonPackMatches(name, q.season, q.episode) || unnumberedPack || (site.id === 'starck' && !hasEpisodeNumber(name) && pageSeasons.includes(q.season!)));
            // Data-u omits dn; validated page provides context and TorBox must select the file.
            if (!exactEpisode && !seasonPack && !mappedEpisode) {
                rejection(q.episodeMapping?.status==='verified' && q.episodeMapping.target?.order==='absolute' && absoluteEpisodeMatches(magnetName||context,q.episodeMapping.target.episode) ? 'ABSOLUTE_ORDER_UNPROVEN' : 'EPISODE_OR_PACK_AMBIGUOUS');
                return;
            }
            const raw = {
                name: site.name, title: name || q.titlePt || q.title || q.id,
                infoHash: magnet.infoHash, sources: magnet.sources,
                ...(magnet.sizeBytes ? { sizeBytes: magnet.sizeBytes } : {}),
                behaviorHints: { bingeGroup: `${site.id}-${q.id}-${q.season ?? 'movie'}` },
            };
            const stream = fromUpstream(raw, site.name);
            if (stream && magnetName) {
                const authoritative = fromUpstream({ ...raw, title: magnetName }, site.name);
                if (authoritative?.resolution)
                    stream.resolution = authoritative.resolution;
            }
            if(stream && site.id==='hdrtorrents'){
                // Public ad prefixes can say 720P before the actual 1080p release.
                // Compare only the linked row and a title-anchored release suffix.
                const resolutions=(text:string)=>[...text.matchAll(/\b(2160p|4k|1440p|1080p|720p|480p)\b/gi)].map(m=>/^2160p$/i.test(m[1]!)?'4k':m[1]!.toLowerCase());
                const evidence=new Set([...resolutions(context),...resolutions(releaseLabel(magnetName||'',q))]);
                stream.resolution=evidence.size===1?[...evidence][0]:undefined;
                if(evidence.size>1)event('source','RESOLUTION_CONFLICT','unknown');
            }
            if (stream) {
                if (!stream.languages?.length && pageAudio.length && /\bdual\b|dublad[oa]/i.test(name) && !/legendas?|legendad[oa]|\b(?:subtitles?|subs?)\b/i.test(name)) {
                    stream.languages = pageAudio;
                    stream.mediaHints = pageAudio.map(language => ({kind:'audio',language,provider:site.name,source:'page-label'}));
                }
                stream.magnet = magnet.magnet;
                stream.provenance = [site.name];
                stream.workNames = searchTitles(q);
                stream.workCanonicalNames = [q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((v):v is string=>!!v);
                if(mappedEpisode&&selection){stream.episodeSelection=selection;stream.requiresFileSelection=true;event('episode','VERIFIED_MAPPING_APPLIED','accepted');}
                if (/multiple[ ._-]*subtitle|multi[ ._-]*sub|legendad/i.test(name)) {
                    stream.subtitleLanguages = [...new Set([...name.matchAll(/\[(ENG|POR-BR|PT-BR|SPA|ARA|FRE|GER|ITA|RUS|JPN)\]/gi)].map(m => m[1]!.toUpperCase()))];
                }
                const release = site.id === 'bludvplay' && magnetName !== magnet.name ? [heading, stream.quality, stream.resolution, stream.codec].filter(Boolean).join(' ') : magnet.name || heading || q.titlePt || q.title || q.id;
                stream.display = { release: releaseLabel(release, q), context: [context.trim(),magnetName].filter(Boolean).join(' · ') };
                if (seasonPack)
                    stream.seasonPack = true;
                if (multipleEpisodes(name))
                    stream.requiresFileSelection = true;
                mediaEvidence(stream);
                event('episode', 'CANDIDATE_ACCEPTED', 'accepted');
                const t = traces.getStore();
                if (t && !t.closed)
                    t.counts['raw:' + site.id] = (t.counts['raw:' + site.id] || 0) + 1;
                out.push(stream);
                seen.add(magnet.infoHash);
            }
        });
    });
    return out;
}
/** Segue somente a página pública de torrent do próprio BluDVPlay, sem players/ad-links. */
async function expandBluDVPlay(html: string, pageUrl: string, query: StreamQuery, signal: AbortSignal, f: typeof fetch, promote:(html:string)=>void): Promise<void> {
    if (!pageMatches(html, query))
        return;
    let $ = load(html);
    $('aside,nav,footer,.widget,.related,.related-posts,.slider').remove();
    // Independent direct releases survive a later optional episode request failing.
    promote($.html());
    $('a[href^="magnet:"]').remove();
    const page = new URL(pageUrl);
    if (query.season !== undefined && query.episode !== undefined) {
        let episodeUrl: string | undefined;
        $('a[href]').each((_, a) => {
            try {
                const url = new URL($(a).attr('href')!, page);
                if (!episodeUrl && url.origin === page.origin && /^\/episodios\//.test(url.pathname)
                    && new RegExp(`-${query.season}x0*${query.episode}/?$`, 'i').test(url.pathname))
                    episodeUrl = url.href;
            }
            catch { /* link inválido */ }
        });
        if (!episodeUrl) { promote($.html()); return; }
        const episode = await getPage(episodeUrl, signal, f);
        if (!linkedPageMatches(episode.html, query, true, pageOrder($.html()))) return;
        const ep = contentDocument(episode.html);
        // A obra foi validada na página da série; o link declarado identifica o episódio.
        // Mantém o cabeçalho e os IDs da série para a validação posterior, usando só seus torrents.
        $('a[href^="magnet:"]').remove();
        const content = ep('#torrent').first().toString() || ep('.sbox.links, .links_table').first().toString();
        if (!content) {
            siteRuns.getStore()?.issues.push(new SourceFailure('LAYOUT_UNRECOGNIZED'));
            return;
        }
        const order=pageOrder(episode.html)??pageOrder($.html());
        const coordinate=nativeCoordinate(query,order);
        if(order){
            // Carry only the validated work's declared order across the public navigation.
            $('h1').first().text(`${query.titlePt||query.titleOriginal||query.title||query.id} - ${coordinate.season}ª Temporada`);
            $('body').append($('<div class="release-order">').text(order==='absolute'?'Numeração absoluta':'Ordem TMDB'));
        }else $('h1').first().append($('<span>').text(` - ${query.season}ª Temporada`));
        $('body').append(content);
    }
    const urls = new Set<string>();
    $('a[href]').each((_, a) => {
        try {
            const url = new URL($(a).attr('href')!, page);
            if (url.origin === page.origin && /^\/links\/[\w-]+\/?$/.test(url.pathname))
                urls.add(url.href);
        }
        catch { /* link inválido */ }
    });
    promote($.html());
    $('a[href^="magnet:"]').remove();
    if(urls.size>6)siteRuns.getStore()?.issues.push(new SourceFailure('BUDGET_EXHAUSTED'));
    await Promise.allSettled([...urls].slice(0, 6).map(async (url) => {
        const link = await getPage(url, signal, f);
        if(!linkedPageMatches(link.html,query,'download',pageOrder($.html())))return;
        const intermediate = contentDocument(link.html);
        const magnet = intermediate('a#link[href^="magnet:"]').first().attr('href');
        if(!magnet||!parseMagnet(magnet)){siteRuns.getStore()?.issues.push(new SourceFailure('LAYOUT_UNRECOGNIZED'));return;}
        const fragment=load($.html());
        fragment('a[href]').each((_, a) => { try {
                if (new URL(fragment(a).attr('href')!, page).href === url)
                    fragment(a).attr('href', magnet);
            }
            catch { /* link inválido */ } });
        promote(fragment.html());
    }));
}
/** Validate evidence exposed by a linked child before inheriting the parent's identity.
 * A fragment may omit identity, but any conflicting title/IMDb/season/order vetoes it. */
function linkedPageMatches(html:string,q:StreamQuery,episode:boolean|'download',inheritedOrder?:ReturnType<typeof declaredOrder>):boolean {
    const $=contentDocument(html);
    const heading=$('h1').first().text().trim();
    const ownOrder=pageOrder(html);
    if(ownOrder&&inheritedOrder&&ownOrder!==inheritedOrder)return rejection('LINKED_ORDER_CONFLICT');
    const order=ownOrder??inheritedOrder;
    if(order==='ambiguous'||order&&!episodeSelection(q,order))return rejection('EPISODE_ORDER_UNVERIFIED');
    if(!ownOrder&&order)$('body').append($('<div class="release-order">').text(order==='absolute'?'Numeração absoluta':'Ordem TMDB'));
    const coordinate=nativeCoordinate(q,order);
    const prefixSeason=/^(?:temporada|season)\s*(\d{1,3})\b/i.exec(heading)?.[1];
    const seasons=[...seasonNumbers(heading),...(prefixSeason?[Number(prefixSeason)]:[])];
    if(seasons.some(s=>s!==coordinate.season))return rejection('LINKED_SEASON_CONFLICT');
    if(episode && hasEpisodeNumber(heading) && !episodeMatches(heading,coordinate.season,coordinate.episode))return rejection('LINKED_EPISODE_CONFLICT');
    if(sequelConflict(heading,q)||partConflict(heading,q))return rejection('LINKED_WORK_CONFLICT');
    // Pure season headings are legitimate fragments; named headings must match the work.
    const title=heading.replace(/\s*[:\-–]?\s*(?:S\d{1,3}E\d{1,4}|\d{1,3}x\d{1,4})\b.*$/i,'').trim();
    const generic=!title || /^(?:(?:temporada|season)\s*\d+|\d+[ªºa]?\s*temporada)$/i.test(title) || episode==='download'&&/^(?:download|baixar|obter torrent|link de download)$/i.test(title);
    if(!generic)$('h1').first().text(title);
    else $('h1').remove();
    const hasIdentity=$('script[type="application/ld+json"],a[href*="imdb.com/"]').length>0;
    if(generic && !hasIdentity){
        return true; // Any declared order was checked above before inheriting identity.
    }
    if(generic)$('body').prepend($('<h1>').text(q.titlePt||q.titleOriginal||q.title||''));
    return pageMatches($.html(),q);
}
/** Only the validated Vaca show's own season routes, including its public season index. */
async function expandVaca(html:string,pageUrl:string,q:StreamQuery,signal:AbortSignal,f:typeof fetch):Promise<string>{
    if(q.season===undefined||!pageMatches(html,q))return html;
    const page=new URL(pageUrl);const slug=/^\/(?:pt\/)?tv-shows\/([^/]+)\/?$/.exec(page.pathname)?.[1];
    if(!slug)return html;
    const ownSeason=(url:URL)=>url.origin===page.origin && !url.search && new RegExp(`^/(?:pt/)?tv/${slug.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}/season/temporada-${q.season}/?$`).test(url.pathname);
    const find=(body:string,predicate:(url:URL)=>boolean)=>{
        const $=load(body);let found:string|undefined;
        $('aside,footer,nav,.related,.related-posts').remove();
        $('a[href]').each((_,a)=>{try{const u=new URL($(a).attr('href')!,page);if(!found&&predicate(u))found=u.href;}catch{/* malformed public link */}});return found;
    };
    let seasonUrl=find(html,ownSeason);
    if(!seasonUrl){
        const index=find(html,u=>u.origin===page.origin && /^\/(?:pt\/)?season-internal\/$/.test(u.pathname) && /^\d+$/.test(u.searchParams.get('show')||'') && [...u.searchParams.keys()].every(k=>k==='show'));
        if(index){const list=await getPage(index,signal,f);seasonUrl=find(list.html,ownSeason);}
    }
    if(!seasonUrl)return html;
    const season=await getPage(seasonUrl,signal,f);
    if(!linkedPageMatches(season.html,q,false))return html;
    return html+season.html;
}
/** Endpoint público usado pelo formulário do Vaca; não executa scripts do site. */
function vacaSearchPage(raw: string, pageUrl: string): string {
    let value: unknown;
    try {
        value = JSON.parse(raw);
    }
    catch {
        throw new SourceFailure('PARSE_ERROR');
    }
    if (!Array.isArray(value))
        throw new SourceFailure('PARSE_ERROR');
    const $ = load('<div class="source-result"></div>');
    let rejected=0;
    for (const item of value.slice(0, 30)) {
        if (!item || typeof item !== 'object' || typeof item.link !== 'string' || typeof item.title !== 'string')
            {rejected++;continue;}
        try {
            const url = new URL(item.link, pageUrl);
            if (url.origin !== new URL(pageUrl).origin || !/^\/(?:pt\/)?(?:movie|tv-shows)\//.test(url.pathname))
                {rejected++;continue;}
            $('<a>').attr('href', url.href).attr('title', item.title).text(item.title).appendTo('.source-result');
        }
        catch { rejected++; }
    }
    if(rejected)siteRuns.getStore()?.issues.push(new SourceFailure('LAYOUT_UNRECOGNIZED'));
    event('source',value.length?'SEARCH_ROWS_RECEIVED':'SEARCH_EMPTY_ARRAY','unknown');
    return $.html();
}
async function pageFetch(url: string, init: RequestInit, f: typeof fetch): Promise<Response> {
    let target = new URL(url);
    const origin = target.origin;
    for (let hop = 0; hop < 5; hop++) {
        if (!['http:', 'https:'].includes(target.protocol) || target.origin !== origin && !(new URL(url).hostname.includes('starck') && /^(?:www\.)?starckfilmes-v\d+\.com$/.test(target.hostname) && target.protocol === 'https:'))
            throw new SourceFailure('REDIRECT_BLOCKED');
        const run = siteRuns.getStore();
        if (run && run.requests >= (run.id==='torrent9'?6:40))
            throw new SourceFailure('BUDGET_EXHAUSTED');
        if (run)
            run.requests++;
        const response = await f(target.href, { ...init, redirect: 'manual' });
        if (![301, 302, 303, 307, 308].includes(response.status))
            return response;
        if(run?.id==='torrent9'){
            await response.body?.cancel();
            throw new SourceFailure('REDIRECT_BLOCKED',response.status);
        }
        const next = response.headers.get('location');
        await response.body?.cancel();
        if (!next)
            throw new SourceFailure('REDIRECT_BLOCKED');
        target = new URL(next, target);
    }
    throw new SourceFailure('REDIRECT_BLOCKED');
}
async function getPage(url: string, signal: AbortSignal, f: typeof fetch): Promise<{
    html: string;
    url: string;
}> {
    const run = siteRuns.getStore();
    const read = async () => {
        const bounded=AbortSignal.any([signal,AbortSignal.timeout(run?.id==='bludv'&&isBluDVBrowserFetch(f)?120000:10000)]);
        event('request', 'ACCESS_STARTED', 'unknown');
        const res = await pageFetch(url, { signal: bounded, headers: { Accept: run?.id==='knaben'||run?.id==='thepiratebay'||new URL(url).pathname.startsWith('/wp-json/')?'application/json':run?.id==='nyaa'?'application/rss+xml, application/xml':'text/html' } }, f).catch((error: unknown) => {
            throw sourceFailure(error, bounded);
        });
        if(bounded.aborted){void res.body?.cancel().catch(()=>{});bounded.throwIfAborted();}
        if (!res.ok) {
            await res.body?.cancel();
            throw new SourceFailure(res.status === 403 ? 'BLOCKED' : res.status === 429 ? 'RATE_LIMITED' : 'HTTP_ERROR', res.status, retryAfter(res.headers.get('retry-after')));
        }
        let bytes = 0;
        const chunks: Uint8Array[] = [];
        if (!res.body)
            throw new SourceFailure('LAYOUT_UNRECOGNIZED');
        const reader = res.body.getReader();
        const cancel = () => { void reader.cancel().catch(() => { }); };
        bounded.addEventListener('abort', cancel, { once: true });
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                bytes += value.byteLength;
                if (bytes > 2 * 1024 ** 2)
                    throw new SourceFailure('RESPONSE_TOO_LARGE');
                chunks.push(value);
            }
        }
        catch(error){throw sourceFailure(error,bounded);}
        finally {
            bounded.removeEventListener('abort', cancel);
            await reader.cancel().catch(() => { });
        }
        bounded.throwIfAborted();
        const html = Buffer.concat(chunks).toString('utf8');
        if (res.headers.get('cf-mitigated') === 'challenge' || /<title>\s*(?:Just a moment|Attention Required|Um momento)|id=["'](?:challenge-(?:form|running|stage)|cf-error-details)["']/i.test(html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')))
            throw new SourceFailure('BLOCKED', res.status);
        event('request', 'PAGE_READ', 'accepted');
        return { html, url: res.url || url };
    };
    event('request', 'QUEUED', 'unknown');
    try {
        return run ? await run.policy.run(run.id, signal, read) : await read();
    }
    catch (error) {
        const issue = sourceFailure(error, signal);
        run?.issues.push(issue);
        event('source', issue.code, 'unknown');
        throw issue;
    }
}
export async function searchSite(site: TorrentSite, query: StreamQuery, signal: AbortSignal, f: typeof fetch = sourceFetch, progress?: (streams: Stream[]) => void): Promise<Stream[]> {
    return siteRuns.run({ id: site.id, policy: site.id==='torrent9'?torrent9Policy(f):policyFor(f, f === sourceFetch), requests: 0, issues: [], progress }, () => observation.run({ source: site.id, stage: 'source' }, () => runSearchSite(site, query, signal, f)));
}
async function runSearchSite(site: TorrentSite, query: StreamQuery, signal: AbortSignal, f: typeof fetch): Promise<Stream[]> {
    const indexed=site.id==='nyaa'||site.id==='knaben'||site.id==='animetosho'||site.id==='aniraws'||site.id==='thepiratebay'||site.id==='torrent9';
    const indexedTitles=indexed?indexSearchPlan(query,site.id):undefined;
    // API Bay's observed contract searches the work, with coordinates verified
    // locally. Avoid spending requests on SxxExx query variants before that work.
    const titles = site.id==='thepiratebay'||site.id==='torrent9' ? indexedTitles!.filter((p,i,a)=>a.findIndex(n=>nameKey(n.name)===nameKey(p.name))===i).map(p=>({...p,term:p.name,reason:'plain-fallback' as const})) : indexedTitles??planSearch(query, site.id);
    const planningTrace = traces.getStore();
    if (planningTrace && !planningTrace.closed && planningTrace.searchPlans.length < 20) {
        const allNames = new Set(titleNames(query).map(n => nameKey(n.name)));
        const selectedNames = new Set(titles.map(t => nameKey(t.name)));
        planningTrace.searchPlans.push({ site: site.id, availableNames: allNames.size, deferredNames: [...allNames].filter(name => !selectedNames.has(name)).length,
            terms: titles.map(t => ({ ...t, term: safeText(t.term), name: safeText(t.name) })) });
    }
    if (!titles.length) {
        siteRuns.getStore()?.issues.push(new SourceFailure('NO_TITLE'));
        note(site.id, false, 'Título indisponível: configure TMDB ou verifique metadados.');
        return [];
    }
    const collected: Stream[] = [];
    try {
        const visited = new Set<string>();
        let opaqueFallbacks = 0;
        let paginationFailure: string | undefined;
        // Faz consultas limitadas e sequenciais; para após encontrar resultados válidos.
        for (const planned of titles) {
            const title = planned.term;
            const trace = traces.getStore();
            if (trace && !trace.closed && trace.terms.length < 50)
                trace.terms.push({ site: site.id, term: safeText(title), name: safeText(planned.name), reason: planned.reason, role: planned.role, source: planned.source });
            try {
                signal.throwIfAborted();
                if(site.id==='torrent9'){
                    const search=new URL(site.searchPath+encodeURIComponent(title.replace(/\s+/g,'-')),site.baseUrl);
                    const page=await getPage(search.href,signal,f);
                    const parsed=torrent9Search(page.html,page.url,query);
                    for(const code of parsed.issues)siteRuns.getStore()?.issues.push(new SourceFailure(code));
                    const links=parsed.links.filter(l=>!visited.has(l.url));
                    if(parsed.limited||links.length>3)siteRuns.getStore()?.issues.push(new SourceFailure('BUDGET_EXHAUSTED'));
                    for(const link of links.slice(0,3)){
                        visited.add(link.url);
                        try{
                            const detail=await getPage(link.url,signal,f);
                            const result=torrent9Detail(detail.html,link.title,query);
                            for(const code of result.issues)siteRuns.getStore()?.issues.push(new SourceFailure(code));
                            if(result.limited)siteRuns.getStore()?.issues.push(new SourceFailure('BUDGET_EXHAUSTED'));
                            for(const row of result.rows){
                                if(collected.some(s=>s.extra?.infoHash===row.hash))continue;
                                const stream=indexedStream(row,query,'torrent9');
                                if(stream){collected.push(stream);const t=traces.getStore();if(t&&!t.closed)t.counts['raw:'+site.id]=(t.counts['raw:'+site.id]||0)+1;}
                            }
                        }catch(error){if(signal.aborted)throw error;break;}
                    }
                    siteRuns.getStore()?.progress?.(collected);
                    if(collected.length)break;
                    continue;
                }
                const search = new URL(site.searchPath, site.baseUrl);
                search.searchParams.set(site.searchParam, title);
                if(site.id==='thepiratebay')search.searchParams.set('cat','0');
                const page = await getPage(site.id==='thepiratebay'?search.href.replace(/\+/g,'%20'):search.href, signal, f);
                if(site.id==='nyaa'||site.id==='knaben'||site.id==='animetosho'||site.id==='aniraws'||site.id==='thepiratebay'){
                    const parsed=site.id==='nyaa'?nyaaPage(page.html):site.id==='knaben'?knabenPage(page.html):site.id==='thepiratebay'?pirateBayPage(page.html):asianIndexPage(page.html,site.id);
                    for(const code of parsed.issues)siteRuns.getStore()?.issues.push(new SourceFailure(code));
                    if(parsed.limited){siteRuns.getStore()?.issues.push(new SourceFailure('BUDGET_EXHAUSTED'));event('source','INDEX_PAGE_LIMIT','unknown');}
                    for(const row of parsed.rows){
                        if(collected.some(s=>s.extra?.infoHash===row.hash))continue;
                        const stream=indexedStream(row,query,site.id);if(stream){collected.push(stream);const t=traces.getStore();if(t&&!t.closed)t.counts['raw:'+site.id]=(t.counts['raw:'+site.id]||0)+1;}
                    }
                    siteRuns.getStore()?.progress?.(collected);
                    if(site.id==='thepiratebay'&&collected.length)break;
                    continue;
                }
                const searchHtml = site.id === 'vaca' ? vacaSearchPage(page.html, page.url) : page.html;
                const parsedLinks = rankedSearchLinks(searchHtml, page.url, query, site.resultSelector);
                let links = site.id==='hdrtorrents'?parsedLinks.filter(link=>link.titleScore>0):parsedLinks;
                if(site.id==='hdrtorrents' && parsedLinks.length && !links.length)event('source','NO_RELEVANT_SEARCH_CARDS','unknown');
                if (!parsedLinks.length && site.id !== 'vaca' && !explicitlyEmpty(searchHtml))
                    siteRuns.getStore()?.issues.push(new SourceFailure('LAYOUT_UNRECOGNIZED'));
                const threshold = query.season === undefined ? 100 : 140;
                // HDR's fuzzy search returns many unrelated cards. Spend the next
                // request on another verified name unless this page identifies the work.
                const next = (site.id === 'redetorrents'||site.id==='hdrtorrents'&&links.length>0) && (links[0]?.score ?? 0) < threshold ? nextSearchPage(page.html, page.url) : undefined;
                if (next) {
                    try {
                        const second = await getPage(next, signal, f);
                        const secondLinks=rankedSearchLinks(second.html, second.url, query, site.resultSelector);
                        links = [...links, ...(site.id==='hdrtorrents'?secondLinks.filter(link=>link.titleScore>0):secondLinks)].sort((a, b) => b.score - a.score);
                    }
                    catch (error) {
                        paginationFailure = error instanceof Error ? error.message : 'Falha ao ler a segunda página da busca.';
                    }
                }
                const out: Stream[] = collected;
                let failures = 0;
                let protectedLinks = false;
                // Lotes pequenos para não visitar indefinidamente resultados de títulos comuns.
                const contextual = planned.reason === 'context-season' || planned.reason === 'context-year';
                const plain = planned.reason === 'plain-fallback';
                let candidates = links.filter(link => !visited.has(link.url));
                if (contextual || plain) {
                    const relevant = candidates.filter(link => link.titleScore > 0);
                    if (plain && !relevant.length && opaqueFallbacks < 1) {
                        candidates = candidates.filter(link => link.score >= 0).slice(0, 1);
                        opaqueFallbacks += candidates.length;
                    } else candidates = relevant;
                }
                const batch = [...new Set(candidates.map(link => link.url))].slice(0, contextual || plain ? 3 : 6);
                batch.forEach(url => visited.add(url));
                for (let i = 0; i < batch.length; i += 3) {
                    const results = await Promise.allSettled(batch.slice(i, i + 3).map(async (url) => withCandidate(site.id, 'page', url, async () => {
                        let detail = await getPage(url, signal, f);
                        const promote=(html:string)=>{const found=pageStreams(html,query,site);out.push(...found);siteRuns.getStore()?.progress?.(out);};
                        if (site.id === 'vaca') {
                            promote(detail.html);
                            const base=load(detail.html);base('a[href^="magnet:"],a[data-u]').remove();
                            detail={...detail,html:await expandVaca(base.html(),detail.url,query,signal,f)};
                        }
                        if (pageMatches(detail.html, query) && /data-u=|filmedl\.com|systemtech\.space|ss-ep-btn-dl/i.test(detail.html))
                            protectedLinks = true;
                        if(site.id==='bludvplay')await expandBluDVPlay(detail.html,detail.url,query,signal,f,promote);
                        else {
                            promote(detail.html);
                            if (site.id === 'bludv' && pageMatches(detail.html, query) && !pageStreams(detail.html, query, site).length) {
                                const endpoint = declaredPublicPostUrl(detail.html, detail.url);
                                if (endpoint) {
                                    const post = await getPage(endpoint, signal, f);
                                    let data: unknown;
                                    try { data = JSON.parse(post.html); } catch { throw new SourceFailure('PARSE_ERROR'); }
                                    const rendered = publicPostHtml(data, detail.html, detail.url, endpoint);
                                    if (!rendered) throw new SourceFailure('PARSE_ERROR');
                                    // The normal parser revalidates identity, episode and language.
                                    promote(rendered);
                                }
                            }
                        }
                    })));
                    for (const r of results) {
                        if (r.status === 'rejected')
                            failures += 1;
                    }
                }
                if (out.length) {
                    const unique = [...new Map(out.map(s => [String(s.extra?.infoHash)+':'+JSON.stringify(s.episodeSelection??null), s])).values()];
                    const packs = unique.filter(s => s.seasonPack).length;
                    note(site.id, failures === 0 && !paginationFailure, `${failures || paginationFailure ? 'Busca parcial. ' : ''}${unique.length} torrent(s) localizado(s).${packs ? ` ${packs} pacote(s) de temporada: o TorBox precisa selecionar o arquivo do episódio.` : ''}`);
                    return unique;
                }
                if (protectedLinks) {
                    const issue = new SourceFailure('UNSUPPORTED_LINKS');
                    siteRuns.getStore()?.issues.push(issue);
                    paginationFailure = issue.message;
                }
                const recent = siteRuns.getStore()?.issues.at(-1);
                if (recent && ['BROWSER_UNAVAILABLE', 'BLOCKED', 'RATE_LIMITED', 'RECOVERING', 'QUEUE_FULL', 'BUDGET_EXHAUSTED', 'TIMEOUT', 'QUEUE_TIMEOUT', 'DNS_ERROR', 'TLS_ERROR', 'NETWORK_ERROR', 'HTTP_ERROR'].includes(recent.code))
                    throw recent;
            }
            catch (error) {
                const issue = sourceFailure(error, signal);
                const run = siteRuns.getStore();
                if (run && !run.issues.includes(issue))
                    run.issues.push(issue);
                if (signal.aborted)
                    throw issue;
                paginationFailure = issue.message;
                if (['BROWSER_UNAVAILABLE', 'BLOCKED', 'RATE_LIMITED', 'RECOVERING', 'QUEUE_FULL', 'BUDGET_EXHAUSTED', 'TIMEOUT', 'QUEUE_TIMEOUT', 'DNS_ERROR', 'TLS_ERROR', 'NETWORK_ERROR', 'HTTP_ERROR'].includes(issue.code))
                    break;
            }
        }
        if(indexed&&collected.length){
            const score=(s:Stream)=>(s.languages?.some(l=>/Portuguese/.test(l))?2:0)+(s.subtitleLanguages?.some(l=>/^(?:PT|POR)[-_]BR$/i.test(l))?1:0);
            const chosen=collected.sort((a,b)=>score(b)-score(a)).slice(0,100);
            if(collected.length>100)siteRuns.getStore()?.issues.push(new SourceFailure('BUDGET_EXHAUSTED'));
            note(site.id,true,`${chosen.length} torrent(s) localizado(s) no índice; identidade e numeração avaliadas pelo release.`);
            return chosen;
        }
        const issues = siteRuns.getStore()?.issues || [];
        note(site.id, !paginationFailure && !issues.length, `${paginationFailure || issues.length ? `Busca parcial: ${paginationFailure || issues.at(-1)?.message} ` : ''}Busca concluída nas páginas consultadas sem correspondências com magnet.`);
        const current = traces.getStore()?.sources.find(s => s.id === site.id);
        if (current && !issues.length)
            current.code = 'EMPTY';
        return [];
    }
    catch (error) {
        note(site.id, false, signal.aborted ? 'Tempo de busca esgotado.' : error instanceof Error ? error.message : 'Falha ao consultar a fonte.');
        return collected;
    }
}
