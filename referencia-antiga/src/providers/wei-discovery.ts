import {load} from 'cheerio';
import type {Stream,StreamQuery} from '../types.js';
import {SourceFailure,sourceFailure} from '../source-policy.js';
import {PublicReader} from './public-http.js';
import {nameKey,titleNames} from '../search-plan.js';
import {seasonNumbers,episodeMatches,multipleEpisodes} from '../torrents.js';
import {classifyStream} from '../media-classification.js';
import {event} from '../trace.js';

const ORIGIN='https://weifansub.com.br';
export interface WeiSelection {source:'wei';fileId:string;filename:string;size:number;contentHash?:string;page:string;workTitle:string;workNames:string[];workId:string;year?:number;season?:number;episode?:number;}
interface EpisodeLink {fileId:string;page:string;title:string;section:string;pageText:string;pageSeason?:number;}
function safePage(raw:string):boolean{try{const u=new URL(raw);return u.origin===ORIGIN&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&/^\/\d{4}\/\d\d\/\d\d\/[\w%-]+\/$/i.test(u.pathname);}catch{return false;}}
const titleCore=(s:string)=>s.replace(/\s*(?:\bS\d{1,3}\b|\bSeason\s*\d+|\b\d+[ªºa]?\s*temporada)\s*/gi,' ').replace(/\s*\((?:19|20)\d{2}\)\s*/g,' ').trim();
function titleMatches(s:string,q:StreamQuery){const key=nameKey(titleCore(s));return titleNames(q).some(n=>nameKey(titleCore(n.name))===key);}
function fileMatches(filename:string,names:string[]):boolean{
 const core=filename.replace(/\.mp4$/i,'').replace(/^WEI[ ._-]+FANSUB[ ._-]*/i,'').replace(/_/g,' ');
 const prefix=core.split(/\bS\d{1,3}E\d+|\bEP(?:ISODE)?[ ._-]*\d+|\b(?:19|20)\d{2}\b|\b(?:2160p|1080p|720p|480p|WEB-DL|WEBRIP)\b|\.dub\b/i)[0]!;
 const key=nameKey(prefix);return names.some(n=>nameKey(titleCore(n))===key);
}
function fileCoordinates(s:WeiSelection):boolean{
 if(s.episode===undefined)return s.season===undefined&&!/\b(?:S\d+E\d+|EP\d+)\b/i.test(s.filename.replace(/_/g,' '));
 if(!Number.isSafeInteger(s.season)||s.season!<1||!Number.isSafeInteger(s.episode)||s.episode<1)return false;
 const text=s.filename.replace(/_/g,' ');const seasons=seasonNumbers(text);if(seasons.some(n=>n!==s.season)||multipleEpisodes(text))return false;
 if(seasons.length)return episodeMatches(text,s.season,s.episode);
 const matches=[...text.matchAll(/\bEP(?:ISODE)?[ ._-]*(\d{1,4})\b/gi)];return matches.length===1&&Number(matches[0]![1])===s.episode;
}
export function validWeiSelection(s:WeiSelection):boolean{
 return s.source==='wei'&&/^[a-zA-Z0-9]{8}$/.test(s.fileId)&&safePage(s.page)&&/^(?:tt\d+|kitsu:\d+)$/.test(s.workId)&&typeof s.workTitle==='string'&&s.workTitle.length<=240&&Array.isArray(s.workNames)&&s.workNames.length<=12&&s.workNames.every(n=>typeof n==='string'&&n.length<=240)&&typeof s.filename==='string'&&s.filename.length<=260&&!/[\\/\u0000-\u001f]/.test(s.filename)&&/\.mp4$/i.test(s.filename)&&fileMatches(s.filename,s.workNames)&&fileCoordinates(s)&&Number.isSafeInteger(s.size)&&s.size>0&&(!s.contentHash||/^[a-f\d]{64}$/.test(s.contentHash));
}
export function weiSupports(q:StreamQuery):boolean{return titleNames(q).length>0&&(q.type==='movie'||Number.isSafeInteger(q.season)&&q.season!>0&&Number.isSafeInteger(q.episode)&&q.episode!>0);}
export function weiSearchPages(raw:string,q:StreamQuery):{page:string;title:string}[]{
 const $=load(raw);if(!$('article,.search-results,.no-results,body.search-no-results,.page-title').length)throw new SourceFailure('LAYOUT_UNRECOGNIZED');
 const out=new Map<string,{page:string;title:string}>();for(const e of $('article .post-title a,article .entry-title a').slice(0,50).toArray()){
  const title=$(e).text().trim(),page=$(e).attr('href')??'';if(titleMatches(title,q)&&safePage(page))out.set(page,{page,title});
 }return [...out.values()].slice(0,2);
}
export function weiEpisodes(raw:string,page:string,q:StreamQuery):EpisodeLink[]{
 if(!safePage(page)||!weiSupports(q))return[];
 const $=load(raw);const title=$('h1.page-title,h1.entry-title,h1.post-title,h1').filter((i,e)=>!!$(e).text().trim()).last().text().trim();
 if(!titleMatches(title,q))throw new SourceFailure('LAYOUT_UNRECOGNIZED');const content=$('.post-content').first();if(!content.length)throw new SourceFailure('LAYOUT_UNRECOGNIZED');
 const ids=content.find('a[href*="imdb.com/title/"]').map((i,e)=>$(e).attr('href')?.match(/\/title\/(tt\d+)/)?.[1]).get();if(q.idKind==='imdb'&&ids.some(id=>id!==q.id))return[];
 const lines=content.children().toArray().map(e=>$(e).text().trim());
 const years=lines.flatMap(t=>[...t.matchAll(/\b(?:ano|year|lan[çc]amento)\s*:\s*((?:19|20)\d{2})/gi)].map(m=>Number(m[1])));if(q.year&&years.some(y=>y!==q.year))return[];
 const field=/^(?:[áa]udio(?: original)?|idiomas?|legendas?|ano|year)\s*:/i;
 const firstBlock=lines.findIndex(t=>/^(?:EPIS[ÓO]DIOS?|FILME)\b/i.test(t));
 const globalFields=lines.slice(0,firstBlock<0?lines.length:firstBlock).filter(t=>field.test(t));
 const footer=lines.filter(t=>/^.+?\s+legendado em portugu[eê]s|^legendado em|^hardsub|^softsub/i.test(t));
 const pageText=[...globalFields,...footer].join('\n').slice(0,3000);
 const declared=seasonNumbers(title);let pageSeason=declared.length===1?declared[0]:q.seriesCatalog?.requestedEpisodeKnown&&q.seriesCatalog.seasons.length===1?q.seriesCatalog.seasons[0]:undefined;
 if(declared.some(n=>n!==q.season))return[];
 let section='',sectionFields:string[]=[],started=false,stopped=false;const out:EpisodeLink[]=[];
 for(const e of content.children().toArray()){
  const text=$(e).text().trim();const seasons=seasonNumbers(text);if(seasons.length===1&&/temporada|season/i.test(text)&&!$(e).find('a[href]').length){pageSeason=seasons[0];section='';started=false;stopped=false;continue;}
  if(/^(?:EPIS[ÓO]DIOS|FILME)\s+(?:DUBLADOS?|LEGENDADOS?)\s*:/i.test(text)){section=text.slice(0,160);sectionFields=[];started=false;stopped=false;continue;}
  if(section&&!started&&field.test(text)){sectionFields.push(text.slice(0,300));continue;}
  const ep=/^EPIS[ÓO]DIO\s+(\d+)\s*:/i.exec(text);
  if(q.type!=='movie'&&!ep){if(started&&(text||/^h[1-6]$/.test(e.tagName)))stopped=true;continue;}
  if(q.type!=='movie'&&ep)started=true;
  if(stopped||ep&&Number(ep[1])!==q.episode||q.type==='movie'&&ep)continue;
  if(pageSeason!==undefined&&q.type!=='movie'&&pageSeason!==q.season)continue;
  for(const a of $(e).find('a[href]').toArray())try{
   const u=new URL($(a).attr('href')!);if(u.origin!=='https://pixeldrain.com'||u.username||u.password||u.search||u.hash||u.port)continue;
   const fileId=/^\/u\/([a-zA-Z0-9]{8})$/.exec(u.pathname)?.[1];if(fileId)out.push({fileId,page,title,section:[section,...sectionFields].join('\n'),pageText,pageSeason});
  }catch{/* Other hosts and invitations are not playable options. */}
 }
 return [...new Map(out.map(x=>[x.fileId,x])).values()].slice(0,4);
}
export class WeiClient {
 private pages=new Map<string,{until:number;raw:string}>();
 private pending=new Map<string,Promise<string>>();
 private aliases=new Map<string,{until:number;names:string[]}>();
 constructor(private readonly reader=new PublicReader(),private readonly now=Date.now){}
 private async page(url:string,signal:AbortSignal){
  const hit=this.pages.get(url);if(hit&&hit.until>this.now())return hit.raw;let work=this.pending.get(url);
  if(!work){if(this.pending.size>=32)throw new SourceFailure('BUSY');work=this.reader.read(url,AbortSignal.timeout(12000)).then(raw=>{if(this.pages.size>=200)this.pages.delete(this.pages.keys().next().value!);this.pages.set(url,{raw,until:this.now()+300000});return raw;});this.pending.set(url,work);work.finally(()=>this.pending.delete(url)).catch(()=>{});}
  return new Promise<string>((resolve,reject)=>{const abort=()=>reject(sourceFailure(signal.reason,signal));if(signal.aborted){abort();return;}signal.addEventListener('abort',abort,{once:true});work!.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort)).catch(()=>{});});
 }
 private async metadata(id:string,signal:AbortSignal):Promise<any>{
  if(!/^[a-zA-Z0-9]{8}$/.test(id))throw new SourceFailure('UNSUPPORTED_LINKS');let j:any;
  try{j=JSON.parse(await this.reader.read(`https://pixeldrain.com/api/file/${id}/info`,signal));}catch(e){if(e instanceof SyntaxError)throw new SourceFailure('PARSE_ERROR');throw e;}
  if(j?.success!==true||j.can_download!==true||j.mime_type!=='video/mp4')throw new SourceFailure('UNSUPPORTED_LINKS');return j;
 }
 private async verifiedAliases(title:string,q:StreamQuery,signal:AbortSignal):Promise<string[]>{
  const key=q.id+':'+title;const hit=this.aliases.get(key);if(hit&&hit.until>this.now())return hit.names;
  try{
   const rows=JSON.parse(await this.reader.read('https://api.tvmaze.com/search/shows?q='+encodeURIComponent(title),signal));
   if(!Array.isArray(rows))return[];
   const matching=rows.slice(0,20).map(r=>r?.show).filter(show=>{
    if(!show||!Number.isSafeInteger(show.id)||nameKey(show.name??'')!==nameKey(title)||show.externals?.imdb&&show.externals.imdb!==q.id)return false;
    if(show.externals?.imdb===q.id)return true;
    const country=show.network?.country?.code??show.webChannel?.country?.code;
    return !!q.year&&String(show.premiered??'').startsWith(String(q.year))&&q.workMedia?.countries.includes(country);
   });
   if(matching.length!==1)return[];
   const data=JSON.parse(await this.reader.read(`https://api.tvmaze.com/shows/${matching[0]!.id}/akas`,signal));
   const names=Array.isArray(data)?data.slice(0,80).flatMap(r=>typeof r?.name==='string'&&r.name.length<=240?[r.name]:[]):[];
   if(this.aliases.size>=100)this.aliases.delete(this.aliases.keys().next().value!);this.aliases.set(key,{names,until:this.now()+6*3600000});
   if(names.length)event('wei','CATALOG_ALIAS_VERIFIED','accepted');return names;
  }catch(e){event('wei',sourceFailure(e,signal).code,'unknown');return[];}
 }
 async search(q:StreamQuery,signal:AbortSignal):Promise<Stream[]>{
  if(!weiSupports(q))return[];const names=titleNames(q);const ordered=[...names.filter(x=>x.role==='localized'&&x.localeRequested?.startsWith('pt')),...names];
  const terms=[...new Set(ordered.map(x=>x.name))].slice(0,2);const out:Stream[]=[];let budget=8;
  for(const term of terms){if(budget<1)break;budget--;const u=new URL('/',ORIGIN);u.searchParams.set('s',term);
   for(const candidate of weiSearchPages(await this.page(u.href,signal),q)){
    if(budget<1)break;budget--;const raw=await this.page(candidate.page,signal);
    for(const row of weiEpisodes(raw,candidate.page,q)){
     if(budget<1)break;budget--;let meta:any;try{meta=await this.metadata(row.fileId,signal);}catch(e){event('wei',sourceFailure(e,signal).code,'unknown');continue;}
     const s:WeiSelection={source:'wei',fileId:row.fileId,filename:meta.name,size:meta.size,page:row.page,workTitle:row.title,workNames:[...new Set([row.title,...names.map(x=>x.name)])].slice(0,12),workId:q.idKind==='kitsu'?`kitsu:${q.id}`:q.id,...(q.year?{year:q.year}:{}),...(q.type!=='movie'?{season:q.season,episode:q.episode}:{}),...(typeof meta.hash_sha256==='string'&&/^[a-f\d]{64}$/.test(meta.hash_sha256)?{contentHash:meta.hash_sha256}:{})};
     const aliasHit=this.aliases.get(q.id+':'+row.title);if(aliasHit&&aliasHit.until>this.now())s.workNames=[...new Set([...s.workNames,...aliasHit.names])].slice(0,12);
     if(typeof s.filename==='string'&&!fileMatches(s.filename,s.workNames)&&budget>=2&&q.type!=='movie'){
      budget-=2;s.workNames=[...new Set([...s.workNames,...await this.verifiedAliases(row.title,q,signal)])].slice(0,12);
     }
     if(!validWeiSelection(s))continue;
     const fileSeasons=seasonNumbers(s.filename.replace(/_/g,' '));if(q.type!=='movie'&&row.pageSeason===undefined&&!fileSeasons.includes(q.season!)){event('wei','SEASON_UNVERIFIED','unknown');continue;}
     const year=/\b((?:19|20)\d{2})\b/.exec(s.filename.replace(/_/g,' '))?.[1];if(q.year&&year&&Number(year)!==q.year)continue;
     if(q.type==='movie'&&(!q.year||!year&&!new RegExp(`(?:Ano|Year|Lançamento)\\s*:\\s*${q.year}`,'i').test(row.pageText)))continue;
     const dubbed=/DUBLAD/i.test(row.section);
     out.push(classifyStream({provider:'Wei / Pixeldrain',name:s.filename,httpSource:s,sizeBytes:s.size,mediaContext:{pageText:row.pageText,sectionText:row.section,dubbedLanguage:dubbed?'Portuguese (Brazil)':undefined},display:{release:row.title,filename:s.filename,episode:q.type==='movie'?'Arquivo identificado na fonte':`T${q.season}E${q.episode} — arquivo identificado na fonte`,delivery:'http'}},q));
    }
   }if(out.length)break;
  }
  if(!budget)event('wei','BUDGET_EXHAUSTED','unknown');return [...new Map(out.map(s=>[(s.httpSource as WeiSelection).fileId,s])).values()];
 }
 async resolve(s:WeiSelection,signal:AbortSignal):Promise<string>{
  if(!validWeiSelection(s))throw new SourceFailure('UNSUPPORTED_LINKS');const j=await this.metadata(s.fileId,signal);
  if(j.name!==s.filename||j.size!==s.size||s.contentHash&&j.hash_sha256!==s.contentHash)throw new SourceFailure('PARSE_ERROR');
  return `https://pixeldrain.com/api/file/${s.fileId}`;
 }
}
export const weiClient=new WeiClient();
