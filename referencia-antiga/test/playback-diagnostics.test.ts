import{afterEach,expect,it,vi}from'vitest';
import type{AddressInfo}from'node:net';
import{createApp,type PlaybackDiagnostic}from'../src/server.js';
import{TorBoxError}from'../src/torbox.js';
import{encodeConfig,normalizeConfig}from'../src/config.js';
const hash='a'.repeat(40),closers:(()=>Promise<void>)[]=[];
afterEach(async()=>{await Promise.all(closers.splice(0).map(f=>f()));});
async function fixture(fail=false,observerThrows=false){
 const events:PlaybackDiagnostic[]=[];
 const resolve=vi.fn(async()=>{if(fail)throw new TorBoxError('Aguarde',503,'preparing');return'https://cdn.test/video.mkv?private-key=secret';});
 const app=createApp({providers:[{id:'fake',search:async()=>[{provider:'Knaben',name:'Example S01E04',magnet:'magnet:?xt=urn:btih:'+hash,extra:{infoHash:hash},display:{release:'Example S01E04'}}]}],resolve:async q=>({...q,title:'Example'})},{torbox:{inspect:async()=>new Map([[hash,{cached:true,files:[{id:9,name:'Example.S01E04.mkv',size:12345}]}]]),resolve},onPlayback:d=>{events.push(d);if(observerThrows)throw new Error('private observer error');}});
 await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));closers.push(()=>new Promise<void>(r=>{app.closeAllConnections();app.close(()=>r());}));const base=`http://127.0.0.1:${(app.address()as AddressInfo).port}`;
 const cfg=encodeConfig(normalizeConfig({st:'http'}));const{streams}=await(await fetch(`${base}/${cfg}/stream/series/tt1234567:1:4.json`)).json();
 return{base,cfg,url:streams[0].url,events,resolve};
}
it('registra chegada e redirect sem URL, ticket, credenciais ou corpo do provedor',async()=>{
 const f=await fixture();expect(f.events).toEqual([]);const r=await fetch(f.url,{redirect:'manual'});expect(r.status).toBe(302);
 expect(f.events.map(d=>d.state)).toEqual(['resolving','redirect']);expect(f.events.at(-1)).toMatchObject({id:'tt1234567:1:4',source:'Knaben',status:302,method:'GET'});
 const serial=JSON.stringify(f.events);for(const secret of ['secret','private-key','cdn.test',new URL(f.url).pathname])expect(serial).not.toContain(secret);
 const h=await(await fetch(`${f.base}/${f.cfg}/health`)).json();expect(h.lastPlayback.state).toBe('redirect');expect((await(await fetch(f.base+'/health')).json()).lastPlayback).toBeNull();
});
it('preparação ou falha de seleção aparece como pendente503, sem falso redirect',async()=>{
 const f=await fixture(true);expect((await fetch(f.url,{redirect:'manual'})).status).toBe(503);expect(f.events.at(-1)).toMatchObject({state:'pending',status:503,reason:'preparing'});
});
it('probe HEAD é diagnosticado e não inicia resolução nem cria torrents',async()=>{
 const f=await fixture();expect((await fetch(f.url,{method:'HEAD'})).status).toBe(405);expect(f.resolve).not.toHaveBeenCalled();expect(f.events.at(-1)).toMatchObject({state:'unsupported-method',method:'HEAD',status:405});
});
it('ticket desconhecido retorna404 e não é atribuído ao perfil geral',async()=>{
 const f=await fixture();expect((await fetch(f.base+'/play/'+'b'.repeat(48))).status).toBe(404);expect(f.resolve).not.toHaveBeenCalled();expect(f.events.at(-1)?.state).toBe('expired');expect((await(await fetch(f.base+'/health')).json()).lastPlayback).toBeNull();
});
it('falha do observador não quebra reprodução nem imprime detalhes privados do erro',async()=>{
 const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 try{const f=await fixture(false,true);expect((await fetch(f.url,{redirect:'manual'})).status).toBe(302);expect(log).toHaveBeenCalled();expect(JSON.stringify(log.mock.calls)).not.toContain('private observer error');}finally{log.mockRestore();}
});
