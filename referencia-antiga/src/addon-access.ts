import {readFile,writeFile,rename,mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';

export interface AddonAccess {
 at:string;
 status:number;
 reason:'started'|'available'|'profile-missing'|'path-unrecognized'|'method-not-supported'|'internal-error';
 method:'GET'|'HEAD'|'OPTIONS'|'other';
 client:'local'|'network';
}
const reasons=['started','available','profile-missing','path-unrecognized','method-not-supported','internal-error'];
function safe(value:AddonAccess):AddonAccess|undefined{
 if(!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value.at)||!Number.isInteger(value.status)||value.status<0||value.status>599||!reasons.includes(value.reason)||!['GET','HEAD','OPTIONS','other'].includes(value.method)||!['local','network'].includes(value.client))return;
 // Explicit fields only: no URL, profile ID, Host, User-Agent or remote message.
 return {at:value.at,status:value.status,reason:value.reason,method:value.method,client:value.client};
}
/** Small durable ring survives restarting Atlas; coalesces bursts into bounded writes. */
export class AddonAccessLog {
 private entries:AddonAccess[]=[];
 private writing?:Promise<void>;
 private dirty=false;
 private constructor(private readonly path:string){}
 static async open(path:string):Promise<AddonAccessLog>{
  const log=new AddonAccessLog(path);
  try{const data=JSON.parse(await readFile(path,'utf8'));if(Array.isArray(data))log.entries=data.flatMap(v=>{try{const clean=safe(v);return clean?[clean]:[];}catch{return[];}}).slice(-40);}catch{/* Diagnostics never prevent starting the service. */}
  return log;
 }
 record(entry:AddonAccess):void{
  const clean=safe(entry);if(!clean)return;this.entries.push(clean);this.entries=this.entries.slice(-40);this.dirty=true;
  if(!this.writing)this.writing=this.persist().catch(()=>{console.error('Não foi possível salvar o diagnóstico de acesso ao addon.');}).finally(()=>{this.writing=undefined;});
 }
 private async persist():Promise<void>{
  await mkdir(dirname(this.path),{recursive:true});
  while(this.dirty){this.dirty=false;await writeFile(this.path+'.tmp',JSON.stringify(this.entries,null,2)+'\n','utf8');await rename(this.path+'.tmp',this.path);}
 }
 async flush():Promise<void>{await this.writing;}
 snapshot():AddonAccess[]{return structuredClone(this.entries);}
}
