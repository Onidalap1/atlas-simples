import {describe,it,expect,vi} from 'vitest';
import {ThenkiriClient,thenkiriSearchPages,thenkiriEpisode,validHttpSelection} from '../src/providers/thenkiri.js';
import {createApp} from '../src/server.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import type {StreamQuery,Stream} from '../src/types.js';
import {ProfileStore} from '../src/profiles.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const q:StreamQuery={type:'series',idKind:'imdb',id:'tt37109705',rawId:'tt37109705:1:2',title:'The Lament of Autumn',titleOriginal:'玉簟秋',year:2026,season:1,episode:2};
const title='The Lament of Autumn S01 (Episode 19 – 21 Added) | Chinese Drama';
const filename='The.Lament.of.Autumn.S01E02.(DRAMAKEY.COM).mkv';
const page=`https://downloadwella.com/abcdefghijkl/${filename}.html`;
const selection={source:'thenkiri' as const,page,filename};
const search=`<article><h2 class="entry-title"><a href="https://dramakey.com/the-lament-of-autumn-s01-complete-chinese-drama/">${title}</a></h2></article>`;
const empty='<body class="search-no-results"><main>Nothing found</main></body>';
const detail=(links=`<h3>Episode 2</h3><a href="${page}">Download Episode</a>`)=>`<h1 class="entry-title">${title}</h1><div class="entry-content">${links}</div>`;
const host=`<textarea>${page.replaceAll('(','&#40;').replaceAll(')','&#41;')}</textarea><form method="POST"><input name="op" value="download2"><input name="id" value="abcdefghijkl"><input name="rand" value=""><button>Create download link</button></form>`;
const cdn='https://dwbe06.downloadwella.com/token/video.mkv';
function mockFetch(options:{post?:string;host?:string;status?:number}={}){
 return vi.fn(async(input:any,init:any)=>{
  const u=new URL(String(input));
  if(options.status)return new Response('failure',{status:options.status});
  if(u.hostname==='thenkiri.com')return new Response(empty);
  if(u.hostname==='dramakey.com')return new Response(u.search?search:detail());
  return new Response(init?.method==='POST'?(options.post??`<a href="${cdn}">Start download</a>`):(options.host??host));
 }) as unknown as typeof fetch;
}
describe('Thenkiri direct HTTP',()=>{
 it('reuses a complete empty search for only30s, then discovers a newly available episode',async()=>{
  let now=1000,available=false;const live=mockFetch();const f=vi.fn(async(input:any,init:any)=>available?live(input,init):new Response(empty));const client=new ThenkiriClient(f,()=>now);const signal=new AbortController().signal;
  expect(await client.search(q,signal)).toEqual([]);expect(f).toHaveBeenCalledTimes(4);
  available=true;now+=29999;expect(await client.search(q,signal)).toEqual([]);expect(f).toHaveBeenCalledTimes(4);
  now++;expect(await client.search(q,signal)).toHaveLength(1);expect(f.mock.calls.length).toBeGreaterThan(4);
 });
 it('keeps empty observations isolated by episode',async()=>{
  const f=vi.fn(async()=>new Response(empty));const client=new ThenkiriClient(f);const signal=new AbortController().signal;await client.search(q,signal);const count=f.mock.calls.length;await client.search(q,signal);expect(f).toHaveBeenCalledTimes(count);await client.search({...q,rawId:'tt37109705:1:3',episode:3},signal);expect(f.mock.calls.length).toBeGreaterThan(count);
 });
 it('does not turn an unknown layout into a cached empty search',async()=>{
  let invalid=true;const f=vi.fn(async()=>new Response(invalid?'<main>new template</main>':empty));const client=new ThenkiriClient(f);const signal=new AbortController().signal;await expect(client.search(q,signal)).rejects.toThrow();invalid=false;expect(await client.search(q,signal)).toEqual([]);expect(f.mock.calls.length).toBeGreaterThan(1);
 });
 it('does not populate an empty cache from a cancelled search',async()=>{
  const f=vi.fn(async()=>new Response(empty));const client=new ThenkiriClient(f);const controller=new AbortController();controller.abort();await expect(client.search(q,controller.signal)).rejects.toThrow();expect(f).not.toHaveBeenCalled();expect(await client.search(q,new AbortController().signal)).toEqual([]);expect(f).toHaveBeenCalledTimes(4);
 });
 it('is opt-in and survives configuration round trip',()=>{expect(normalizeConfig().httpSources).toEqual([]);expect(decodeConfig(encodeConfig(normalizeConfig({hs:['thenkiri','unknown']}))).httpSources).toEqual(['thenkiri']);});
 it('matches work and season before following links',()=>{expect(thenkiriSearchPages(search,'https://dramakey.com',q)).toHaveLength(1);expect(thenkiriSearchPages(search.replaceAll('S01','S02'),'https://dramakey.com',q)).toEqual([]);expect(thenkiriSearchPages(search.replaceAll('The Lament of Autumn','Another Show'),'https://dramakey.com',q)).toEqual([]);});
 it('rejects unknown layout rather than reporting absence',()=>{expect(()=>thenkiriSearchPages('<html>changed</html>','https://dramakey.com',q)).toThrow();});
 it('ignores cross-origin search ads',()=>{expect(thenkiriSearchPages(search.replace('https://dramakey.com/','https://evil.test/'),'https://dramakey.com',q)).toEqual([]);});
 it('selects by episode heading and exact filename coordinates',()=>{expect(thenkiriEpisode(detail(),title,q)).toEqual(selection);expect(thenkiriEpisode(detail().replace('Episode 2','Episode 3'),title,q)).toBeUndefined();expect(thenkiriEpisode(detail().replaceAll('S01E02','S01E03'),title,q)).toBeUndefined();});
 it('accepts site metadata when the visible title is absent',()=>{expect(thenkiriEpisode(detail().replace(`<h1 class="entry-title">${title}</h1>`,`<meta property="og:title" content="DOWNLOAD ${title}">`),title,q)).toEqual(selection);});
 it('rejects conflicting detail work or explicit IMDb',()=>{expect(()=>thenkiriEpisode(detail().replace('<h1 class="entry-title">The Lament','<h1 class="entry-title">Other Lament'),title,q)).toThrow();expect(thenkiriEpisode(detail(`<a href="https://imdb.com/title/tt99999999/">IMDb</a><h3>Episode 2</h3><a href="${page}">Download Episode</a>`),title,q)).toBeUndefined();});
 it('rejects multiple distinct files for the requested episode',()=>{expect(()=>thenkiriEpisode(detail(`<h3>Episode 2</h3><a href="${page}">Download Episode</a><a href="${page.replace('abcdefghijkl','abcdefghijkm')}">Download Episode</a>`),title,q)).toThrow();});
 it.each(['http://downloadwella.com/abcdefghijkl/file.mkv.html','https://downloadwella.com.evil.test/abcdefghijkl/file.mkv.html',page+'?redirect=1',page.replace('https://','https://user:pass@'),page.replace('abcdefghijkl','..')])('rejects unsafe descriptor %s',url=>{expect(validHttpSelection({...selection,page:url})).toBe(false);});
 it('discovers without generating links or claiming audio',async()=>{const f=mockFetch();const client=new ThenkiriClient(f);const streams=await client.search(q,new AbortController().signal);expect(streams).toHaveLength(1);expect(streams[0]!.languages).toBeUndefined();expect(streams[0]!.httpSource).toEqual(selection);expect((f as any).mock.calls.every((c:any)=>c[1].method==='GET'&&c[1].redirect==='manual')).toBe(true);expect(streams[0]!.url).toBeUndefined();});
 it('does not search movies or unknown coordinates',async()=>{const f=mockFetch();const client=new ThenkiriClient(f);expect(await client.search({...q,type:'movie'},new AbortController().signal)).toEqual([]);expect(await client.search({...q,episode:undefined},new AbortController().signal)).toEqual([]);expect(f).not.toHaveBeenCalled();});
 it('shares concurrent generation, caches briefly and renews after expiry',async()=>{let now=1000;const f=mockFetch();const client=new ThenkiriClient(f,()=>now);const signal=new AbortController().signal;expect(await Promise.all([client.resolve(selection,signal),client.resolve(selection,signal)])).toEqual([cdn,cdn]);expect(await client.resolve(selection,signal)).toBe(cdn);expect((f as any).mock.calls.filter((c:any)=>c[1].method==='POST')).toHaveLength(1);now+=60001;await client.resolve(selection,signal);expect((f as any).mock.calls.filter((c:any)=>c[1].method==='POST')).toHaveLength(2);});
 it('rejects changed advertised file and cross-origin form before POST',async()=>{for(const raw of [host.replaceAll('S01E02','S01E03'),host.replace('<form method="POST">','<form action="https://evil.test/" method="POST">')]){const f=mockFetch({host:raw});await expect(new ThenkiriClient(f).resolve(selection,new AbortController().signal)).rejects.toThrow();expect((f as any).mock.calls).toHaveLength(1);}});
 it('rejects a form referring to a different hosted file',async()=>{const f=mockFetch({host:host.replace('value="abcdefghijkl"','value="abcdefghijkm"')});await expect(new ThenkiriClient(f).resolve(selection,new AbortController().signal)).rejects.toThrow();expect((f as any).mock.calls).toHaveLength(1);});
 it.each(['http://dwbe06.downloadwella.com/a.mkv','https://evil.test/a.mkv','https://dwbe06.downloadwella.com.evil.test/a.mkv','https://dwbe06.downloadwella.com/a.exe'])('rejects unsupported generated media %s',async url=>{await expect(new ThenkiriClient(mockFetch({post:`<a href="${url}">Start download</a>`})).resolve(selection,new AbortController().signal)).rejects.toThrow();});
 it('refuses redirects and oversized HTML',async()=>{const redirect=vi.fn(async()=>new Response(null,{status:302,headers:{Location:'https://evil.test/'}})) as any;await expect(new ThenkiriClient(redirect).search(q,new AbortController().signal)).rejects.toMatchObject({code:'REDIRECT_BLOCKED'});const big=vi.fn(async()=>new Response('x'.repeat(2*1024*1024+1))) as any;await expect(new ThenkiriClient(big).search(q,new AbortController().signal)).rejects.toMatchObject({code:'RESPONSE_TOO_LARGE'});});
});

describe('HTTP tickets in Atlas',()=>{
 async function run(work:(base:string,client:any,store?:ProfileStore,id?:string)=>Promise<void>,withProfile=false){
  const dir=await mkdtemp(join(tmpdir(),'atlas-http-'));const store=withProfile?await ProfileStore.open(join(dir,'profiles.json')):undefined;
  const config=normalizeConfig({hs:['thenkiri']});const id=store?await store.save({config,torboxApiKey:''}):undefined;
  const stream:Stream={provider:'Thenkiri / DramaKey',name:filename,httpSource:selection,display:{release:'The Lament of Autumn S01',filename,delivery:'http'}};
  const client={search:vi.fn(async()=>[stream]),resolve:vi.fn(async()=>cdn)};
  const app=createApp({providers:[],thenkiri:client,resolve:async()=>q},{profiles:store});await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${(app.address()as any).port}`;
  try{await work(origin+(id?'/'+id:''),client,store,id);}finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));await rm(dir,{recursive:true,force:true});}
 }
 const cfg=encodeConfig(normalizeConfig({hs:['thenkiri']}));
 it('is disabled by default',()=>run(async(base,client)=>{expect((await(await fetch(base+'/stream/series/tt37109705:1:2.json')).json()).streams).toEqual([]);expect(client.search).not.toHaveBeenCalled();}));
 it('returns opaque HTTP card; GET and HEAD resolve without TorBox',()=>run(async(base,client)=>{const body=await(await fetch(`${base}/${cfg}/stream/series/tt37109705:1:2.json`)).json();expect(body.streams).toHaveLength(1);const s=body.streams[0];expect(s.name).toContain('HTTP');expect(s.name).not.toMatch(/P2P|TB Instant/);expect(JSON.stringify(s)).not.toContain('downloadwella');expect(s.httpSource).toBeUndefined();expect(client.resolve).not.toHaveBeenCalled();for(const method of ['GET','HEAD']){const r=await fetch(s.url,{method,redirect:'manual'});expect(r.status).toBe(302);expect(r.headers.get('location')).toBe(cdn);}expect((await fetch(s.url,{method:'POST'})).status).toBe(405);}));
 it('honors mandatory audio filter and P2P-only mode',()=>run(async(base)=>{for(const extra of [{al:['Portuguese (Brazil)']},{st:'p2p'}]){const segment=encodeConfig(normalizeConfig({hs:['thenkiri'],...extra}));expect((await(await fetch(`${base}/${segment}/stream/series/tt37109705:1:2.json`)).json()).streams).toEqual([]);}}));
 it('returns safe errors without leaking host messages',()=>run(async(base,client)=>{const s=(await(await fetch(`${base}/${cfg}/stream/series/tt37109705:1:2.json`)).json()).streams[0];client.resolve.mockRejectedValue(new Error('PRIVATE https://evil.test/token'));const r=await fetch(s.url,{redirect:'manual'});expect(r.status).toBe(502);expect(await r.text()).not.toContain('PRIVATE');}));
 it('rejects tickets after profile deletion and profile changes during resolution',()=>run(async(base,client,store,id)=>{const get=async()=>(await(await fetch(`${base}/stream/series/tt37109705:1:2.json`)).json()).streams[0];const s=await get();client.resolve.mockImplementation(async()=>{await store!.save({config:normalizeConfig(),torboxApiKey:''},id,'delete');return cdn;});expect((await fetch(s.url,{redirect:'manual'})).status).toBe(410);expect((await fetch(s.url,{redirect:'manual'})).status).toBe(410);},true));
 it('ignores a late resolver failure after profile revocation',()=>run(async(base,client,store,id)=>{const s=(await(await fetch(`${base}/stream/series/tt37109705:1:2.json`)).json()).streams[0];client.resolve.mockImplementation(async()=>{await store!.save({config:normalizeConfig(),torboxApiKey:''},id,'delete');throw Error('late failure');});expect((await fetch(s.url,{redirect:'manual'})).status).toBe(410);},true));
});
