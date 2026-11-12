export type TelegramTarget={kind:'public';username:string;messageId?:number}|{kind:'private';channelId:string;messageId?:number}|{kind:'invite'};
const reserved=new Set(['share','iv','proxy','socks','login','addstickers','addemoji','setlanguage','confirmphone','passport','boost','giftcode','invoice','joinchat','c','s']);
/** Parse only supported Telegram navigation. Never resolve arbitrary URLs or invitations. */
export function telegramTarget(raw:string):TelegramTarget|undefined{
 try{
  const u=new URL(raw);let parts:string[];
  if(u.protocol==='tg:'){
   if(u.hostname==='join')return{kind:'invite'};
   if(u.hostname!=='resolve')return;
   if([...u.searchParams.keys()].some(k=>!['domain','post'].includes(k)))return;
   parts=[u.searchParams.get('domain')??'',...(u.searchParams.has('post')?[u.searchParams.get('post')!]:[])];
  }else{
   if(!['https:','http:'].includes(u.protocol)||!['t.me','telegram.me','www.t.me','www.telegram.me'].includes(u.hostname)||u.username||u.password||u.port)return;
   if(u.search||u.hash)return;
   parts=u.pathname.split('/').filter(Boolean);
   if(parts[0]==='joinchat'||parts[0]?.startsWith('+'))return{kind:'invite'};
   if(parts[0]==='s')parts.shift();
   if(parts[0]==='c'){
    if(parts.length!==3||!/^\d{1,20}$/.test(parts[1]??'')||!/^\d{1,10}$/.test(parts[2]??''))return;
    const messageId=Number(parts[2]);if(!Number.isSafeInteger(messageId)||messageId<1||messageId>2147483647)return;
    return{kind:'private',channelId:parts[1]!,messageId};
   }
  }
  const username=(parts[0]??'').toLowerCase();if(!/^[a-z][a-z0-9_]{3,31}$/.test(username)||reserved.has(username)||username.endsWith('bot')||parts.length>2)return;
  let messageId:number|undefined;if(parts[1]!==undefined){if(!/^\d{1,10}$/.test(parts[1]))return;messageId=Number(parts[1]);if(!Number.isSafeInteger(messageId)||messageId<1||messageId>2147483647)return;}
  return{kind:'public',username,...(messageId?{messageId}:{})};
 }catch{return;}
}
export const targetKey=(t:TelegramTarget)=>t.kind==='public'?'u:'+t.username:t.kind==='private'?'c:'+t.channelId:'invite';
export function telegramLinks(text:string,links:readonly string[]=[]):TelegramTarget[]{
 const raw=[...links.slice(0,30),...(text.slice(0,6000).match(/(?:https?:\/\/(?:[\w.-]+)\/|tg:\/\/)[^\s<>"']+/gi)??[])];
 const out=new Map<string,TelegramTarget>();for(const value of raw.slice(0,60)){const target=telegramTarget(value.replace(/[).,;!?]+$/,''));if(target)out.set(targetKey(target)+':'+('messageId'in target?target.messageId??'':''),target);}return[...out.values()].slice(0,20);
}
