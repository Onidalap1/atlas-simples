import {it,expect,vi,afterEach} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,basename} from 'node:path';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../src/server.js';
import {ProfileStore} from '../src/profiles.js';
import {normalizeConfig} from '../src/config.js';
import {OpenSubtitles,type SubtitleClient} from '../src/subtitles.js';
const cleanup:(()=>Promise<void>)[]=[];
afterEach(async()=>{vi.restoreAllMocks();while(cleanup.length)await cleanup.pop()!();});
async function setup(client?:SubtitleClient){
 const directory=await mkdtemp(join(tmpdir(),'atlas-subtitle-'));cleanup.push(async()=>{const root=resolve(directory);if(!root.startsWith(resolve(tmpdir())+ '\\')&&!root.startsWith(resolve(tmpdir())+'/')||!basename(root).startsWith('atlas-subtitle-'))throw Error('Unsafe cleanup');await rm(root,{recursive:true,force:true});});
 const store=await ProfileStore.open(join(directory,'profiles.json'));const config=normalizeConfig({});const id=await store.save({config,torboxApiKey:''});
 const app=createApp({providers:[]},{profiles:store,subtitles:client});app.listen(0,'127.0.0.1');await once(app,'listening');cleanup.push(()=>new Promise<void>(resolve=>{app.close(()=>resolve());app.closeAllConnections();}));
 const base=`http://127.0.0.1:${(app.address() as AddressInfo).port}`;
 const path=`/${id}/subtitles/series/tt1234567:2:3/videoHash=a123456789abcdef&videoSize=12345678&filename=Synthetic.S02E03.mkv.json`;
 const revoke=async()=>{const html=await(await fetch(base+'/configure')).text();const csrf=JSON.parse(html.match(/const bootstrap = (.+);/)![1]!).csrf;const response=await fetch(base+'/api/profiles',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Config-Token':csrf},body:JSON.stringify({profileId:id,action:'delete',config:{}})});expect(response.status).toBe(200);};
 return{base,path,id,store,revoke};
}
const match={fileId:123,lang:'pob' as const,label:'PT-BR' as const,match:'provider-hash' as const};
it('announces subtitles only for existing private profiles when configured, leaves defaults intact',async()=>{
 const a=await setup();expect((await(await fetch(a.base+'/'+a.id+'/manifest.json')).json()).resources).toEqual(['stream']);
 const search=vi.fn(async()=>[match]);const b=await setup({search,download:vi.fn()});
 expect((await(await fetch(b.base+'/manifest.json')).json()).resources).toEqual(['stream']);
 expect((await(await fetch(b.base+'/'+b.id+'/manifest.json')).json()).resources).toContainEqual({name:'subtitles',types:['movie','series'],idPrefixes:['tt']});
 expect(await(await fetch(b.base+b.path.replace(/videoHash=.*\.json/,'.json'))).json()).toEqual({subtitles:[]});expect(search).not.toHaveBeenCalled();
 expect((await fetch(b.base+'/p_'+'f'.repeat(48)+'/subtitles/series/tt1234567:2:3.json')).status).toBe(404);
});
it('integrates native API matching with local tickets; listing/HEAD do not download; duplicate GET reuses one quota',async()=>{
 const api=vi.fn(async(input:any,init:any)=>String(input).includes('/subtitles?')?Response.json({data:[{attributes:{language:'pt-BR',moviehash_match:true,machine_translated:false,ai_translated:false,foreign_parts_only:false,nb_cd:1,feature_details:{feature_type:'Episode',parent_imdb_id:1234567,season_number:2,episode_number:3},files:[{file_id:123,cd_number:1}]}}]}):Response.json({link:'https://www.opensubtitles.com/download/synthetic/sub.srt'}));
 const s=await setup(new OpenSubtitles('synthetic-secret',api));const response=await fetch(s.base+s.path);expect(response.status).toBe(200);const body=await response.json();expect(body.subtitles).toHaveLength(1);const subtitle=body.subtitles[0];expect(subtitle.label).toContain('hash indicado');expect(subtitle.url).toMatch(new RegExp('^'+s.base+'/subtitle-file/[a-f0-9]{48}$'));expect(JSON.stringify(body)).not.toContain('synthetic-secret');expect(JSON.stringify(body)).not.toContain('opensubtitles.com/download');expect(api).toHaveBeenCalledOnce();
 const head=await fetch(subtitle.url,{method:'HEAD'});expect(head.status).toBe(200);expect(head.headers.get('content-type')).toBe('application/octet-stream');expect(api).toHaveBeenCalledOnce();
 for(let i=0;i<2;i++){const download=await fetch(subtitle.url,{redirect:'manual'});expect(download.status).toBe(302);expect(download.headers.get('location')).toBe('https://www.opensubtitles.com/download/synthetic/sub.srt');}
 expect(api).toHaveBeenCalledTimes(2);expect(api.mock.calls[1]![1].method).toBe('POST');
 await s.revoke();expect((await fetch(subtitle.url,{redirect:'manual'})).status).toBe(410);expect(api).toHaveBeenCalledTimes(2);
});
it('rejects expired tickets and rechecks profile revocation while download is in flight',async()=>{
 let finish!:(v:string)=>void;const download=vi.fn(()=>new Promise<string>(resolve=>finish=resolve));const s=await setup({search:async()=>[match],download});const body=await(await fetch(s.base+s.path)).json();
 const pending=fetch(body.subtitles[0].url,{redirect:'manual'});while(!download.mock.calls.length)await new Promise(resolve=>setTimeout(resolve,5));await s.revoke();finish('https://www.opensubtitles.com/download/synthetic/sub.srt');expect((await pending).status).toBe(410);
 const t=await setup({search:async()=>[match],download:vi.fn()});const next=await(await fetch(t.base+t.path)).json();const clock=vi.spyOn(Date,'now').mockReturnValue(Date.now()+300001);expect((await fetch(next.subtitles[0].url,{redirect:'manual'})).status).toBe(410);clock.mockRestore();
});
it('does not expose provider failures or create playable streams on subtitle failure',async()=>{
 const s=await setup({search:async()=>{throw Error('synthetic-secret/private-url');},download:vi.fn()});const response=await fetch(s.base+s.path);expect(response.status).toBe(502);expect(await response.text()).not.toContain('synthetic-secret');
});
