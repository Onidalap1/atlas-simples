import {load} from 'cheerio';
import type {Stream, StreamQuery} from '../types.js';
import {indexedReleaseMatches} from './international.js';
import {episodeMatches, multipleEpisodes} from '../torrents.js';
import {sourceFetch} from '../source-network.js';
import {SourceFailure, SourcePolicy, retryAfter, sourceFailure} from '../source-policy.js';
import {event} from '../trace.js';

export interface HttpSelection {source:'thenkiri'; page:string; filename:string;}
const ORIGINS=['https://thenkiri.com','https://dramakey.com'];
const MAX_HTML=2*1024*1024;
const normalized=(s:string)=>s.normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim();
const pageTitle=(s:string)=>s.replace(/\s*\((?:complete|episode\s+[\d\s–—,&-]+(?:added|end)?)\)\s*/gi,' ').split('|')[0]!.trim();
function safeUrl(raw:string,base:string,origins:string[]):URL{
 let u:URL;try{u=new URL(raw,base);}catch{throw new SourceFailure('UNSUPPORTED_LINKS');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!origins.includes(u.origin))throw new SourceFailure('REDIRECT_BLOCKED');
 return u;
}
export function validHttpSelection(selection:HttpSelection):boolean{
 try{
  const u=safeUrl(selection.page,'https://downloadwella.com',['https://downloadwella.com']);
  const filename=decodeURIComponent(u.pathname.split('/').at(-1)!).replace(/\.html$/i,'');
  return selection.source==='thenkiri'&&!u.search&&/^\/[a-z\d]{8,32}\/[^/]{1,280}\.(?:mkv|mp4)\.html$/i.test(u.pathname)&&filename===selection.filename&&selection.filename.length<=260;
 }catch{return false;}
}
export function thenkiriSearchPages(raw:string,origin:string,q:StreamQuery):{url:string;title:string}[]{
 const $=load(raw);const pages=new Map<string,{url:string;title:string}>();
 if(!$('article .entry-title,article h2,article h3,.no-results,body.search-no-results').length)throw new SourceFailure('LAYOUT_UNRECOGNIZED');
 for(const e of $('article .entry-title a,article h2 a,article h3 a').slice(0,50).toArray()){
  const title=$(e).text().trim();if(!indexedReleaseMatches(pageTitle(title),q))continue;
  try{const u=safeUrl($(e).attr('href')||'',origin,[origin]);if(!u.search&&/^\/[a-z\d-]+\/$/i.test(u.pathname))pages.set(u.href,{url:u.href,title});}catch{/* Ignore ads and other origins. */}
 }
 return [...pages.values()].slice(0,2);
}
export function thenkiriEpisode(raw:string,expectedTitle:string,q:StreamQuery):HttpSelection|undefined{
 const $=load(raw);const heading=$('h1.entry-title').first().text().trim()||($('meta[property="og:title"]').attr('content')||'').replace(/^DOWNLOAD\s+/,'').trim();
 if(!heading||normalized(pageTitle(heading))!==normalized(pageTitle(expectedTitle))||!indexedReleaseMatches(pageTitle(heading),q))throw new SourceFailure('LAYOUT_UNRECOGNIZED');
 const content=$('.entry-content').first();if(!content.length)throw new SourceFailure('LAYOUT_UNRECOGNIZED');
 const ids=content.find('a[href*="imdb.com/title/"]').map((i,e)=>$(e).attr('href')?.match(/\/title\/(tt\d+)/)?.[1]).get();
 if(q.idKind==='imdb'&&ids.some(id=>id!==q.id))return;
 let episode:number|undefined;const found=new Map<string,HttpSelection>();
 content.find('h1,h2,h3,h4,h5,a').each((i,e)=>{
  if(/^h[1-5]$/.test(e.tagName)){const m=/^Episode\s+(\d+)(?:\s*\(End\))?$/i.exec($(e).text().trim());episode=m?Number(m[1]):undefined;return;}
  if(episode!==q.episode||!/^Download Episode$/i.test($(e).text().trim()))return;
  try{
   const url=safeUrl($(e).attr('href')||'','https://downloadwella.com',['https://downloadwella.com']);
   const filename=decodeURIComponent(url.pathname.split('/').at(-1)!).replace(/\.html$/i,'');
   const selection:HttpSelection={source:'thenkiri',page:url.href,filename};
   const release=filename.replace(/\.(mkv|mp4)$/i,'');
   if(validHttpSelection(selection)&&episodeMatches(release,q.season,q.episode)&&!multipleEpisodes(release)&&indexedReleaseMatches(release,q))found.set(url.href,selection);
  }catch{/* Only explicit episode download links on the supported host. */}
 });
 if(found.size>1)throw new SourceFailure('PARSE_ERROR');
 return [...found.values()][0];
}
export class ThenkiriClient{
 private readonly policy:SourcePolicy;
 private readonly searches=new Map<string,{until:number;streams:Stream[]}>();
 private readonly media=new Map<string,{until:number;url:string}>();
 private readonly pending=new Map<string,Promise<string>>();
 constructor(private readonly fetcher:typeof fetch=sourceFetch,private readonly now=Date.now){this.policy=new SourcePolicy({concurrency:1,intervalMs:fetcher===sourceFetch?1500:0,maxQueue:16,now});}
 private async html(url:string,signal:AbortSignal,body?:URLSearchParams):Promise<string>{
  return this.policy.run('thenkiri',signal,async()=>{
   const r=await this.fetcher(url,{method:body?'POST':'GET',...(body?{body}:{}),redirect:'manual',signal});
   if(r.status>=300&&r.status<400){await r.body?.cancel();throw new SourceFailure('REDIRECT_BLOCKED');}
   if(!r.ok){await r.body?.cancel();throw new SourceFailure(r.status===403?'BLOCKED':r.status===429?'RATE_LIMITED':'HTTP_ERROR',r.status,retryAfter(r.headers.get('retry-after'),this.now()));}
   const reader=r.body?.getReader();if(!reader)throw new SourceFailure('PARSE_ERROR');const parts:Uint8Array[]=[];let n=0;
   try{for(;;){const item=await reader.read();if(item.done)break;n+=item.value.length;if(n>MAX_HTML)throw new SourceFailure('RESPONSE_TOO_LARGE');parts.push(item.value);}}finally{await reader.cancel().catch(()=>{});}
   const raw=Buffer.concat(parts).toString('utf8');if(/cf-chl-|just a moment|g-recaptcha|h-captcha/i.test(raw))throw new SourceFailure('BLOCKED');return raw;
  });
 }
 private async host(selection:HttpSelection,signal:AbortSignal):Promise<string>{
  if(!validHttpSelection(selection))throw new SourceFailure('UNSUPPORTED_LINKS');
  const raw=await this.html(selection.page,signal);const $=load(raw);
  const advertised=$('textarea').first().text().trim();
  if(advertised!==selection.page)throw new SourceFailure('PARSE_ERROR');
  return raw;
 }
 async search(q:StreamQuery,signal:AbortSignal):Promise<Stream[]>{
  if(q.type!=='series'||q.season===undefined||q.episode===undefined)return[];
  const key=JSON.stringify(q);const hit=this.searches.get(key);if(hit&&hit.until>this.now())return structuredClone(hit.streams);
  const names=[...new Set([q.title,q.titleOriginal,q.titlePt].filter((x):x is string=>!!x))].slice(0,2);
  let accesses=0;
  for(const name of names)for(const origin of ORIGINS){
   if(accesses>=6)throw new SourceFailure('BUDGET_EXHAUSTED');
   const search=new URL('/',origin);search.searchParams.set('s',name);accesses++;
   const raw=await this.html(search.href,signal);
   for(const candidate of thenkiriSearchPages(raw,origin,q)){
    if(accesses+2>6)throw new SourceFailure('BUDGET_EXHAUSTED');accesses++;
    const detail=await this.html(candidate.url,signal);const selection=thenkiriEpisode(detail,candidate.title,q);if(!selection)continue;
    accesses++;const hostRaw=await this.host(selection,signal);const $=load(hostRaw);
    const label=$('body').text();const size=/\b-\s*(\d{5,12})\b/.exec(label)?.[1];
    const detailDom=load(detail);const pageText=detailDom('.entry-content p,.entry-content li').map((i,e)=>detailDom(e).text().trim()).get().filter(t=>/^(?:audio|[áa]udio|idioma|language|subtitle|legenda)\s*:/i.test(t)).join('\n').slice(0,2000);
    const streams:Stream[]=[{provider:'Thenkiri / DramaKey',name:selection.filename,httpSource:selection,sizeBytes:size?Number(size):undefined,mediaContext:{pageText},display:{release:pageTitle(candidate.title),filename:selection.filename,episode:`T${q.season}E${q.episode} — arquivo identificado na fonte`,delivery:'http'}}];
    if(this.searches.size>=100)this.searches.delete(this.searches.keys().next().value!);this.searches.set(key,{until:this.now()+5*60000,streams});return structuredClone(streams);
   }
  }
  // A complete, healthy search with no matching episode is still an observation.
  // Keep it briefly; errors, partial budgets and cancellation never reach here.
  signal.throwIfAborted();
  if(accesses){if(this.searches.size>=100)this.searches.delete(this.searches.keys().next().value!);this.searches.set(key,{until:this.now()+30000,streams:[]});}
  return[];
 }
 async resolve(selection:HttpSelection,signal:AbortSignal):Promise<string>{
  if(!validHttpSelection(selection))throw new SourceFailure('UNSUPPORTED_LINKS');
  const key=selection.page;const hit=this.media.get(key);if(hit&&hit.until>this.now())return hit.url;
  let work=this.pending.get(key);
  if(!work){
   if(this.pending.size>=16)throw new SourceFailure('BUSY');
   work=this.generate(selection,AbortSignal.timeout(18000));this.pending.set(key,work);
   work.finally(()=>{if(this.pending.get(key)===work)this.pending.delete(key);}).catch(()=>{});
  }
  // One caller cancelling must not cancel another selection sharing the form.
  return new Promise((resolve,reject)=>{const abort=()=>reject(sourceFailure(signal.reason,signal));if(signal.aborted){abort();return;}signal.addEventListener('abort',abort,{once:true});work!.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort)).catch(()=>{});});
 }
 private async generate(selection:HttpSelection,signal:AbortSignal):Promise<string>{
  const $=load(await this.host(selection,signal));const forms=$('form').filter((i,e)=>$(e).find('button,input[type=submit]').text().includes('Create download link'));
  if(forms.length!==1)throw new SourceFailure('UNSUPPORTED_LINKS');const form=forms.first();
  const action=safeUrl(form.attr('action')||selection.page,selection.page,['https://downloadwella.com']);
  const fields=new URLSearchParams();form.find('input[name]').each((i,e)=>{const n=$(e).attr('name')!;if(['op','id','rand','referer','method_free'].includes(n))fields.set(n,$(e).attr('value')||'');});
  if(fields.get('op')!=='download2'||fields.get('id')!==new URL(selection.page).pathname.split('/')[1]||!fields.has('rand'))throw new SourceFailure('PARSE_ERROR');
  const h=load(await this.html(action.href,signal,fields));const links=h('a[href]').filter((i,e)=>/^Start download$/i.test(h(e).text().trim())).map((i,e)=>h(e).attr('href')).get();
  if(links.length!==1)throw new SourceFailure('UNSUPPORTED_LINKS');
  let url:URL;try{url=new URL(links[0]!);}catch{throw new SourceFailure('PARSE_ERROR');}
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||!/^dw[a-z\d]+\.downloadwella\.com$/i.test(url.hostname)||!url.pathname.toLowerCase().endsWith('.mkv')&&!url.pathname.toLowerCase().endsWith('.mp4'))throw new SourceFailure('REDIRECT_BLOCKED');
  if(this.media.size>=100)this.media.delete(this.media.keys().next().value!);this.media.set(selection.page,{url:url.href,until:this.now()+60000});
  event('http-delivery','LINK_GENERATED','accepted');return url.href;
 }
}
export const thenkiriClient=new ThenkiriClient();
