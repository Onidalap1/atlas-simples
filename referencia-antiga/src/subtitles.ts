import {identity} from './identity.js';
import type {StreamQuery} from './types.js';

export interface SubtitleRequest {query:StreamQuery;videoHash:string;videoSize:number;filename?:string;}
export interface SubtitleMatch {fileId:number;lang:'pob'|'por';label:'PT-BR'|'PT-PT'|'Português';match:'provider-hash';}
export interface SubtitleClient {
 search(request:SubtitleRequest,signal:AbortSignal):Promise<SubtitleMatch[]>;
 download(fileId:number,signal:AbortSignal):Promise<string>;
}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
const numeric=(v:unknown)=>typeof v==='number'?v:typeof v==='string'&&/^\d{1,12}$/.test(v)?Number(v):undefined;
export function subtitleRequest(query:StreamQuery,extras:string):SubtitleRequest|undefined{
 if(query.idKind!=='imdb'||!/^tt\d{5,12}$/.test(query.id)||extras.length>2400)return;
 if(query.type!=='movie'&&(!positive(query.season)||!positive(query.episode)))return;
 const params=new URLSearchParams(extras);if([...params.keys()].some(k=>!['videoHash','videoSize','filename'].includes(k)||params.getAll(k).length!==1))return;
 const videoHash=params.get('videoHash')??'',size=params.get('videoSize')??'',filename=params.get('filename')??undefined;
 if(!/^[a-f\d]{16}$/i.test(videoHash)||!/^\d{1,16}$/.test(size)||!positive(Number(size))||Number(size)<131072)return;
 if(filename!==undefined&&(!filename||filename.length>600||/[\\/:\x00-\x1f\x7f]/.test(filename)))return;
 return{query,videoHash:videoHash.toLowerCase(),videoSize:Number(size),...(filename?{filename}:{})};
}
/** Hash + exact work/episode metadata are both required; title-only matches stay hidden. */
export function matchedSubtitles(raw:unknown,request:SubtitleRequest):SubtitleMatch[]{
 if(!object(raw)||!Array.isArray(raw.data)||raw.data.length>100)return[];
 const out:SubtitleMatch[]=[];const q=request.query;const imdb=Number(q.id.slice(2));
 for(const item of raw.data){
  if(!object(item)||!object(item.attributes))continue;const a=item.attributes;
  const language=String(a.language).toLowerCase();
  if(a.moviehash_match!==true||!['pt-br','pt-pt','pt'].includes(language)||a.machine_translated!==false||a.ai_translated!==false||a.foreign_parts_only!==false||a.nb_cd!==1||!object(a.feature_details))continue;
  const f=a.feature_details;
  if(q.type==='movie'?(f.feature_type!=='Movie'||numeric(f.imdb_id)!==imdb):(f.feature_type!=='Episode'||numeric(f.parent_imdb_id)!==imdb||numeric(f.season_number)!==q.season||numeric(f.episode_number)!==q.episode))continue;
  // Multipart subtitles cannot be associated with one complete video safely.
  if(!Array.isArray(a.files)||a.files.length!==1||!object(a.files[0]))continue;
  const file=a.files[0];if(!positive(file.file_id)||file.cd_number!==1)continue;
  if(!out.some(s=>s.fileId===file.file_id))out.push({fileId:file.file_id,lang:language==='pt-br'?'pob':'por',label:language==='pt-br'?'PT-BR':language==='pt-pt'?'PT-PT':'Português',match:'provider-hash'});
  if(out.length===10)break;
 }
 return out;
}
/** No credentials or temporary download address are stored in the public index. */
export class OpenSubtitles implements SubtitleClient {
 private active=0;private retryAt=0;private calls:number[]=[];
 constructor(private readonly key:string,private readonly f:typeof fetch=fetch,private readonly now:()=>number=Date.now){}
 private async request(path:string,signal:AbortSignal,body?:unknown):Promise<unknown>{
  if(!this.key.trim()||this.active>=2||this.retryAt>this.now())throw Error('Subtitle service unavailable');
  this.calls=this.calls.filter(at=>at>this.now()-60000);if(this.calls.length>=20)throw Error('Subtitle request budget exhausted');this.calls.push(this.now());
  this.active++;
  const bounded=AbortSignal.any([signal,AbortSignal.timeout(8000)]);
  try{
   const response=await this.f('https://api.opensubtitles.com/api/v1/'+path,{method:body?'POST':'GET',signal:bounded,redirect:'error',headers:{'Api-Key':this.key,'User-Agent':`AtlasStream v${identity.version}`,'Accept':'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   if(response.status===429){const delay=Number(response.headers.get('retry-after'));this.retryAt=this.now()+(Number.isFinite(delay)&&delay>0?Math.min(delay,86400):60)*1000;}
   if(!response.ok||!response.body){await response.body?.cancel();throw Error('Subtitle API request failed');}
   const reader=response.body.getReader();let bytes=0;const chunks:Uint8Array[]=[];
   try{while(true){bounded.throwIfAborted();const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>512*1024)throw Error('Subtitle response too large');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
   bounded.throwIfAborted();return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{this.active--;}
 }
 async search(request:SubtitleRequest,signal:AbortSignal):Promise<SubtitleMatch[]>{
  // Revalidate callers too; a torrent BTIH is not an OpenSubtitles file hash.
  const validated=subtitleRequest(request.query,new URLSearchParams({videoHash:request.videoHash,videoSize:String(request.videoSize),...(request.filename?{filename:request.filename}:{})}).toString());if(!validated)return[];
  const q=request.query;const params=new URLSearchParams({ai_translated:'exclude',languages:'pt-br,pt-pt',machine_translated:'exclude',moviehash:request.videoHash,moviehash_match:'only',type:q.type==='movie'?'movie':'episode'});
  if(q.type==='movie')params.set('imdb_id',String(Number(q.id.slice(2))));else{params.set('parent_imdb_id',String(Number(q.id.slice(2))));params.set('season_number',String(q.season));params.set('episode_number',String(q.episode));}
  // Filename is intentionally kept local; hash + identity suffice for this strict mode.
  params.sort();return matchedSubtitles(await this.request('subtitles?'+params,signal),request);
 }
 async download(fileId:number,signal:AbortSignal):Promise<string>{
  if(!positive(fileId))throw Error('Invalid subtitle file');
  const raw=await this.request('download',signal,{file_id:fileId});if(!object(raw)||typeof raw.link!=='string'||raw.link.length>8000)throw Error('Invalid subtitle address');
  const url=new URL(raw.link);if(url.protocol!=='https:'||url.hostname!=='www.opensubtitles.com'||url.port||url.username||url.password||!url.pathname.startsWith('/download/')||url.hash)throw Error('Untrusted subtitle address');
  return url.href;
 }
}
