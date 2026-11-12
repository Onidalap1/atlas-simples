import {load} from 'cheerio';
import {PUBLIC_CHANNELS,type PublicChannel} from './public-channels.js';
import {PublicReader} from './public-http.js';
import {nameKey,titleNames} from '../search-plan.js';
import type {Stream,StreamQuery} from '../types.js';
import {event,traces} from '../trace.js';
import {sourceFailure,SourceFailure} from '../source-policy.js';
import {weiClient,type WeiClient,weiSupports} from './wei.js';
import {classifyStream} from '../media-classification.js';

export interface PublicReference {channel:PublicChannel;kind:'announcement'|'external-link'|'telegram-file';dubbed:'indicated'|'denied'|'unknown';audioIndications?:string[];subtitleIndications?:string[];}
export function publicReferences(raw:string,channel:PublicChannel,q:StreamQuery):PublicReference[]{
 const $=load(raw);if(!$('form.tgme_header_search_form,.tgme_channel_history').length)throw new SourceFailure('LAYOUT_UNRECOGNIZED');
 const names=titleNames(q).map(x=>nameKey(x.name)).filter(x=>x.length>=4);const out:PublicReference[]=[];
 for(const e of $('.tgme_widget_message').slice(0,40).toArray()){
  const text=$(e).find('.tgme_widget_message_text').text();const key=` ${nameKey(text)} `;
  if(!names.some(n=>key.includes(` ${n} `)))continue;
  // This is a title mention, not evidence of identity/episode or playable media.
  const denied=/n[ãa]o.{0,30}dublad|somente\s+legendad|apenas\s+legendad/i.test(text);
  const external=$(e).find('.tgme_widget_message_text a[href]').toArray().some(a=>{try{const u=new URL($(a).attr('href')!);return u.protocol==='https:'&&u.hostname!=='t.me';}catch{return false;}});
  const classified=classifyStream({provider:channel,name:'',mediaContext:{messageText:text.slice(0,2000)}},q);
  out.push({channel,kind:$(e).find('.tgme_widget_message_document_title').length?'telegram-file':external?'external-link':'announcement',dubbed:denied?'denied':/dublad|fandublagem/i.test(text)?'indicated':'unknown',...(classified.languages?.length?{audioIndications:classified.languages}:{}),...(classified.subtitleLanguages?.length?{subtitleIndications:classified.subtitleLanguages}:{})});
 }
 return out;
}
export class TelegramPublicClient {
 private readonly pages=new Map<string,{until:number;raw:string}>();
 private readonly pending=new Map<string,Promise<string>>();
 constructor(private readonly reader=new PublicReader(),private readonly wei:Pick<WeiClient,'search'|'resolve'>=weiClient,private readonly now=Date.now){}
 private async preview(url:string,signal:AbortSignal):Promise<string>{
  const hit=this.pages.get(url);if(hit&&hit.until>this.now())return hit.raw;
  let work=this.pending.get(url);
  if(!work){
   if(this.pending.size>=32)throw new SourceFailure('BUSY');
   // Shared page requests have their own bounded lifetime; one profile cannot cancel others.
   work=this.reader.read(url,AbortSignal.timeout(12000)).then(raw=>{if(this.pages.size>=100)this.pages.delete(this.pages.keys().next().value!);this.pages.set(url,{raw,until:this.now()+300000});return raw;});
   this.pending.set(url,work);work.finally(()=>this.pending.delete(url)).catch(()=>{});
  }
  return new Promise((resolve,reject)=>{const abort=()=>reject(sourceFailure(signal.reason,signal));if(signal.aborted){abort();return;}signal.addEventListener('abort',abort,{once:true});work!.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort)).catch(()=>{});});
 }
 async search(q:StreamQuery,signal:AbortSignal,channels:readonly PublicChannel[]):Promise<Stream[]>{
  const names=titleNames(q);const ranked=[...names.filter(n=>n.role==='localized'&&n.localeRequested?.startsWith('pt')),...names];
  const terms=[...new Set(ranked.map(n=>n.name))].slice(0,2);if(!terms.length)return[];
  const selected=PUBLIC_CHANNELS.filter(c=>channels.includes(c));
  const refs:PublicReference[]=[];let failures=0,accesses=0;
  // At most24 public searches plus8 Wei search/page/host reads. No invitations followed.
  const discovery=Promise.all(selected.map(async channel=>{
   // Separate consumer signals keep bounded channel fan-out off the caller's EventTarget.
   const consumerSignal=AbortSignal.any([signal]);
   for(const term of terms){
    if(signal.aborted)break;
    const url=new URL(`/s/${channel}`,'https://t.me');url.searchParams.set('q',term);accesses++;
    try{const raw=await this.preview(url.href,consumerSignal);const found=publicReferences(raw,channel,q);refs.push(...found);if(found.length)break;}catch(e){failures++;event('telegram-public',sourceFailure(e,signal).code,'unknown',undefined,channel);break;}
   }
  }));
  // The supported route is validated independently of announcement wording and shorteners.
  const media=selected.includes('weifansub')&&weiSupports(q)?this.wei.search(q,signal).catch(e=>{failures++;event('telegram-public',sourceFailure(e,signal).code,'unknown',undefined,'Wei / Pixeldrain');return[];}):Promise.resolve([]);
  const [,streams]=await Promise.all([discovery,media]);
  const unique=[...new Map(refs.map(r=>[JSON.stringify(r),r])).values()];
  const trace=traces.getStore();if(trace&&!trace.closed){trace.counts.telegramPublicAccesses=accesses;trace.counts.telegramPublicReferences=unique.length;trace.counts.telegramPublicFailures=failures;trace.services['telegram-public']=failures?'partial':'public-preview-only';}
  event('telegram-public',failures?'PARTIAL_PREVIEW':'PREVIEW_COMPLETE','unknown');
  return [...new Map(streams.map(s=>[JSON.stringify(s.httpSource),s])).values()];
 }
}
export const telegramPublicClient=new TelegramPublicClient();
