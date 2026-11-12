import {load} from 'cheerio';
import type {Stream,StreamQuery} from '../types.js';
import {parseMagnet,normalizeInfoHash,episodeMatches,seasonNumbers,seasonPackMatches,hasEpisodeNumber,multipleEpisodes} from '../torrents.js';
import {titleNames,nameKey,planSearch,type SearchTerm} from '../search-plan.js';
import {continuationConflict,partOrCourConflict} from '../work-match.js';
import {fromUpstream} from './upstream.js';
import {normalizeLanguage} from '../languages.js';
import {withCandidate,rejection,event,mediaEvidence,safeText} from '../trace.js';
import type {SourceCode} from '../source-policy.js';

export interface IndexedRelease {title:string;hash:string;magnet:string;magnetTitle?:string;sizeBytes?:number;seeders?:number;category?:string;origin?:string;pageAudio?:string[];pageSubtitles?:string[];}
export interface IndexPage {rows:IndexedRelease[];issues:SourceCode[];limited:boolean;}
/** Four precise queries plus a plain alias for packs; never an inferred episode offset. */
export function indexSearchPlan(q:StreamQuery,site:string):SearchTerm[]{
 const planned=planSearch(q,site,{audience:'international'});
 const names=planned.filter((p,i)=>planned.findIndex(other=>nameKey(other.name)===nameKey(p.name))===i);
 if(q.type==='movie'||q.season===undefined||q.episode===undefined)return planned;
 const coordinate=`S${String(q.season).padStart(2,'0')}E${String(q.episode).padStart(2,'0')}`;
 const precise=names.slice(0,4).map(p=>({...p,term:p.name+' '+coordinate,reason:'context-season'as const}));
 const fallback=names.find(p=>p.reason==='latin-alternative')??names[0];
 return fallback?[...precise,{...fallback,term:fallback.name,reason:'plain-fallback'}]:precise;
}
const number=(v:unknown):number|undefined=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:undefined;
const textNumber=(v:string)=>/^\d+$/.test(v.trim())?number(Number(v)):undefined;
const size=(v:string):number|undefined=>{const m=/^(\d+(?:\.\d+)?)\s*(B|KiB|MiB|GiB|TiB)$/.exec(v.trim());if(!m)return;const n=Number(m[1])*1024**(['B','KiB','MiB','GiB','TiB'].indexOf(m[2]!));return Number.isSafeInteger(n)&&n>0?n:undefined;};

/** Read the advertised RSS only: never fetch the .torrent link or descriptions. */
export function nyaaPage(raw:string):IndexPage {
 const $=load(raw,{xml:true});const rows:IndexedRelease[]=[],issues:SourceCode[]=[];
 let channelOrigin='';try{channelOrigin=new URL($('rss > channel > link').first().text()).origin;}catch{/* invalid envelope below */}
 if($('rss > channel').length!==1||!$('rss > channel > title').text().trim()||channelOrigin!=='https://nyaa.si')return{rows,issues:['LAYOUT_UNRECOGNIZED'],limited:false};
 const items=$('rss > channel > item');
 items.slice(0,100).each((_,item)=>{
  const field=(key:string)=>$(item).children().filter((_,node)=>node.type==='tag'&&node.name===key).first().text();
  const title=field('title').trim(),hash=normalizeInfoHash(field('nyaa:infoHash').trim());
  if(!title||title.length>600||!hash){issues.push('PARSE_ERROR');return;}
  const magnet=new URL('magnet:?xt=urn:btih:'+hash);magnet.searchParams.set('dn',title);
  rows.push({title,hash,magnet:magnet.href,sizeBytes:size(field('nyaa:size')),seeders:textNumber(field('nyaa:seeders')),category:field('nyaa:category').trim()||undefined,origin:'Nyaa'});
 });
 return{rows,issues,limited:items.length>100};
}
/** Public GET API. Returned details/download addresses are data, never fetch targets. */
export function knabenPage(raw:string):IndexPage {
 const rows:IndexedRelease[]=[],issues:SourceCode[]=[];let value:unknown;
 try{value=JSON.parse(raw);}catch{return{rows,issues:['PARSE_ERROR'],limited:false};}
 if(!value||typeof value!=='object'||Array.isArray(value)||!Array.isArray((value as Record<string,unknown>).hits)||'error'in value)return{rows,issues:['PARSE_ERROR'],limited:false};
 const result=value as {hits:unknown[];total?:unknown};
 for(const item of result.hits.slice(0,100)){
  if(!item||typeof item!=='object'||Array.isArray(item)){issues.push('PARSE_ERROR');continue;}
  const r=item as Record<string,unknown>,title=typeof r.title==='string'?r.title.trim():'';
  const hash=typeof r.hash==='string'?normalizeInfoHash(r.hash):undefined;
  const m=typeof r.magnetUrl==='string'&&r.magnetUrl.length<=16384?parseMagnet(r.magnetUrl):undefined;
  if(!title||title.length>600||r.hash!=null&&!hash||r.magnetUrl!=null&&!m||!hash&&!m||hash&&m&&hash!==m.infoHash){issues.push('PARSE_ERROR');continue;}
  if(m&&new URL(m.magnet).searchParams.getAll('xt').filter(xt=>/^urn:btih:/i.test(xt)).some(xt=>normalizeInfoHash(xt.slice(9))!==m.infoHash)){issues.push('PARSE_ERROR');continue;}
  const chosen=hash||m!.infoHash;
  const magnet=m?.magnet||(()=>{const u=new URL('magnet:?xt=urn:btih:'+chosen);u.searchParams.set('dn',title);return u.href;})();
  rows.push({title,hash:chosen,magnet,magnetTitle:m?.name,sizeBytes:number(r.bytes),seeders:number(r.liveSeeders)??number(r.seeders),category:typeof r.category==='string'?r.category:undefined,origin:typeof r.tracker==='string'?safeText(r.tracker,60):undefined});
 }
 const total=number(result.total);
 if(!result.hits.length&&total!==undefined&&total>0)issues.push('LAYOUT_UNRECOGNIZED');
 return{rows,issues,limited:result.hits.length>100||total!==undefined&&total>result.hits.length};
}
/** API Bay is the direct public TPB search API. Ignore returned URLs, usernames,
 * language/category claims beyond the numeric video categories and all badges. */
export function pirateBayPage(raw:string):IndexPage {
 const rows:IndexedRelease[]=[],issues:SourceCode[]=[];let value:unknown;
 try{value=JSON.parse(raw);}catch{return{rows,issues:['PARSE_ERROR'],limited:false};}
 if(!Array.isArray(value))return{rows,issues:['PARSE_ERROR'],limited:false};
 // The API's documented empty response is a single id=0 sentinel.
 if(value.length===1&&value[0]?.id==='0'&&value[0]?.name==='No results returned')return{rows,issues,limited:false};
 const apiNumber=(v:unknown)=>typeof v==='string'&&/^\d+$/.test(v)?number(Number(v)):number(v);
 for(const item of value.slice(0,100)){
  if(!item||typeof item!=='object'||Array.isArray(item)){issues.push('PARSE_ERROR');continue;}
  const r=item as Record<string,unknown>,title=typeof r.name==='string'?r.name.trim():'';
  const hash=typeof r.info_hash==='string'?normalizeInfoHash(r.info_hash):null;
  const id=apiNumber(r.id),category=apiNumber(r.category);
  if(!id||!title||title.length>600||!hash||category===undefined){issues.push('PARSE_ERROR');continue;}
  // Audio, software, games, adult, clips and music videos never become video candidates.
  if(![200,201,202,205,207,208,209,299].includes(category))continue;
  const magnet=new URL('magnet:?xt=urn:btih:'+hash);magnet.searchParams.set('dn',title);
  rows.push({title,hash,magnet:magnet.href,sizeBytes:apiNumber(r.size),seeders:apiNumber(r.seeders),
   category:[205,208].includes(category)?'TV':[201,202,207,209].includes(category)?'Movies':undefined,origin:'ThePirateBay'});
 }
 // API Bay has no total/continuation contract here: a full retained page is partial.
 return{rows,issues,limited:value.length>=100};
}
const normalize=(text:string)=>text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
function knownPrefix(prefix:string,q:StreamQuery):boolean{
 const canonical=[q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((n):n is string=>!!n);
 const names=titleNames(q).map(n=>normalize(n.name));const known=(s:string)=>names.includes(normalize(s))&&!continuationConflict(s,canonical)&&!partOrCourConflict(s,canonical);
 if(known(prefix))return true;
 const aliases=/^(.+?)\s*\(([^()]*)\)\s*$/.exec(prefix);
 return !!aliases&&known(aliases[1]!)&&aliases[2]!.split('|').every(a=>!!a.trim()&&known(a));
}
function releaseParts(label:string){
 const core=label.replace(/^(?:\[[^\]]{1,100}\][ ._-]*){1,3}/,'').replace(/^[ ._-]+/,'');
 const stop=/(?:\bS\d{1,3}(?=E|\b)|\b\d{1,3}x\d+|\b(?:ep(?:isode|is[oó]dio)?|e)[ ._-]*\d+|\b(?:season)[ ._-]*\d+|\b\d{1,3}(?:st|nd|rd|th|[ªºa])?[ ._-]*(?:season|temporada)\b|\b(?:19|20)\d{2}\b|\b(?:2160p|4k|1440p|1080p|720p|480p|web[ ._-]*dl|webrip|bluray|bdrip|hdtv|complete|batch|dual[ ._-]*audio)\b|[ ._]-[ .]*\d{1,4}|\[)/i.exec(core);
 const prefix=core.slice(0,stop?.index??core.length).replace(/[ ._-]+$/,'');
 return{core,prefix,technical:core.slice(stop?.index??core.length)};
}
/** Extra numeric tokens may describe another episode. Remove only explicit technical
 * units/coordinates, never assume a remaining number is harmless or an offset. */
function unscopedNumber(technical:string):boolean{
 const rest=technical
  .replace(/\bS\d{1,3}(?:[ ._-]*E\d{1,4}(?:(?:[ .]*-[ .]*E?|E)[ .]*\d{1,4})*(?:v\d+)?)?\b/gi,' ')
  .replace(/\b\d{1,3}x\d{1,4}(?:[ .]*-[ .]*\d{1,4})?(?:v\d+)?\b/gi,' ')
  .replace(/\b(?:episode|epis[oó]dio|ep|e)[ ._-]*\d{1,4}(?:v\d+)?\b/gi,' ')
  .replace(/\b(?:season[ ._-]*\d{1,3}|\d{1,3}(?:st|nd|rd|th|[ªºa])?[ ._-]*(?:season|temporada)|(?:part|parte|cour)[ ._-]*\d{1,2})\b/gi,' ')
  .replace(/\b(?:2160p|1440p|1080p|720p|480p|4k|8k|(?:h|x)[ ._-]*26[45]|(?:8|10|12|16|24|32)[ ._-]*bit|(?:19|20)\d{2})\b/gi,' ')
  .replace(/(?:\b(?:aac|ddp|dts|ac3)[ ._-]*[257]\.[01]|\b[257]\.[01])(?:\b|(?=h[ .]?26[45]))/gi,' ')
  .replace(/\b\d+(?:\.\d+)?\s*(?:KiB|MiB|GiB|TiB|KB|MB|GB|TB|kbps|Mbps|Hz|fps)\b/gi,' ');
 return /\b\d{1,4}(?:v\d+)?\b/i.test(rest);
}
function matchingRelease(label:string,q:StreamQuery):{technical:string;pack:boolean}|undefined {
 const {core,prefix,technical}=releaseParts(label);
 const canonical=[q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((n):n is string=>!!n);
 if(continuationConflict(core,canonical)){rejection('SEQUEL_CONFLICT');return;}
 if(partOrCourConflict(core,canonical)){rejection('PART_OR_COUR_UNMAPPED');return;}
 if(!knownPrefix(prefix,q)){rejection('RELEASE_IDENTITY_UNVERIFIED');return;}
 if(/\b(?:specials?|ova|ona|oad|trailer|sample|extras?|recap)\b/i.test(technical)){rejection('SPECIAL_OR_EXTRA_UNVERIFIED');return;}
 if(q.type==='movie'){
  if(hasEpisodeNumber(core)||seasonNumbers(core).length){rejection('TYPE_CONFLICT');return;}
  const year=/\b((?:19|20)\d{2})\b/.exec(technical)?.[1];
  if(!year||!q.year){rejection('MOVIE_YEAR_UNVERIFIED');return;}
  if(Number(year)!==q.year){rejection('YEAR_CONFLICT');return;}
  return{technical,pack:false};
 }
 if(q.season===undefined||q.episode===undefined){rejection('INPUT_EPISODE_ORDER_UNVERIFIED');return;}
 // A year directly after the work name identifies an edition; a later technical
 // season year need not be the show's premiere year.
 const editionYear=/^(?:[ ._-]|\[|\(|\{)*((?:19|20)\d{2})\b/.exec(technical)?.[1];
 if(editionYear&&q.year&&Number(editionYear)!==q.year){rejection('YEAR_CONFLICT');return;}
 if(unscopedNumber(technical)){rejection('RELEASE_NUMBERING_AMBIGUOUS');return;}
 if(seasonNumbers(core).includes(q.season)&&episodeMatches(core,q.season,q.episode))return{technical,pack:multipleEpisodes(core)};
 // A bare episode/range is never a season pack, even with an Sxx elsewhere.
 if(/(?:^|[ ._])-[ .]*\d{1,4}|\[\d{1,4}(?:v\d+)?\]|\b\d{1,4}(?:v\d+)?[ .]*-[ .]*\d{1,4}\b/i.test(technical)){rejection('ABSOLUTE_ORDER_UNPROVEN');return;}
 if(seasonPackMatches(core,q.season,q.episode))return{technical,pack:true};
 rejection('EPISODE_OR_PACK_AMBIGUOUS');return;
}
/** Check a search card before following its public detail page. */
export function indexedReleaseMatches(title:string,q:StreamQuery):boolean{return !!matchingRelease(title,q);}
export function indexedStream(row:IndexedRelease,q:StreamQuery,source:'nyaa'|'knaben'|'animetosho'|'aniraws'|'thepiratebay'|'torrent9'):Stream|undefined {
 const provider={nyaa:'Nyaa',knaben:'Knaben',animetosho:'AnimeTosho',aniraws:'Aniraws',thepiratebay:'ThePirateBay',torrent9:'Torrent9'}[source];
 return withCandidate(source,'release',row.hash+':',()=>{
  if(row.category&&/\b(?:audio|music|books?|software|games?|xxx|adult|amv)\b|music.video/i.test(row.category)){rejection('TYPE_CONFLICT');return;}
  if(row.category&&q.type==='movie'&&/^TV\b/i.test(row.category)||row.category&&q.type!=='movie'&&/^Movies?\b/i.test(row.category)){rejection('TYPE_CONFLICT');return;}
  const match=matchingRelease(row.title,q);if(!match)return;
  const dn=row.magnetTitle?matchingRelease(row.magnetTitle,q):undefined;
  if(row.magnetTitle&&!dn)return;
  if(dn&&dn.pack!==match.pack){rejection('RELEASE_EPISODE_CONTEXT_CONFLICT');return;}
  let hints=[match.technical,dn?.technical].filter(Boolean).join(' ');
  for(const n of titleNames(q))hints=hints.replaceAll('['+n.name+']','');
  // Only an explicit audio/dub phrase overrides a separate subtitle list.
  const audio=[...hints.matchAll(/\b(PT-BR|POR-BR|PT-PT|Portuguese|Japanese|Korean|Chinese|English)[ ._-]+(?:dub|audio)\b/gi)].map(m=>normalizeLanguage(m[1]!));
  for(const m of hints.matchAll(/\[(?:dual(?:[ ._-]*audio)?|audio)\]\s*\[((?:(?:JPN|KOR|CHI|ENG|PT-BR|POR-BR|PT-PT)[ ,/]+)*(?:JPN|KOR|CHI|ENG|PT-BR|POR-BR|PT-PT))\]/gi))audio.push(...m[1]!.split(/[ ,/]+/).map(normalizeLanguage));
  const raw={name:provider,title:row.title,infoHash:row.hash,sources:parseMagnet(row.magnet)?.sources,...(row.sizeBytes!==undefined?{sizeBytes:row.sizeBytes}:{}),...(row.seeders!==undefined?{seeders:row.seeders}:{})};
  // Audio inferred from the release stays a label hint, never a provider-declared field.
  const stream=fromUpstream({...raw,title:hints,...(audio.length?{languages:audio}:{})},provider);if(!stream)return;
  stream.name=row.title;stream.extra=raw;stream.magnet=row.magnet;
  stream.mediaHints=stream.languages?.map(language=>({kind:'audio' as const,language,provider,source:'release-label' as const}));
  stream.workNames=titleNames(q).map(n=>n.name);stream.workCanonicalNames=[q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((n):n is string=>!!n);
  stream.provenance=[provider];stream.display={release:row.title,context:row.title};
  if(match.pack){stream.seasonPack=true;stream.requiresFileSelection=true;}
  if(!row.category){stream.requiresFileSelection=true;event('source','CATEGORY_UNVERIFIED','unknown');}
  if(row.origin&&source==='knaben')event('source','INDEXED_ORIGIN_'+safeText(row.origin,40),'unknown');
  if(/multiple[ ._-]*subtitle|multi[ ._-]*sub|\b(?:subs?|subtitles?|softsubs?|hardsubs?|legendas?)\b/i.test(hints)){
   stream.subtitleLanguages=[...new Set([...hints.matchAll(/\[(ENG|POR-BR|PT-BR|PT-PT|SPA|ARA|FRE|GER|ITA|RUS|JPN|KOR|CHI)\]/gi)].map(m=>m[1]!.toUpperCase()))];
   if(/\b(?:subs?|subtitles?|softsubs?|hardsubs?|legendas?)[ .:_-]+(?:PT-BR|POR-BR)\b/i.test(hints))stream.subtitleLanguages.push('PT-BR');
   stream.subtitleLanguages=[...new Set(stream.subtitleLanguages)];
  }
  if(row.pageAudio||row.pageSubtitles){
   stream.mediaHints=(stream.mediaHints??[]).filter(h=>!(row.pageAudio?.length&&h.kind==='audio')&&!(row.pageSubtitles?.length&&h.kind==='subtitle'));
   if(row.pageAudio?.length){stream.languages=row.pageAudio;stream.mediaHints.push(...row.pageAudio.map(language=>({kind:'audio'as const,language,provider,source:'page-label'as const})));}
   if(row.pageSubtitles?.length){stream.subtitleLanguages=row.pageSubtitles;stream.mediaHints.push(...row.pageSubtitles.map(language=>({kind:'subtitle'as const,language,provider,source:'page-label'as const})));}
  }
  if(source==='aniraws'||source==='animetosho')stream.display.audioEvidence='indicated';
  mediaEvidence(stream);event('episode','CANDIDATE_ACCEPTED','accepted');return stream;
 });
}
