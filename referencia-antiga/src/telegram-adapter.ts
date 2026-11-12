import {TelegramClient,Api} from 'teleproto';
import {StringSession} from 'teleproto/sessions/index.js';
import {Logger,LogLevel} from 'teleproto/extensions/Logger.js';
import bigInt from 'big-integer';
import {TelegramLoginError,loginFailure} from './telegram-login-error.js';
import {identity} from './identity.js';

export interface TelegramCredentials {apiId:number;apiHash:string;session?:string;}
export interface TelegramChannel {key:string;access:string;name:string;username?:string;}
export interface TelegramFile {messageId:number;filename:string;text:string;size:number;documentId?:string;width?:number;height?:number;audio?:string[];}
export interface TelegramPost {messageId:number;text:string;links:string[];file?:TelegramFile;}
export interface TelegramAdapter {
 login(phone:string,answer:(step:'code'|'password')=>Promise<string>,signal:AbortSignal):Promise<string>;
 channels():Promise<{items:TelegramChannel[];truncated:boolean}>;
 search(channel:TelegramChannel,term:string):Promise<TelegramFile[]>;
 inspect?(channel:TelegramChannel,term:string):Promise<TelegramPost[]>;
 message?(channel:TelegramChannel,messageId:number,signal?:AbortSignal):Promise<TelegramPost|undefined>;
 resolvePublic?(username:string):Promise<TelegramChannel>;
 download?(channel:TelegramChannel,messageId:number,expected:TelegramFile,start:number,end:number,signal:AbortSignal):AsyncIterable<Buffer>;
 logout():Promise<void>;close():Promise<void>;
}
export class TelegramNetworkAdapter implements TelegramAdapter {
 private client:TelegramClient;
 constructor(c:TelegramCredentials){
  const logger=new Logger(LogLevel.NONE);logger.log=()=>{};
  // teleproto counts total attempts here, not retries: zero sends no request.
  // Two permits one required DC migration; FloodWait still fails immediately.
  this.client=new TelegramClient(new StringSession(c.session??''),c.apiId,c.apiHash,{baseLogger:logger,connectionRetries:1,requestRetries:2,floodSleepThreshold:0,autoReconnect:false,deviceModel:'Atlas local',appVersion:identity.version});
  // Pinned adapter: no account-wide catch-up or unsolicited message processing.
  this.client._updateLoop.start=()=>{};
  this.client.updateManager.receive=()=>{};
  this.client.updateManager.catchUp=async()=>{};
 }
 async login(phone:string,answer:(step:'code'|'password')=>Promise<string>,signal:AbortSignal){
  const abort=()=>{void this.close();};signal.addEventListener('abort',abort,{once:true});
  let originalError:unknown;
  try{signal.throwIfAborted();await this.client.start({phoneNumber:phone,phoneCode:()=>answer('code'),password:()=>answer('password'),firstAndLastNames:async()=>{throw new Error('AUTH_USER_CANCEL');},onError:async error=>{originalError=error;return true;}});signal.throwIfAborted();if(!await this.client.checkAuthorization())throw new Error('AUTH_FAILED');return String(this.client.session.save());}
  catch(error){throw new TelegramLoginError(loginFailure(originalError??error));}
  finally{signal.removeEventListener('abort',abort);}
 }
 private async ready(){if(!this.client.connected)await this.client.connect();if(!await this.client.checkAuthorization())throw new Error('SESSION_REVOKED');}
 async channels(){
  await this.ready();const dialogs=await this.client.getDialogs({limit:201});
  const items:TelegramChannel[]=[];
  for(const d of dialogs.slice(0,200)){const e=d.entity;if(e instanceof Api.Channel&&e.accessHash&&!e.left)items.push({key:e.id.toString(),access:e.accessHash.toString(),name:e.title,...(e.username?{username:e.username.toLowerCase()}:{})});}
  return{items,truncated:dialogs.length>200};
 }
 async search(channel:TelegramChannel,term:string){
  return(await this.inspect(channel,term)).flatMap(p=>p.file?[p.file]:[]);
 }
 private post(m:Api.Message):TelegramPost{
  const text=m.message??'';const links:string[]=[];
  for(const e of m.entities??[]){if(e instanceof Api.MessageEntityTextUrl)links.push(e.url);else if(e instanceof Api.MessageEntityUrl)links.push(text.slice(e.offset,e.offset+e.length));}
  if(m.replyMarkup instanceof Api.ReplyInlineMarkup)for(const row of m.replyMarkup.rows)for(const button of row.buttons)if(button.type instanceof Api.InlineButtonTypeUrl)links.push(button.type.url);
  if(m.fwdFrom?.fromId instanceof Api.PeerChannel&&m.fwdFrom.channelPost)links.push(`https://t.me/c/${m.fwdFrom.fromId.channelId}/${m.fwdFrom.channelPost}`);
  let file:TelegramFile|undefined;const doc=m.document;
  if(doc instanceof Api.Document){const name=doc.attributes.find(a=>a instanceof Api.DocumentAttributeFilename),video=doc.attributes.find(a=>a instanceof Api.DocumentAttributeVideo);
   if(name instanceof Api.DocumentAttributeFilename&&(/^video\//i.test(doc.mimeType)||/\.(mkv|mp4|webm|avi|mov|m4v)$/i.test(name.fileName)))file={messageId:m.id,filename:name.fileName,text,size:Number(doc.size),documentId:doc.id.toString(),...(video instanceof Api.DocumentAttributeVideo?{width:video.w,height:video.h}:{})};
  }return{messageId:m.id,text,links:links.slice(0,30),...(file?{file}:{})};
 }
 async inspect(channel:TelegramChannel,term:string){
  await this.ready();const peer=new Api.InputPeerChannel({channelId:bigInt(channel.key),accessHash:bigInt(channel.access)});
  return(await this.client.getMessages(peer,{search:term,limit:20})).map(m=>this.post(m));
 }
 async message(channel:TelegramChannel,messageId:number,signal?:AbortSignal){
  if(signal){
   signal.throwIfAborted();if(!this.client.connected)await this.client.connect();signal.throwIfAborted();
   const channelPeer=new Api.InputChannel({channelId:bigInt(channel.key),accessHash:bigInt(channel.access)});
   const result=await this.client.invoke(new Api.channels.GetMessages({channel:channelPeer,id:[new Api.InputMessageID({id:messageId})]}),undefined,{abortSignal:signal,timeout:15000,maxRetryCount:0,floodSleepThreshold:0});signal.throwIfAborted();
   const m='messages'in result?result.messages.find((item):item is Api.Message=>item instanceof Api.Message&&item.id===messageId):undefined;
   return m?this.post(m):undefined;
  }
  await this.ready();const peer=new Api.InputPeerChannel({channelId:bigInt(channel.key),accessHash:bigInt(channel.access)});
  const messages=await this.client.getMessages(peer,{ids:[messageId]});const m=messages.find(m=>m.id===messageId);return m?this.post(m):undefined;
 }
 async *download(channel:TelegramChannel,messageId:number,expected:TelegramFile,start:number,end:number,signal:AbortSignal){
  signal.throwIfAborted();
  if(!this.client.connected)throw new Error('CONNECTION_CLOSED');
  const peer=new Api.InputChannel({channelId:bigInt(channel.key),accessHash:bigInt(channel.access)});
  const result=await this.client.invoke(new Api.channels.GetMessages({channel:peer,id:[new Api.InputMessageID({id:messageId})]}),undefined,{abortSignal:signal,timeout:15000,maxRetryCount:0,floodSleepThreshold:0});signal.throwIfAborted();
  const message='messages'in result?result.messages.find((m):m is Api.Message=>m instanceof Api.Message&&m.id===messageId):undefined;
  const file=message?this.post(message).file:undefined;
  if(!message||!file||!expected.documentId||file.documentId!==expected.documentId||file.filename!==expected.filename||file.size!==expected.size)throw new Error('FILE_CHANGED');
  let remaining=end-start+1;
  for await(const chunk of this.client.iterDownload(message,{offset:start,limit:remaining,requestSize:256*1024,signal,requestTimeout:15000})){
   signal.throwIfAborted();const part=chunk.subarray(0,remaining);if(part.length){yield part;remaining-=part.length;}if(!remaining)return;
  }
  if(remaining)throw new Error('FILE_INCOMPLETE');
 }
 async resolvePublic(username:string){
  if(!/^[a-z][a-z0-9_]{3,31}$/i.test(username)||username.toLowerCase().endsWith('bot'))throw new Error('Invalid channel');
  await this.ready();const result=await this.client.invoke(new Api.contacts.ResolveUsername({username}));const peer=result.peer;
  const e=peer instanceof Api.PeerChannel?result.chats.find(e=>e instanceof Api.Channel&&e.id.equals(peer.channelId)):undefined;
  if(!(e instanceof Api.Channel)||!e.accessHash||e.username?.toLowerCase()!==username.toLowerCase())throw new Error('Channel not available');
  return{key:e.id.toString(),access:e.accessHash.toString(),name:e.title,username:e.username.toLowerCase()};
 }
 async logout(){
  try{if(!this.client.connected)await this.client.connect();if(!await this.client.checkAuthorization())return;await this.client.invoke(new Api.auth.LogOut());}
  catch(e){if((e as {code?:number}).code!==401&&(e as Error).message!=='SESSION_REVOKED')throw e;}
 }
 async close(){await this.client.destroy().catch(()=>{});}
}
