import {createHash,randomBytes} from 'node:crypto';
import {mkdir,lstat,readFile,writeFile,rename,unlink,readdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {resolve,join,dirname,isAbsolute} from 'node:path';
import {encodePublicRecords,decodePublicRecords,publicRecordsShape,currentPublicSelection,type PublicNativeRecords} from './media-index-records.js';
import {parseMagnet} from './torrents.js';
import type {TorrentSite} from './providers/sites.js';
import type {Stream,StreamQuery} from './types.js';

const owner='atlas-public-discovery-v1';
const maximumTtlMs=30*24*60*60*1000;
type Mode='http'|'browser';
interface EntryBase {owner:typeof owner;version:string;key:string;source:string;mode:Mode;observedAt:number;until:number;}
type Entry=EntryBase&({schema:1;streams:Stream[]}|{schema:2;records:PublicNativeRecords});
export interface NativeObservation {streams:Stream[];observedAt:number;until:number;}
export interface NativeDiscoveryStore {
 get(site:TorrentSite,query:StreamQuery,mode:Mode,signal?:AbortSignal):Promise<NativeObservation|undefined>;
 put(site:TorrentSite,query:StreamQuery,mode:Mode,streams:Stream[],observedAt:number,guard?:{expectedObservedAt:number|null}):Promise<void|boolean>;
 invalidate?(site:TorrentSite,query:StreamQuery,mode:Mode,expectedObservedAt:number|undefined,observedAt:number):Promise<void|boolean>;
 flush():Promise<void>;
 stats():{available:boolean;hits:number;misses:number;writes:number;entries:number;ttlMs?:number;schema?:number;readerRevision?:string;lastError?:'read'|'write'|'prune'};
}
interface Options {now?:()=>number;version?:string;ttlMs?:number;maxEntries?:number;maxBytes?:number;maxEntryBytes?:number;}
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const text=(value:unknown,max=400):value is string=>typeof value==='string'&&value.length>0&&value.length<=max;
const list=(value:unknown,max=60):value is string[]=>Array.isArray(value)&&value.length<=max&&value.every(item=>text(item));
const finiteInteger=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const credential=/(?:\bp_[a-f\d]{32,}\b)|(?:[?&](?:api_key|apikey|token|password|auth|signature|key)=)|(?:(?:https?|udp):\/\/[^/\s"']+@)/i;
function sensitive(value:unknown,depth=0):boolean {
 if(depth>8)return true;
 if(typeof value==='string'){
  let decoded=value;for(let i=0;i<3;i++){if(credential.test(decoded))return true;try{const next=decodeURIComponent(decoded);if(next===decoded)break;decoded=next;}catch{break;}}
  return false;
 }
 if(Array.isArray(value))return value.some(item=>sensitive(item,depth+1));
 return object(value)&&Object.values(value).some(item=>sensitive(item,depth+1));
}
/** Persist only the public native torrent shape, never an HTTP/account/confirmed-playback shape. */
export function publicStream(value:unknown,site:TorrentSite):Stream|undefined {
 if(!object(value)||value.provider!==site.name||!text(value.name)||!text(value.magnet,16000)||!object(value.extra)||!object(value.display)||!text(value.display.release))return;
 if(value.url!==undefined||value.httpSource!==undefined||value.telegramSource!==undefined||value.episodeSelection!==undefined||value.display.torbox!==undefined||value.display.delivery!==undefined||value.display.audioConfirmation!==undefined)return;
 const magnet=parseMagnet(value.magnet);if(!magnet||magnet.infoHash!==value.extra.infoHash)return;
 const result:Stream={provider:site.name,name:value.name,magnet:magnet.magnet,extra:{infoHash:magnet.infoHash,sources:magnet.sources},display:{release:value.display.release},provenance:[site.name]};
 if(value.extra.sources!==undefined){
  if(!list(value.extra.sources))return;
  for(const source of value.extra.sources)if(!/^tracker:(?:udp|https?):\/\//i.test(source)&&source.toLowerCase()!=='dht:'+magnet.infoHash)return;
  result.extra!.sources=[...value.extra.sources];
 }
 for(const key of ['context','filename','episode'] as const){const entry=value.display[key];if(entry!==undefined){if(!text(entry,12000))return;result.display![key]=entry;}}
 for(const key of ['resolution','quality','codec'] as const){const entry=value[key];if(entry!==undefined){if(!text(entry,100))return;result[key]=entry;}}
 for(const key of ['languages','subtitleLanguages','visuals','audio','workNames','workCanonicalNames'] as const){const entry=value[key];if(entry!==undefined){if(!list(entry))return;result[key]=[...entry];}}
 for(const key of ['sizeBytes','seeders'] as const){const entry=value[key];if(entry!==undefined){if(!finiteInteger(entry))return;result[key]=entry;}}
 for(const key of ['seasonPack','requiresFileSelection'] as const){const entry=value[key];if(entry!==undefined){if(typeof entry!=='boolean')return;result[key]=entry;}}
 if(value.mediaHints!==undefined){
  if(!Array.isArray(value.mediaHints)||value.mediaHints.length>60)return;
  const hints:NonNullable<Stream['mediaHints']>=[];
  for(const hint of value.mediaHints){
   if(!object(hint)||!['audio','subtitle'].includes(String(hint.kind))||!text(hint.language,100)||hint.provider!==site.name||!['page-label','release-label','provider-field','filename'].includes(String(hint.source)))return;
   hints.push({kind:hint.kind as 'audio'|'subtitle',language:hint.language,provider:site.name,source:hint.source as 'page-label'|'release-label'|'provider-field'|'filename'});
  }result.mediaHints=hints;
 }
 if(value.mediaContext!==undefined){
  if(!object(value.mediaContext)||value.mediaContext.messageText!==undefined)return;
  result.mediaContext={};for(const key of ['pageText','sectionText','dubbedLanguage','subtitleLanguage']as const){const entry=value.mediaContext[key];if(entry!==undefined){if(!text(entry,12000))return;result.mediaContext[key]=entry;}}
 }
 if(value.extra.fileIdx!==undefined){if(!finiteInteger(value.extra.fileIdx))return;result.extra!.fileIdx=value.extra.fileIdx;}
 if(value.extra.behaviorHints!==undefined){
  if(!object(value.extra.behaviorHints)||value.extra.behaviorHints.proxyHeaders!==undefined)return;
  const hints:Record<string,unknown>={};
  for(const key of ['bingeGroup','filename']as const){const entry=value.extra.behaviorHints[key];if(entry!==undefined){if(!text(entry))return;hints[key]=entry;}}
  if(value.extra.behaviorHints.videoSize!==undefined){if(!finiteInteger(value.extra.behaviorHints.videoSize))return;hints.videoSize=value.extra.behaviorHints.videoSize;}
  if(value.extra.behaviorHints.notWebReady!==undefined){if(typeof value.extra.behaviorHints.notWebReady!=='boolean')return;hints.notWebReady=value.extra.behaviorHints.notWebReady;}
  result.extra!.behaviorHints=hints;
 }
 if(sensitive(result))return;
 return result;
}

export function nativeCacheDirectory():string {
 const candidate=process.platform==='win32'?process.env.LOCALAPPDATA:process.platform==='darwin'?join(homedir(),'Library','Caches'):process.env.XDG_CACHE_HOME;
 const base=candidate&&isAbsolute(candidate)?candidate:process.platform==='win32'?join(homedir(),'AppData','Local'):join(homedir(),'.cache');
 return join(base,'AtlasStream','public-discovery-v2');
}

/** A disposable, bounded observation index. I/O failure always falls back to native discovery. */
export class NativeDiscoveryCache implements NativeDiscoveryStore {
 private available=true;private hits=0;private misses=0;private writes=0;private entries=0;private lastError?:'read'|'write'|'prune';
 private activeReads=0;
 private queuedWrites=0;private queuedBytes=0;
 private queue:Promise<void>=Promise.resolve();private saved=new Map<string,number>();
 private readonly directory:string;private readonly now:()=>number;private readonly version:string;
 private readonly ttl:number;private readonly maxEntries:number;private readonly maxBytes:number;private readonly maxEntryBytes:number;
 private constructor(directory:string,options:Options){
  this.directory=resolve(directory);this.now=options.now??Date.now;this.version=options.version??'public-native-v2-r1';
  const bound=(value:number|undefined,fallback:number,min:number,max:number)=>Number.isFinite(value)?Math.min(max,Math.max(min,Math.floor(value!))):fallback;
  this.ttl=bound(options.ttlMs,maximumTtlMs,1,maximumTtlMs);this.maxEntries=bound(options.maxEntries,100,1,100);this.maxBytes=bound(options.maxBytes,16*1024*1024,1024,16*1024*1024);this.maxEntryBytes=bound(options.maxEntryBytes,2*1024*1024,512,2*1024*1024);
 }
 static async open(directory=nativeCacheDirectory(),options:Options={}):Promise<NativeDiscoveryCache>{
  const cache=new NativeDiscoveryCache(directory,options);
  try{await mkdir(cache.directory,{recursive:true,mode:0o700});await cache.prune();}catch{cache.available=false;cache.lastError='write';}
  return cache;
 }
 stats(){return{available:this.available,hits:this.hits,misses:this.misses,writes:this.writes,entries:this.entries,ttlMs:this.ttl,schema:2,readerRevision:this.version,lastError:this.lastError};}
 private file(key:string):string {
  if(!/^[a-f\d]{64}$/.test(key))throw new Error('Invalid cache key');const file=join(this.directory,'atlas-'+key+'.json');if(dirname(file)!==this.directory)throw new Error('Invalid cache path');return file;
 }
 private key(site:TorrentSite,query:StreamQuery,mode:Mode):string|undefined {
  try{
   if(!['http','browser'].includes(mode)||!['movie','series','anime'].includes(query.type)||!['imdb','kitsu'].includes(query.idKind))return;
   if(!(query.idKind==='imdb'?/^tt\d{5,12}$/.test(query.id):/^\d{1,12}$/.test(query.id))||!/^(?:tt\d{5,12}|kitsu:\d{1,12}|\d{1,12})(?::\d{1,4}){0,2}$/.test(query.rawId))return;
   const url=new URL(site.baseUrl);if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)return;
   const {type,idKind,id,rawId,season,episode,title,titlePt,titlePtPT,titleOriginal,year,aka,aliases,episodeMapping,workMedia,seriesCatalog}=query;
   const data=JSON.stringify([owner,this.version,site,mode,{type,idKind,id,rawId,season,episode,title,titlePt,titlePtPT,titleOriginal,year,aka,aliases,episodeMapping,workMedia,seriesCatalog}]);
   if(Buffer.byteLength(data)>64*1024||sensitive(data))return;
   return createHash('sha256').update(data).digest('hex');
  }catch{return;}
 }
 private envelope(value:unknown):value is Entry {
  return object(value)&&value.owner===owner&&typeof value.version==='string'&&typeof value.key==='string'&&/^[a-f\d]{64}$/.test(value.key)&&typeof value.source==='string'&&['http','browser'].includes(String(value.mode))&&finiteInteger(value.observedAt)&&finiteInteger(value.until)&&value.until>value.observedAt&&value.until-value.observedAt<=maximumTtlMs&&(value.schema===1&&Array.isArray(value.streams)&&value.streams.length<=100||value.schema===2&&publicRecordsShape(value.records));
 }
 async get(site:TorrentSite,query:StreamQuery,mode:Mode,signal?:AbortSignal):Promise<NativeObservation|undefined>{
  const miss=()=>{this.misses++;return undefined;};const key=this.key(site,query,mode);if(!this.available||!key||signal?.aborted||this.activeReads>=16)return miss();
  this.activeReads++;
  try{
   const file=this.file(key),stat=await lstat(file);if(!stat.isFile()||stat.size>this.maxEntryBytes)return miss();
   const body=await readFile(file,{signal});if(signal?.aborted||body.length>this.maxEntryBytes)return miss();const entry:unknown=JSON.parse(body.toString('utf8'));
   if(!this.envelope(entry)||entry.key!==key||entry.source!==site.id||entry.mode!==mode||entry.version!==this.version||entry.observedAt>this.now()||entry.until<=this.now()||entry.until-entry.observedAt>this.ttl)return miss();
   const streams=entry.schema===2?decodePublicRecords(entry.records,site,query,publicStream):entry.streams.map(stream=>publicStream(stream,site));
   if(!streams?.length||streams.some(stream=>!stream))return miss(); // Empty/tombstone and stale mappings are never a positive hit.
   this.hits++;this.saved.set(key,entry.observedAt);return{streams:streams as Stream[],observedAt:entry.observedAt,until:entry.until};
  }catch(error){if(!signal?.aborted&&(error as NodeJS.ErrnoException).code!=='ENOENT')this.lastError='read';return miss();}finally{this.activeReads--;}
 }
 async put(site:TorrentSite,query:StreamQuery,mode:Mode,streams:Stream[],observedAt:number,guard?:{expectedObservedAt:number|null}):Promise<void|boolean>{
  const key=this.key(site,query,mode);if(!this.available||!key||!finiteInteger(observedAt)||observedAt>this.now()||observedAt+this.ttl<=this.now()||!streams.length||streams.length>100||this.saved.get(key)===observedAt)return;
  const projected=streams.map(stream=>{
   if(!stream.episodeSelection)return publicStream(stream,site);
   const selection=currentPublicSelection(stream.episodeSelection,query);if(!selection)return;
   const core=publicStream({...stream,episodeSelection:undefined},site);if(!core)return;core.episodeSelection=selection;return core;
  });if(projected.some(stream=>!stream))return;
  const entry:Entry={owner,schema:2,version:this.version,key,source:site.id,mode,observedAt,until:observedAt+this.ttl,records:encodePublicRecords(projected as Stream[],query)};return this.persist(entry,guard?.expectedObservedAt);
 }
 async invalidate(site:TorrentSite,query:StreamQuery,mode:Mode,expectedObservedAt:number|undefined,observedAt:number):Promise<void|boolean>{
  const key=this.key(site,query,mode);if(!this.available||!key||!finiteInteger(observedAt)||observedAt>this.now()||observedAt+this.ttl<=this.now()||expectedObservedAt!==undefined&&!finiteInteger(expectedObservedAt))return;
  return this.persist({owner,schema:2,version:this.version,key,source:site.id,mode,observedAt,until:observedAt+this.ttl,records:encodePublicRecords([],query)},expectedObservedAt??null);
 }
 private async persist(entry:Entry,expectedObservedAt?:number|null):Promise<boolean>{
  const {key,observedAt}=entry,body=JSON.stringify(entry);
  const bytes=Buffer.byteLength(body);
  if(bytes>this.maxEntryBytes||bytes>this.maxBytes||this.queuedWrites>=32||this.queuedBytes+bytes>this.maxBytes)return false;
  this.queuedWrites++;this.queuedBytes+=bytes;
  const operation=this.queue.then(async()=>{
   const target=this.file(key),temp=join(this.directory,`.atlas-${key}-${randomBytes(8).toString('hex')}.tmp`);
   try{
    let previous:Entry|undefined;
    try{const stat=await lstat(target);if(stat.isFile()&&stat.size<=this.maxEntryBytes){const value:unknown=JSON.parse(await readFile(target,'utf8'));if(this.envelope(value)&&value.key===key&&value.version===this.version)previous=value;}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
    if(previous&&previous.observedAt>=observedAt||expectedObservedAt===null&&previous!==undefined||expectedObservedAt!==null&&expectedObservedAt!==undefined&&previous?.observedAt!==expectedObservedAt)return false;
    if(dirname(temp)!==this.directory)throw new Error('Invalid cache path');await writeFile(temp,body,{flag:'wx',mode:0o600});await rename(temp,target);this.saved.set(key,observedAt);if(this.saved.size>200)this.saved.delete(this.saved.keys().next().value!);this.writes++;await this.prune();return true;
   }
   finally{await unlink(temp).catch(()=>{});this.queuedWrites--;this.queuedBytes-=bytes;}
  });
  this.queue=operation.then(()=>{},()=>{this.lastError='write';});return operation.catch(()=>false);
 }
 async flush(){await this.queue;}
 private async prune():Promise<void>{
  const owned:{key:string;size:number;observedAt:number}[]=[];
  for(const item of await readdir(this.directory,{withFileTypes:true})){
   if(!item.isFile())continue;
   if(/^\.atlas-[a-f\d]{64}-[a-f\d]{16}\.tmp$/.test(item.name)){
    const temp=join(this.directory,item.name);if(dirname(temp)!==this.directory)continue;const stat=await lstat(temp);if(stat.isFile()&&stat.mtimeMs<this.now()-3600000)await unlink(temp);continue;
   }
   if(!item.name.match(/^atlas-[a-f\d]{64}\.json$/))continue;
   const key=item.name.slice(6,-5),file=this.file(key);
   try{
    const stat=await lstat(file);if(!stat.isFile())continue;if(stat.size>this.maxEntryBytes){await unlink(file);continue;}
    const entry:unknown=JSON.parse(await readFile(file,'utf8'));if(!this.envelope(entry)||entry.key!==key){await unlink(file);continue;}
    if(entry.until<=this.now()||entry.observedAt>this.now()){await unlink(file);this.saved.delete(key);continue;}
    owned.push({key,size:stat.size,observedAt:entry.observedAt});
   }catch{this.lastError='prune';await unlink(file).catch(()=>{});}
  }
  owned.sort((a,b)=>a.observedAt-b.observedAt||a.key.localeCompare(b.key));let total=owned.reduce((sum,item)=>sum+item.size,0);
  while(owned.length>this.maxEntries||total>this.maxBytes){const old=owned.shift()!;await unlink(this.file(old.key));this.saved.delete(old.key);total-=old.size;}
  this.entries=owned.length;
 }
}
