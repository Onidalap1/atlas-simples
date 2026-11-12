import {describe,it,expect} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {AddonAccessLog,type AddonAccess} from '../src/addon-access.js';
import {createApp} from '../src/server.js';
import {ProfileStore} from '../src/profiles.js';
import {normalizeConfig} from '../src/config.js';

describe('diagnóstico de instalação',()=>{
 it('distingue perfil ausente e caminho inválido sem registrar seus endereços',async()=>{
  const entries:AddonAccess[]=[];const app=createApp({providers:[]},{onAddonAccess:e=>entries.push(e)});
  await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${(app.address()as any).port}`;
  try{
   for(const [path,method,status,reason] of [['/manifest.json','GET',200,'available'],['/p_'+'a'.repeat(48)+'/manifest.json?PRIVATE=secret','GET',404,'profile-missing'],['/manifest.json/manifest.json','GET',404,'path-unrecognized'],['/manifest.json','HEAD',405,'method-not-supported'],['/manifest.json','OPTIONS',204,'available']]as const){expect((await fetch(base+path,{method})).status).toBe(status);expect(entries.at(-1)).toMatchObject({status,reason,method,client:'local'});}
   expect(JSON.stringify(entries)).not.toMatch(/secret|p_aaa|manifest\.json/);
  }finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}
 });
 it('o mesmo manifest continua válido após salvar opções e reabrir serviço e armazenamento',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-manifest-'));const file=join(dir,'profiles.json');let app:ReturnType<typeof createApp>|undefined;
  try{
   let store=await ProfileStore.open(file);const id=await store.save({config:normalizeConfig({hs:['thenkiri']}),torboxApiKey:''});
   const start=async()=>{app=createApp({providers:[]},{profiles:store});await new Promise<void>(r=>app!.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${(app!.address()as any).port}`;};
   const path=`/${id}/manifest.json`;let base=await start();expect((await fetch(base+path)).status).toBe(200);
   expect(await store.save({config:normalizeConfig({hs:['thenkiri','telegram-public'],tc:['weifansub']}),torboxApiKey:''},id)).toBe(id);
   expect((await fetch(base+path)).status).toBe(200);app!.closeAllConnections();await new Promise<void>(r=>app!.close(()=>r()));app=undefined;
   store=await ProfileStore.open(file);base=await start();expect((await fetch(base+path)).status).toBe(200);
  }finally{if(app){app.closeAllConnections();await new Promise<void>(r=>app!.close(()=>r()));}await rm(dir,{recursive:true,force:true});}
 });
 it('registro persistente guarda no máximo 40 eventos, remove campos extras e sobrevive à reabertura',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-access-'));const path=join(dir,'access.json');
  try{const log=await AddonAccessLog.open(path);for(let i=0;i<60;i++)log.record({at:new Date().toISOString(),status:404,reason:'profile-missing',method:'GET',client:'local',url:'PRIVATE_LINK',profileId:'PRIVATE_ID'}as AddonAccess);await log.flush();expect(log.snapshot()).toHaveLength(40);expect(await readFile(path,'utf8')).not.toContain('PRIVATE');expect((await AddonAccessLog.open(path)).snapshot()).toEqual(log.snapshot());}finally{await rm(dir,{recursive:true,force:true});}
 });
 it('diagnóstico corrompido não impede iniciar; campos inválidos são descartados',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'atlas-access-'));const path=join(dir,'access.json');
  try{await writeFile(path,'not json');const log=await AddonAccessLog.open(path);expect(log.snapshot()).toEqual([]);log.record({at:new Date().toISOString(),status:404,reason:'PRIVATE_URL'}as unknown as AddonAccess);await log.flush();expect(log.snapshot()).toEqual([]);}finally{await rm(dir,{recursive:true,force:true});}
 });
 it('falha do observador não derruba a instalação',async()=>{const app=createApp({providers:[]},{onAddonAccess:()=>{throw Error('observer');}});await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));try{expect((await fetch(`http://127.0.0.1:${(app.address()as any).port}/manifest.json`)).status).toBe(200);}finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}});
});
