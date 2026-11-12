import {spawn} from 'node:child_process';
import {copyFile,mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {randomBytes} from 'node:crypto';

export interface SecretCodec {readonly available?:boolean;protect(value:Buffer):Promise<Buffer>;unprotect(value:Buffer):Promise<Buffer>;}
/** Windows CurrentUser DPAPI. Secrets travel through stdin, never command arguments. */
export class WindowsSecretCodec implements SecretCodec {
 readonly available=process.platform==='win32';
 private run(value:Buffer,decode:boolean):Promise<Buffer>{
  if(process.platform!=='win32')return Promise.reject(new Error('A conexão Telegram requer o cofre do Windows neste lote.'));
  const method=decode?'Unprotect':'Protect';
  const script=`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $r=[Security.Cryptography.ProtectedData]::${method}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))`;
  return new Promise((resolve,reject)=>{
   const p=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,stdio:['pipe','pipe','pipe']});
   let output='';const timer=setTimeout(()=>p.kill(),15000);const fail=()=>reject(new Error('Não foi possível abrir o cofre local do Telegram.'));
   p.stdout.on('data',chunk=>{output+=chunk;if(output.length>8*1024*1024)p.kill();});p.stderr.resume();p.stdin.on('error',()=>{});p.on('error',fail);
   p.on('close',code=>{clearTimeout(timer);if(code!==0||!output||!/^[A-Za-z0-9+/=\r\n]+$/.test(output))fail();else resolve(Buffer.from(output.trim(),'base64'));});p.stdin.end(value.toString('base64'));
  });
 }
 protect(v:Buffer){return this.run(v,false);}
 unprotect(v:Buffer){return this.run(v,true);}
}
export interface SecretStore {readonly available?:boolean;readonly unavailableReason?:'platform'|'vault';get<T>(id:string):T|undefined;set(id:string,value:unknown|undefined):Promise<void>;}
export class TelegramVault implements SecretStore {
 private values:Record<string,unknown>={};private writes:Promise<void>=Promise.resolve();
 private constructor(private file:string,private codec:SecretCodec){}
 get available(){return this.codec.available!==false;}
 get unavailableReason(){return this.available?undefined:'platform' as const;}
 static async open(file:string,codec:SecretCodec=new WindowsSecretCodec()){
  const vault=new TelegramVault(file,codec);
  if(!vault.available)return vault;
  try {const data=JSON.parse((await codec.unprotect(await readFile(file))).toString('utf8'));if(data.version!==1||!data.values||typeof data.values!=='object'||Array.isArray(data.values))throw new Error();vault.values=data.values;}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw new Error('Não foi possível ler o cofre Telegram. Nenhum dado foi sobrescrito.');}
  return vault;
 }
 get<T>(id:string):T|undefined{return this.values[id]===undefined?undefined:structuredClone(this.values[id]) as T;}
 async set(id:string,value:unknown|undefined){
  if(!this.available)throw new Error('O cofre Telegram não está disponível neste sistema. Nenhum arquivo foi alterado.');
  const operation=this.writes.then(async()=>{
   const next={...this.values};if(value===undefined)delete next[id];else next[id]=structuredClone(value);
   const encrypted=await this.codec.protect(Buffer.from(JSON.stringify({version:1,values:next})));
   await mkdir(dirname(this.file),{recursive:true});const temp=this.file+'.'+randomBytes(8).toString('hex')+'.tmp';
   try{try{await copyFile(this.file,this.file+'.backup');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}await writeFile(temp,encrypted,{flag:'wx',mode:0o600});await rename(temp,this.file);this.values=next;}
   finally{await unlink(temp).catch(()=>{});}
  });this.writes=operation.catch(()=>{});return operation;
 }
}

/** An unavailable optional integration must never erase its vault or stop the addon. */
export async function openTelegramStore(file:string,codec?:SecretCodec):Promise<SecretStore>{
 try{return await TelegramVault.open(file,codec);}
 catch{return{available:false,unavailableReason:'vault',get:()=>undefined,set:async()=>{throw new Error('O cofre Telegram foi preservado e está indisponível.');}};}
}
