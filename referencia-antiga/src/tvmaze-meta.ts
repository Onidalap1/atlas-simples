import {workMedia} from './media-classification.js';
import {retryAfter} from './source-policy.js';
import type {StreamQuery,TitleAlias} from './types.js';

const origin='https://api.tvmaze.com';
type PublicMeta=Partial<Pick<StreamQuery,'title'|'year'|'aka'|'aliases'|'workMedia'>>;
export interface TvmazeObservation {state:string;meta?:PublicMeta;}
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const countryOf=(value:unknown):string|undefined=>object(value)&&object(value.country)&&typeof value.country.code==='string'&&/^[A-Z]{2}$/.test(value.country.code)?value.country.code:undefined;
const name=(value:unknown):string|undefined=>typeof value==='string'&&value.trim().length>0&&value.length<=240&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():undefined;
class CatalogFailure extends Error {constructor(readonly state:string){super(state);}}

/** Exact IMDb fallback only. Never provides file audio, season order or episode coordinates. */
export class TvmazeMetadata {
 private pending=new Map<string,Promise<TvmazeObservation>>();private cooldown=0;private starts:number[]=[];
 constructor(private readonly fetcher:typeof fetch=fetch,private readonly now=Date.now,private readonly deadlineMs=8000){}
 async resolve(query:StreamQuery):Promise<TvmazeObservation>{
  if(query.type==='movie'||query.idKind!=='imdb'||!/^tt\d{5,12}$/.test(query.id))return{state:'unsupported'};
  const key=query.id+':'+(query.year??'');const running=this.pending.get(key);if(running)return structuredClone(await running);
  if(this.cooldown>this.now())return{state:'rate-limited'};
  if(this.pending.size>=4)return{state:'busy'};
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(new DOMException('Catalog deadline','TimeoutError')),Math.max(1,Math.min(8000,this.deadlineMs)));timer.unref();
  let stop=()=>{};
  const expired=new Promise<never>((_,reject)=>{stop=()=>reject(new CatalogFailure('timeout'));controller.signal.addEventListener('abort',stop,{once:true});});
  const job=Promise.race([this.read(query,controller.signal),expired]).catch(error=>({state:error instanceof CatalogFailure?error.state:controller.signal.aborted?'timeout':'unavailable'})).finally(()=>{clearTimeout(timer);controller.signal.removeEventListener('abort',stop);if(this.pending.get(key)===job)this.pending.delete(key);});
  this.pending.set(key,job);return structuredClone(await job);
 }
 private async json(url:string,signal:AbortSignal,redirect=false):Promise<unknown>{
  signal.throwIfAborted();const target=new URL(url);
  if(target.origin!==origin||target.username||target.password||target.hash)throw new CatalogFailure('redirect-blocked');
  this.starts=this.starts.filter(at=>at>this.now()-10000);if(this.starts.length>=18)throw new CatalogFailure('busy');this.starts.push(this.now());
  const response=await this.fetcher(target.href,{signal,redirect:'manual',headers:{Accept:'application/json'}});
  if(signal.aborted){void response.body?.cancel().catch(()=>{});signal.throwIfAborted();}
  if(redirect&&response.status===301){
   const location=response.headers.get('location');void response.body?.cancel().catch(()=>{});
   if(!location)throw new CatalogFailure('redirect-blocked');const next=new URL(location,target);
   if(next.origin!==origin||next.username||next.password||next.search||next.hash||!/^\/shows\/[1-9]\d{0,8}$/.test(next.pathname))throw new CatalogFailure('redirect-blocked');
   return this.json(next.href,signal);
  }
  if(!response.ok){
   void response.body?.cancel().catch(()=>{});
   if(response.status===429)this.cooldown=Math.min(this.now()+86400000,retryAfter(response.headers.get('retry-after'),this.now())??this.now()+30000);
   throw new CatalogFailure(response.status===429?'rate-limited':`http_${response.status}`);
  }
  const reader=response.body?.getReader();if(!reader)throw new CatalogFailure('parse-error');
  const chunks:Uint8Array[]=[];let bytes=0;const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
  try{
   for(;;){const part=await reader.read();signal.throwIfAborted();if(part.done)break;bytes+=part.value.byteLength;if(bytes>512*1024)throw new CatalogFailure('too-large');chunks.push(part.value);}
   try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new CatalogFailure('parse-error');}
  }finally{signal.removeEventListener('abort',abort);void reader.cancel().catch(()=>{});}
 }
 private async read(query:StreamQuery,signal:AbortSignal):Promise<TvmazeObservation>{
  const show=await this.json(`${origin}/lookup/shows?imdb=${query.id}`,signal,true);signal.throwIfAborted();
  if(!object(show)||typeof show.id!=='number'||!Number.isSafeInteger(show.id)||show.id<1||show.id>999999999||!object(show.externals)||show.externals.imdb!==query.id||!name(show.name))throw new CatalogFailure('identity-mismatch');
  const year=typeof show.premiered==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(show.premiered)?Number(show.premiered.slice(0,4)):undefined;
  if(query.year&&year&&query.year!==year)throw new CatalogFailure('identity-mismatch');
  const aliases:TitleAlias[]=[{name:name(show.name)!,role:'base',source:'tvmaze'}];
  let state='ok';
  try{
   const rows=await this.json(`${origin}/shows/${show.id}/akas`,AbortSignal.any([signal,AbortSignal.timeout(1000)]));signal.throwIfAborted();
   if(!Array.isArray(rows)||rows.length>200)throw new CatalogFailure('parse-error');
   for(const row of rows.slice(0,80))if(object(row)&&name(row.name)&&!aliases.some(alias=>alias.name===name(row.name))){
    const country=countryOf(row);
    aliases.push({name:name(row.name)!,role:'alternative',source:'tvmaze',...(country?{country}:{})});
   }
  }catch{signal.throwIfAborted();state='partial';}
  const country=countryOf(show.network)??countryOf(show.webChannel);
  const meta:PublicMeta={title:name(show.name),...(year?{year}:{}),aka:aliases.map(alias=>alias.name),aliases,workMedia:workMedia({source:'tvmaze',type:'series',countries:typeof country==='string'&&/^[A-Z]{2}$/.test(country)?[country]:[],genres:Array.isArray(show.genres)?show.genres.slice(0,30).filter((g:unknown)=>typeof g==='string'):[],originalLanguages:typeof show.language==='string'&&show.language.length<60?[show.language]:[]})};
  return{state,meta};
 }
}
let clients=new WeakMap<typeof fetch,TvmazeMetadata>();
export function tvmazeMetadata(fetcher:typeof fetch){let client=clients.get(fetcher);if(!client){client=new TvmazeMetadata(fetcher);clients.set(fetcher,client);}return client;}
export function clearTvmazeMetadata(){clients=new WeakMap();}
