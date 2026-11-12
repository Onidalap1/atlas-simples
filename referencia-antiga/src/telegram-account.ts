import {randomBytes} from 'node:crypto';
import {classifyStream} from './media-classification.js';
import {applyFilters} from './filter.js';
import {nameKey,titleNames} from './search-plan.js';
import type {Config} from './config.js';
import type {Stream,StreamQuery} from './types.js';
import type {SecretStore} from './telegram-vault.js';
import {TelegramNetworkAdapter,type TelegramAdapter,type TelegramChannel,type TelegramCredentials,type TelegramFile,type TelegramPost} from './telegram-adapter.js';
import {loginFailure} from './telegram-login-error.js';
import {telegramLinks,targetKey,type TelegramTarget} from './telegram-links.js';
import {TelegramMediaError,type TelegramSelection,type TelegramMediaFile} from './telegram-media.js';
import {continuationConflict,partOrCourConflict} from './work-match.js';

type Saved={credentials:TelegramCredentials;channels:(TelegramChannel&{token:string})[];selected:string[]};
type MediaReference={profileId:string;version:number;channelToken:string;file:TelegramFile;query:StreamQuery;config:Config;viaIndex:boolean;until:number};
type MediaOpening={profileId:string;controller:AbortController;promise:Promise<TelegramMediaFile>;consumers:number;done:boolean};
type PendingDestination={target:TelegramTarget;source:string;until:number;reason?:'unavailable'};
type Login={adapter:TelegramAdapter;controller:AbortController;step:'connecting'|'code'|'password'|'saving'|'failed';answer?:(v:string)=>void;reject?:(e:Error)=>void;timer:ReturnType<typeof setTimeout>;error?:string;errorCode?:string;done?:Promise<void>};
export interface TelegramResult {channel:string;filename:string;size:number;audio:string[];subtitles:string[];resolution?:string;edition:string;subtitleMode:string;matchesEpisode:boolean;visibleByPolicy:boolean;evidence:unknown;viaIndex?:boolean;}
const display=(v:string,max=200)=>v.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max);
export function telegramClassification(file:TelegramFile,q:StreamQuery,config:Config,channel:string,indexTitleMatched=false):TelegramResult|undefined{
 const text=(file.filename+' '+file.text.slice(0,4000));const key=` ${nameKey(text)} `;
 const canonical=[q.titlePt,q.titlePtPT,q.titleOriginal,q.title].filter((v):v is string=>!!v);
 if(continuationConflict(file.filename,canonical)||partOrCourConflict(file.filename,canonical))return;
 if(!indexTitleMatched&&!titleNames(q).some(n=>nameKey(n.name).length>=4&&key.includes(` ${nameKey(n.name)} `)))return;
 let matchesEpisode=q.type==='movie';
 if(q.type!=='movie'){
  const coords=[...text.matchAll(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b|\b(\d{1,2})x(\d{1,3})\b/gi)];
  const range=/\b(?:S\d{1,2}[ ._-]*E\d{1,3}|\d{1,2}x\d{1,3})\s*[-–—/+&]\s*(?:E?\d|S\d)/i.test(text);
  matchesEpisode=!range&&coords.length>0&&coords.every(m=>Number(m[1]??m[3])===q.season&&Number(m[2]??m[4])===q.episode);
 }
 const stream:Stream=classifyStream({provider:'Telegram conectado',name:file.filename,sizeBytes:file.size,display:{release:file.filename,filename:file.filename,delivery:'http'},mediaContext:{messageText:file.text.slice(0,4000)},...(file.height?{resolution:file.height>=2160?'4k':file.height>=1080?'1080p':file.height>=720?'720p':file.height>=480?'480p':undefined}:{})},q);
 return{channel:display(channel,100),filename:display(file.filename),size:file.size,audio:stream.languages??[],subtitles:stream.subtitleLanguages??[],resolution:stream.resolution,edition:stream.classification?.edition??'unknown',subtitleMode:stream.classification?.subtitleMode??'unknown',evidence:stream.classification?.evidence??[],matchesEpisode,...(indexTitleMatched?{viaIndex:true}:{}),visibleByPolicy:matchesEpisode&&config.streamType!=='p2p'&&applyFilters([stream],{...config,streamType:'all'},undefined,q).length>0};
}
/** Sessions/peers stay in the local vault; channel tokens never enter addon configuration. */
export class TelegramAccount {
 private openingMedia=new Map<string,MediaOpening>();
 private logins=new Map<string,Login>();private clients=new Map<string,TelegramAdapter>();private busy=new Set<string>();private versions=new Map<string,number>();
 private results=new Map<string,{at:string;items:TelegramResult[];partial:boolean;requests:number;state:string;followed?:number;depthLimited?:number}>();private cooldown=new Map<string,number>();
 private pendingDestinations=new Map<string,Map<string,PendingDestination>>();
 private media=new Map<string,MediaReference>();private mediaResults=new Map<string,{key:string;streams:Stream[]}>();private activeMedia=new Map<string,Set<AbortController>>();
 private dialogTruncated=new Map<string,boolean>();private cache=new Map<string,{until:number;result:ReturnType<TelegramAccount['latest']>;destinations:Map<string,PendingDestination>;streams:Stream[]}>();
 constructor(private store:SecretStore,private factory:(c:TelegramCredentials)=>TelegramAdapter=c=>new TelegramNetworkAdapter(c),private now=Date.now){}
 status(id:string){const saved=this.store.get<Saved>(id);const login=this.logins.get(id);const available=this.store.available!==false;return{available,unavailableReason:this.store.unavailableReason,connected:available&&!!saved,step:!available?'unavailable':login?.step??(saved?'connected':'disconnected'),error:!available?(this.store.unavailableReason==='platform'?'A conexão Telegram requer o cofre deste usuário do Windows. As outras fontes continuam disponíveis.':'Não foi possível abrir o cofre Telegram. O arquivo foi preservado; confira o armazenamento local. As outras fontes continuam disponíveis.'):login?.error,errorCode:!available?'vault-unavailable':login?.errorCode,selected:available?(saved?.selected.length??0):0,channelsTruncated:this.dialogTruncated.get(id)??false,cooldownSeconds:Math.max(0,Math.ceil(((this.cooldown.get(id)??0)-this.now())/1000))};}
 latest(id:string){return this.results.get(id)??{at:'',items:[],partial:false,requests:0,state:'not-searched'};}
 private async exclusive<T>(id:string,work:()=>Promise<T>){if(this.busy.has(id))throw new Error('Telegram ocupado. Aguarde a operação atual.');this.busy.add(id);try{return await work();}finally{this.busy.delete(id);}}
 private async client(id:string){const saved=this.store.get<Saved>(id);if(!saved)throw new Error('Conecte o Telegram primeiro.');let client=this.clients.get(id);if(!client){client=this.factory(saved.credentials);this.clients.set(id,client);}return client;}
 async begin(id:string,input:{apiId:unknown;apiHash:unknown;phone:unknown}){
  this.allowed(id);
  if(this.store.get(id))throw new Error('Desconecte a conta atual antes de conectar outra.');
  const apiId=Number(input.apiId);const apiHash=typeof input.apiHash==='string'?input.apiHash.trim():'';const phone=typeof input.phone==='string'?input.phone.trim():'';
  if(!Number.isSafeInteger(apiId)||apiId<=0||apiId>2147483647||!/^[a-f\d]{32}$/i.test(apiHash)||!/^\+\d{8,15}$/.test(phone))throw new Error('Confira API ID, API hash e telefone com código do país.');
  if(this.logins.has(id)||this.busy.has(id))throw new Error('Já existe uma conexão em andamento. Cancele antes de tentar novamente.');
  const adapter=this.factory({apiId,apiHash});const controller=new AbortController();
  const login:Login={adapter,controller,step:'connecting',timer:setTimeout(()=>{void this.cancel(id).catch(()=>{});},5*60000)};login.timer.unref();this.logins.set(id,login);
  login.done=(async()=>{
   try{const session=await adapter.login(phone,step=>new Promise<string>((resolve,reject)=>{controller.signal.throwIfAborted();login.step=step;login.answer=resolve;login.reject=reject;}),controller.signal);controller.signal.throwIfAborted();login.step='saving';
    await this.store.set(id,{credentials:{apiId,apiHash,session},channels:[],selected:[]} satisfies Saved);this.clients.set(id,adapter);this.logins.delete(id);
   }catch(error){if(!controller.signal.aborted){const saving=login.step==='saving';const failure=loginFailure(error);login.step='failed';login.errorCode=saving?'vault':failure.code;login.error=saving?'O login foi aceito, mas não foi possível salvar a sessão no cofre do Windows. Confira o armazenamento local.':failure.message;if(failure.retryAfterSeconds)this.cooldown.set(id,this.now()+failure.retryAfterSeconds*1000);}await adapter.close();}
   finally{clearTimeout(login.timer);login.answer=undefined;login.reject=undefined;}
  })();return this.status(id);
 }
 answer(id:string,step:unknown,value:unknown){const login=this.logins.get(id);if(!login||login.step!==step||!login.answer)throw new Error('Esta etapa de login não está aguardando resposta.');if(typeof value!=='string'||!value.length||value.length>256||step==='code'&&!/^\d{3,10}$/.test(value))throw new Error('Confira o código ou a senha.');const answer=login.answer;login.answer=undefined;login.step='connecting';answer(value);return this.status(id);}
 async cancel(id:string){const login=this.logins.get(id);if(!login)return;if(login.step==='saving')throw new Error('Aguarde a gravação da sessão.');login.controller.abort();login.reject?.(new Error('AUTH_USER_CANCEL'));clearTimeout(login.timer);this.logins.delete(id);await login.adapter.close();}
 channels(id:string){const saved=this.store.get<Saved>(id);return(saved?.channels??[]).map(c=>({token:c.token,name:display(c.name,100),selected:saved!.selected.includes(c.token)}));}
 destinations(id:string){const pending=this.pendingDestinations.get(id);if(!pending)return[];const saved=this.store.get<Saved>(id);const out=[];
  for(const[token,item]of pending){if(item.until<this.now()){pending.delete(token);continue;}const known=saved?.channels.find(c=>item.target.kind==='private'?c.key===item.target.channelId:item.target.kind==='public'&&c.username===item.target.username);
   out.push({token,source:display(item.source,100),name:known?display(known.name,100):item.target.kind==='public'?'@'+item.target.username:item.target.kind==='invite'?'Convite privado':'Canal privado fora da seleção',canAuthorize:item.target.kind==='public'||!!known,reason:item.reason??(item.target.kind==='invite'?'invite':item.target.kind==='private'&&!known?'needs-access':'authorization-required')});
  }return out;
 }
 async authorizeDestination(id:string,token:unknown){return this.exclusive(id,async()=>{
  const saved=this.store.get<Saved>(id);const item=typeof token==='string'?this.pendingDestinations.get(id)?.get(token):undefined;
  if(!saved||!item||item.until<this.now())throw new Error('Destino expirado. Refaça a busca.');
  const epoch=this.versions.get(id)??0;const current=()=>epoch===(this.versions.get(id)??0)&&this.pendingDestinations.get(id)?.get(token as string)===item&&item.until>=this.now()&&!!this.store.get(id);
  if(saved.selected.length>=12)throw new Error('Limite de 12 canais. Retire um canal antes de autorizar outro.');
  if(item.target.kind==='invite')return{state:'needs-access',channels:this.channels(id)};
  const target=item.target;let channel=saved.channels.find(c=>target.kind==='private'?c.key===target.channelId:c.username===target.username);
  if(!channel){if(target.kind!=='public')return{state:'needs-access',channels:this.channels(id)};this.allowed(id);
   try{const resolved=await this.deadline(id,async()=>{const client=await this.client(id);if(!client.resolvePublic)throw new Error('Not supported');return client.resolvePublic(target.username);},12000);const existing=saved.channels.find(c=>c.key===resolved.key);channel={...resolved,token:existing?.token??randomBytes(16).toString('hex')};}
   catch{item.reason='unavailable';return{state:'unavailable',channels:this.channels(id)};}
  }
  if(!current())throw new Error('Perfil ou destino alterado. Refaça a busca.');
  await this.store.set(id,{...saved,channels:saved.channels.some(c=>c.token===channel!.token)?saved.channels.map(c=>c.token===channel!.token?channel!:c):[...saved.channels,channel],selected:[...new Set([...saved.selected,channel.token])]});
  if(!current()){await this.store.set(id,saved);throw new Error('Perfil ou destino alterado. Refaça a busca.');}
  this.pendingDestinations.get(id)?.delete(token as string);this.invalidate(id,false);return{state:'authorized',channels:this.channels(id)};
 });}
 async refreshChannels(id:string){return this.exclusive(id,async()=>{const saved=this.store.get<Saved>(id);if(!saved)throw new Error('Conecte o Telegram primeiro.');this.allowed(id);const result=await this.deadline(id,()=>this.client(id).then(c=>c.channels()),30000);const old=new Map(saved.channels.map(c=>[c.key,c]));
   // Preserve selected peers beyond this bounded page; never add unselected peers to searches.
   const channels=result.items.slice(0,200).map(c=>({...c,token:old.get(c.key)?.token??randomBytes(16).toString('hex')}));
   for(const c of saved.channels)if(saved.selected.includes(c.token)&&!channels.some(x=>x.key===c.key))channels.push(c);
   await this.store.set(id,{...saved,channels});this.dialogTruncated.set(id,result.truncated);return this.channels(id);
  });}
 async select(id:string,tokens:unknown){return this.exclusive(id,async()=>{const saved=this.store.get<Saved>(id);if(!saved)throw new Error('Conecte o Telegram primeiro.');if(!Array.isArray(tokens)||tokens.length>12||tokens.some(t=>typeof t!=='string'||!saved.channels.some(c=>c.token===t)))throw new Error('Selecione até 12 canais da lista.');await this.store.set(id,{...saved,selected:[...new Set(tokens)]});this.invalidate(id);return this.channels(id);});}
 private invalidate(id:string,clearDestinations=true){this.versions.set(id,(this.versions.get(id)??0)+1);this.results.delete(id);this.mediaResults.delete(id);for(const job of this.openingMedia.values())if(job.profileId===id)job.controller.abort();for(const controller of this.activeMedia.get(id)??[])controller.abort();for(const[token,ref]of this.media)if(ref.profileId===id)this.media.delete(token);if(clearDestinations)this.pendingDestinations.delete(id);for(const k of this.cache.keys())if(k.startsWith(id+':'))this.cache.delete(k);}
 profileUpdated(id:string){this.invalidate(id);}
 private allowed(id:string){if(this.store.available===false)throw new Error('A conexão Telegram não está disponível neste serviço. O cofre existente foi preservado.');if((this.cooldown.get(id)??0)>this.now())throw new Error('Telegram solicitou uma pausa. Aguarde antes de pesquisar novamente.');}
 private async deadline<T>(id:string,work:(bounded:AbortSignal)=>Promise<T>,ms:number,signal?:AbortSignal,closeOnAbort=true):Promise<T>{
  const controller=AbortSignal.any([AbortSignal.timeout(ms),...(signal?[signal]:[])]);controller.throwIfAborted();let stop:()=>void=()=>{};
  const failure=new Promise<never>((_,reject)=>{stop=()=>{if(closeOnAbort){void this.clients.get(id)?.close();this.clients.delete(id);}reject(new Error('Prazo do Telegram encerrado.'));};controller.addEventListener('abort',stop,{once:true});});
  try{return await Promise.race([work(controller),failure]);}catch(e){const seconds=(e as {seconds?:number}).seconds;if(typeof seconds==='number'&&seconds>0)this.cooldown.set(id,this.now()+Math.min(seconds,86400)*1000);throw new Error('Não foi possível consultar o Telegram. Confira a conexão e tente mais tarde.');}finally{controller.removeEventListener('abort',stop);}
 }
 private reference(id:string,token:string):{reference:MediaReference;channel:TelegramChannel} {
  const reference=this.media.get(token),saved=this.store.get<Saved>(id);
  if(!reference||reference.profileId!==id||reference.until<=this.now()||reference.version!==(this.versions.get(id)??0)||!saved||!saved.selected.includes(reference.channelToken))throw new TelegramMediaError('expired');
  const channel=saved.channels.find(c=>c.token===reference.channelToken);if(!channel)throw new TelegramMediaError('expired');return{reference,channel};
 }
 async streams(id:string,q:StreamQuery,config:Config,signal:AbortSignal):Promise<Stream[]>{
  if(this.store.available===false)throw new TelegramMediaError('unavailable');
  await this.search(id,q,config,signal);signal.throwIfAborted();
  const result=this.mediaResults.get(id);if(result?.key!==id+':'+JSON.stringify([q,config]))return[];
  return structuredClone(result.streams.filter(stream=>{try{if(!stream.telegramSource)return false;this.reference(id,stream.telegramSource.token);return true;}catch{return false;}}));
 }
 async open(id:string,selection:TelegramSelection,signal:AbortSignal):Promise<TelegramMediaFile>{
  signal.throwIfAborted();this.reference(id,selection.token);
  const key=id+':'+selection.token;let job=this.openingMedia.get(key);
  if(job?.controller.signal.aborted){await job.promise.catch(()=>{});signal.throwIfAborted();return this.open(id,selection,signal);}
  if(!job){
   if(this.openingMedia.size>=100)throw new TelegramMediaError('busy');
   const controller=new AbortController();
   const created:MediaOpening={profileId:id,controller,promise:undefined!,consumers:0,done:false};
   created.promise=this.openOnce(id,selection,controller.signal).finally(()=>{created.done=true;if(this.openingMedia.get(key)===created)this.openingMedia.delete(key);});
   this.openingMedia.set(key,created);job=created;
  }
  const current=job;current.consumers++;let abort=()=>{};
  const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});
  try{const file=await Promise.race([current.promise,cancelled]);signal.throwIfAborted();this.reference(id,selection.token);return file;}
  finally{signal.removeEventListener('abort',abort);if(--current.consumers===0&&!current.done)current.controller.abort();}
 }
 private async openOnce(id:string,selection:TelegramSelection,signal:AbortSignal):Promise<TelegramMediaFile>{
  if(this.busy.has(id))throw new TelegramMediaError('busy');
  return this.exclusive(id,async()=>{
   const {reference,channel}=this.reference(id,selection.token);this.allowed(id);
   const client=await this.client(id);if(!client.message||!client.download)throw new TelegramMediaError('unavailable');
   let post:TelegramPost|undefined;
   try{post=await this.deadline(id,bounded=>client.message!(channel,reference.file.messageId,bounded),12000,signal,false);}
   catch(error){this.reference(id,selection.token);throw error;}
   this.reference(id,selection.token);signal.throwIfAborted();
   const file=post?.file;
   if(!file||file.documentId!==reference.file.documentId||file.filename!==reference.file.filename||file.size!==reference.file.size)throw new TelegramMediaError('changed');
   const result=telegramClassification(file,reference.query,reference.config,channel.name,reference.viaIndex);
   if(!result?.visibleByPolicy)throw new TelegramMediaError('changed');
   const self=this;
   return{filename:result.filename,size:file.size,read:async function*(start:number,end:number,consumer:AbortSignal):AsyncGenerator<Buffer>{
    self.reference(id,selection.token);
    const active=self.activeMedia.get(id)??new Set<AbortController>();
    if(active.size>=2)throw new TelegramMediaError('busy');
    const controller=new AbortController();active.add(controller);self.activeMedia.set(id,active);
    const bounded=AbortSignal.any([controller.signal,consumer,AbortSignal.timeout(6*60*60000)]);
    let remaining=end-start+1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end>=file.size){active.delete(controller);throw new TelegramMediaError('changed');}
    try{
     for await(const chunk of client.download!(channel,file.messageId,file,start,end,bounded)){
      bounded.throwIfAborted();self.reference(id,selection.token);
      if(!Buffer.isBuffer(chunk)||chunk.length>1024*1024)throw new TelegramMediaError('unavailable');
      const part=chunk.subarray(0,remaining);if(part.length){yield part;remaining-=part.length;}if(!remaining)return;
     }
     if(remaining)throw new TelegramMediaError('unavailable');
    }catch(error){const seconds=(error as {seconds?:number}).seconds;if(typeof seconds==='number'&&seconds>0)self.cooldown.set(id,self.now()+Math.min(seconds,86400)*1000);throw error instanceof TelegramMediaError?error:new TelegramMediaError('unavailable');}
    finally{controller.abort();active.delete(controller);if(!active.size)self.activeMedia.delete(id);}
   }};
  });
 }
 async search(id:string,q:StreamQuery,config:Config,signal:AbortSignal){
  const saved=this.store.get<Saved>(id);if(!saved||!saved.selected.length)return;
  return this.exclusive(id,async()=>{
   const epoch=this.versions.get(id)??0;const key=id+':'+JSON.stringify([q,config]);const cached=this.cache.get(key);if(cached&&cached.until>this.now()){this.results.set(id,cached.result);this.pendingDestinations.set(id,structuredClone(cached.destinations));this.mediaResults.set(id,{key,streams:structuredClone(cached.streams)});return;}
   const terms=[...new Set([q.titlePt,...titleNames(q).map(n=>n.name)].filter((x):x is string=>!!x&&x.length>=4))].slice(0,2);const selected=saved.channels.filter(c=>saved.selected.includes(c.token));
   let requests=0,partial=false,followed=0,depthLimited=0;const items:TelegramResult[]=[];const streams:Stream[]=[];const seen=new Set<string>();const readPosts=new Set<string>();
   const pending=new Map<string,PendingDestination>();const pendingKeys=new Set<string>();
   const queue=new Map<string,{channel:TelegramChannel;messageId:number}>();
   const matches=(text:string)=>{const key=` ${nameKey(text)} `;return titleNames(q).some(n=>nameKey(n.name).length>=4&&key.includes(` ${nameKey(n.name)} `));};
   const consume=(post:TelegramPost,channel:TelegramChannel,depth:number)=>{
    readPosts.add(channel.key+':'+post.messageId);
    const matched=matches(post.text+' '+(post.file?.filename??''));
    if(post.file){const key=channel.key+':'+post.file.messageId;if(!seen.has(key)){seen.add(key);const result=telegramClassification(post.file,q,config,channel.name,depth===1);if(result){items.push(result);const file=post.file;const channelToken=selected.find(c=>c.key===channel.key)?.token;
     if(result.visibleByPolicy&&channelToken&&file.documentId&&Number.isSafeInteger(file.size)&&file.size>0){
      const token=randomBytes(24).toString('hex');for(const[k,r]of this.media)if(r.until<=this.now())this.media.delete(k);if(this.media.size>=1000)this.media.delete(this.media.keys().next().value!);
      this.media.set(token,{profileId:id,version:epoch,channelToken,file:structuredClone(file),query:q,config,viaIndex:depth===1,until:this.now()+6*60*60000});
      const stream=classifyStream({provider:'Telegram conectado',name:result.filename,sizeBytes:result.size,languages:result.audio,subtitleLanguages:result.subtitles,resolution:result.resolution,mediaContext:{messageText:file.text.slice(0,4000)},display:{release:result.filename,filename:result.filename,delivery:'http'},telegramSource:{source:'telegram-account',token,filename:result.filename,size:result.size}},q);streams.push(stream);
     }
    }}}
    if(!matched&&depth===0)return;
    for(const target of telegramLinks(post.text,post.links)){
     const destination=selected.find(c=>target.kind==='private'?c.key===target.channelId:target.kind==='public'&&c.username===target.username);
     if(destination){if('messageId'in target&&target.messageId){const key=destination.key+':'+target.messageId;if(depth===0){if(queue.size<20)queue.set(key,{channel:destination,messageId:target.messageId});else partial=true;}else if(!readPosts.has(key))depthLimited++;}continue;}
     const key=targetKey(target);if(pendingKeys.has(key))continue;if(pending.size>=50){partial=true;continue;}pendingKeys.add(key);pending.set(randomBytes(16).toString('hex'),{target,source:channel.name,until:this.now()+30*60000});
    }
   };
   try{this.allowed(id);await this.deadline(id,async bounded=>{
    const client=await this.client(id);
    // Fair first pass through every selected channel, then a second verified alias.
    for(const term of terms)for(const channel of selected){
     if(requests>=20){partial=true;continue;}bounded.throwIfAborted();requests++;
     const posts=client.inspect?await client.inspect(channel,term):(await client.search(channel,term)).map(file=>({messageId:file.messageId,text:file.text,links:[],file}));
     bounded.throwIfAborted();for(const post of posts.slice(0,20))consume(post,channel,0);if(items.length>=100)return;
    }
    for(const[key,target]of queue){if(readPosts.has(key))continue;if(followed>=4||requests>=24){partial=true;break;}if(!client.message){partial=true;break;}bounded.throwIfAborted();requests++;followed++;const post=await client.message(target.channel,target.messageId);bounded.throwIfAborted();if(post)consume(post,target.channel,1);}
   },12000,signal);}catch{partial=true;}
   if(epoch!==(this.versions.get(id)??0)||!this.store.get(id))return;
   this.pendingDestinations.set(id,pending);const result={at:new Date(this.now()).toISOString(),items:items.slice(0,100),partial,requests,state:partial?'partial':'complete',followed,depthLimited};this.results.set(id,result);this.mediaResults.set(id,{key,streams:streams.slice(0,100)});
   if(!partial){if(this.cache.size>=100)this.cache.delete(this.cache.keys().next().value!);this.cache.set(key,{until:this.now()+300000,result,destinations:structuredClone(pending),streams:streams.slice(0,100)});}
  });
 }
 async disconnect(id:string){return this.exclusive(id,async()=>{await this.cancel(id);const saved=this.store.get<Saved>(id);if(saved){this.allowed(id);await this.deadline(id,()=>this.client(id).then(c=>c.logout()),15000);await this.store.set(id,undefined);}this.invalidate(id);await this.clients.get(id)?.close();this.clients.delete(id);this.cooldown.delete(id);return this.status(id);});}
 async close(){for(const job of this.openingMedia.values())job.controller.abort();for(const active of this.activeMedia.values())for(const controller of active)controller.abort();this.media.clear();this.mediaResults.clear();const pending=[...this.logins.entries()];for(const[id,login]of pending){if(login.step!=='saving')await this.cancel(id).catch(()=>{});}await Promise.all(pending.map(([,login])=>login.done));await Promise.all([...this.clients.values()].map(c=>c.close()));this.clients.clear();}
}
