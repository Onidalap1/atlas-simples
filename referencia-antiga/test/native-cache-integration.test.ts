import {afterEach,describe,it,expect,vi} from 'vitest';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {NativeDiscoveryCache,type NativeDiscoveryStore} from '../src/native-cache.js';
import {createCustomProvider} from '../src/providers/custom.js';
import {createBluDVBrowserFetch} from '../src/providers/bludv-browser.js';
import {newTrace,traces} from '../src/trace.js';
import type {StreamQuery} from '../src/types.js';

const network=vi.hoisted(()=>({fetch:vi.fn<typeof fetch>()}));
vi.mock('../src/source-network.js',()=>({sourceFetch:network.fetch}));
const directories:string[]=[];
afterEach(async()=>{vi.clearAllMocks();for(const dir of directories.splice(0)){expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));expect(basename(dir)).toMatch(/^atlas-native-integration-/);await rm(dir,{recursive:true,force:true});}});
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:1:2',title:'Cache Demo',season:1,episode:2};
const hash='a'.repeat(40);
const search='<h2 class="entry-title"><a href="/cache-demo/">Cache Demo S01E02</a></h2>';
const detail=`<h1>Cache Demo S01E02</h1><a href="https://imdb.com/title/tt1234567">IMDb</a><div class="entry-content"><p>Áudio: Português</p><a href="magnet:?xt=urn:btih:${hash}&dn=Cache.Demo.S01E02.DUAL.1080p">Download</a></div>`;
const reply:typeof fetch=async input=>new Response(new URL(String(input)).search?search:detail);
async function setup(){const dir=await mkdtemp(join(tmpdir(),'atlas-native-integration-'));directories.push(dir);network.fetch.mockImplementation(reply);return{dir,cache:await NativeDiscoveryCache.open(dir)};}
async function run(cache:NativeDiscoveryStore,shared=false){const trace=newTrace();const out=await traces.run(trace,()=>createCustomProvider(['comando'],undefined,shared,10000,cache).search(q,AbortSignal.timeout(10000)));return{trace,out};}
const stats=()=>({available:true,hits:0,misses:0,writes:0,entries:0});

describe('índice público no caminho real do provedor',()=>{
 it('revalidação ignora caches e vazio saudável invalida descoberta, falha transitória preserva',async()=>{
  const {cache}=await setup(),query={...q,aka:['Cache Demo Alternative']};expect(await createCustomProvider(['comando'],undefined,false,10000,cache).search(query,AbortSignal.timeout(10000))).toHaveLength(1);await cache.flush();
  network.fetch.mockImplementation(async()=>new Response('unavailable',{status:503}));await createCustomProvider(['comando'],undefined,true,10000,cache,true).search(query,AbortSignal.timeout(10000));await cache.flush();expect(await cache.get((await import('../src/providers/sites.js')).SITES.comando,query,'http')).toBeDefined();
  // Respect the production recovery pause rather than resetting it for the test.
  await new Promise(done=>setTimeout(done,1100));
  network.fetch.mockImplementation(async()=>new Response('<main class="no-results">Nenhum resultado</main>'));const trace=newTrace();const out=await traces.run(trace,()=>createCustomProvider(['comando'],undefined,true,10000,cache,true).search(query,AbortSignal.timeout(10000)));expect(out).toEqual([]);expect(trace.sources[0]).toMatchObject({ok:true,code:'EMPTY',coverage:'complete'});await cache.flush();expect(await cache.get((await import('../src/providers/sites.js')).SITES.comando,query,'http')).toBeUndefined();
 });
 it('reinício do armazenamento recupera candidatos sem repetir HTTP, preservando data',async()=>{
  const {cache,dir}=await setup();const first=await run(cache);expect(first.out).toHaveLength(1);expect(network.fetch).toHaveBeenCalledTimes(2);await cache.flush();expect(cache.stats().writes).toBe(1);
  const reopened=await NativeDiscoveryCache.open(dir);const next=await run(reopened);expect(next.out).toHaveLength(1);expect(network.fetch).toHaveBeenCalledTimes(2);expect(next.out[0]?.languages).toContain('Portuguese');expect(next.trace.sources[0]).toMatchObject({origin:'cache',cacheStorage:'disk',requests:0,observedAt:first.trace.sources[0]?.observedAt});
 });
 it('acerto em disco aquece memória com o mesmo vencimento',async()=>{
  const {cache}=await setup();await run(cache);await cache.flush();const disk=await run(cache,true);const memory=await run(cache,true);expect(disk.trace.sources[0]?.cacheStorage).toBe('disk');expect(memory.trace.sources[0]?.cacheStorage).toBe('memory');expect(memory.trace.sources[0]?.observedAt).toBe(disk.trace.sources[0]?.observedAt);expect(network.fetch).toHaveBeenCalledTimes(2);
 });
 it('armazenamento lento ou com falha não impede descoberta normal',async()=>{
  await setup();let bounded:AbortSignal|undefined;
  const slow:NativeDiscoveryStore={get:async(_site,_query,_mode,signal)=>{bounded=signal;return new Promise(()=>{});},put:vi.fn(async()=>{}),flush:async()=>{},stats};
  expect((await run(slow)).out).toHaveLength(1);expect(bounded?.aborted).toBe(true);
  const broken:NativeDiscoveryStore={...slow,get:async()=>{throw new Error('private I/O detail');}};expect((await run(broken)).out).toHaveLength(1);expect(network.fetch).toHaveBeenCalledTimes(4);
 });
 it('cancelamento durante disco não inicia HTTP depois do cancelamento',async()=>{
  await setup();const controller=new AbortController(),trace=newTrace();const store:NativeDiscoveryStore={get:async()=>new Promise(()=>{}),put:async()=>{},flush:async()=>{},stats};const pending=traces.run(trace,()=>createCustomProvider(['comando'],undefined,false,10000,store).search(q,controller.signal));controller.abort();expect(await pending).toEqual([]);expect(network.fetch).not.toHaveBeenCalled();expect(trace.sources[0]?.code).toBe('CANCELLED');
 });
 it('vazio e layout desconhecido não viram observações positivas persistidas',async()=>{
  const {cache,dir}=await setup();network.fetch.mockImplementation(async()=>new Response('<main class="no-results">Nenhum resultado</main>'));expect((await run(cache)).out).toEqual([]);await cache.flush();expect(cache.stats().writes).toBe(0);
  network.fetch.mockImplementation(async()=>new Response('<main>Layout diferente</main>'));expect((await run(cache)).out).toEqual([]);await cache.flush();expect((await readdir(dir)).filter(name=>name.endsWith('.json'))).toEqual([]);
 });
 it('transporte injetado não compartilha índice público automaticamente',async()=>{
  const {cache,dir}=await setup();const get=vi.spyOn(cache,'get'),put=vi.spyOn(cache,'put');const custom=vi.fn(reply);const out=await createCustomProvider(['comando'],custom,false,10000,cache).search(q,AbortSignal.timeout(10000));expect(out).toHaveLength(1);expect(custom).toHaveBeenCalledTimes(2);expect(get).not.toHaveBeenCalled();expect(put).not.toHaveBeenCalled();expect(await readdir(dir)).toEqual([]);
 });
 it('processo Node independente recupera o provedor do disco com rede proibida no processo de teste',async()=>{
  const {cache,dir}=await setup();expect((await run(cache)).out).toHaveLength(1);await cache.flush();
  const moduleUrl=(name:string)=>pathToFileURL(resolve('src',name)).href;
  const code=`let network=0;globalThis.fetch=async()=>{network++;throw new Error('Network disabled in restart fixture');};const {NativeDiscoveryCache}=await import(${JSON.stringify(moduleUrl('native-cache.ts'))});const {createCustomProvider}=await import(${JSON.stringify(moduleUrl('providers/custom.ts'))});const {newTrace,traces}=await import(${JSON.stringify(moduleUrl('trace.ts'))});const cache=await NativeDiscoveryCache.open(${JSON.stringify(dir)});const trace=newTrace();const out=await traces.run(trace,()=>createCustomProvider(['comando'],undefined,false,2000,cache).search(${JSON.stringify(q)},AbortSignal.timeout(3000)));console.log(JSON.stringify({found:out.length,network,storage:trace.sources[0]?.cacheStorage}));`;
  const output=execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',code],{cwd:process.cwd(),encoding:'utf8',timeout:8000});expect(JSON.parse(output.trim())).toEqual({found:1,network:0,storage:'disk'});
 },15000);
 it('leitor de navegador injetado não ganha acesso ao índice público',async()=>{
  const {cache}=await setup();const get=vi.spyOn(cache,'get'),put=vi.spyOn(cache,'put');
  const reader=createBluDVBrowserFetch({read:async()=>({body:'<main class="no-results">Nenhum resultado</main>',status:200,url:'https://bludvfilmes2.xyz/'})});
  try{await createCustomProvider(['bludv'],reader.fetch,false,10000,cache).search(q,AbortSignal.timeout(10000));expect(get).not.toHaveBeenCalled();expect(put).not.toHaveBeenCalled();}finally{await reader.close();}
 });
});
