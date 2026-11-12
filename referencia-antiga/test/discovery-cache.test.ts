import {describe,it,expect,vi} from 'vitest';
import {createCustomProvider} from '../src/providers/custom.js';
import {traces,newTrace} from '../src/trace.js';
import {searchSite,SITES} from '../src/providers/sites.js';
import type {StreamQuery} from '../src/types.js';
const q:StreamQuery={type:'movie',idKind:'imdb',id:'tt5678910',rawId:'tt5678910',title:'Demo',year:2020};
const post='<h1>Demo Torrent (2020)</h1><a href="magnet:?xt=urn:btih:'+ 'b'.repeat(40)+'&dn=Demo.2020.1080p">Download</a>';
describe('cache de descoberta e consumidores',()=>{
 it('compartilha descoberta, cancelamento individual e reaproveita sem misturar trace',async()=>{
 let release!:()=>void;const gate=new Promise<void>(r=>release=r);let began!:()=>void;const started=new Promise<void>(r=>began=r);
 const f=vi.fn(async(input:string|URL|Request)=>{if(String(input).includes('index.php')){began();await gate;return new Response('<a class="cover-link" href="https://redestorrents.com/demo/" title="Demo">Demo</a>');}return new Response(post);});
 const provider=createCustomProvider(['redetorrents'],f as typeof fetch,true);const aborted=new AbortController();const t1=newTrace(),t2=newTrace();
 const a=traces.run(t1,()=>provider.search(q,aborted.signal));const b=traces.run(t2,()=>provider.search(q,AbortSignal.timeout(2000)));await started;aborted.abort();release();
 expect(await a).toEqual([]);expect(await b).toHaveLength(1);expect(f).toHaveBeenCalledTimes(2);expect(t1.sources[0]?.code).toBe('CANCELLED');expect(t2.sources[0]?.id).toBe('redetorrents');
 const result=await provider.search(q,AbortSignal.timeout(2000));expect(result).toHaveLength(1);expect(f).toHaveBeenCalledTimes(2);
 await provider.search({...q,id:'tt5678911',rawId:'tt5678911'},AbortSignal.timeout(2000));expect(f.mock.calls.length).toBeGreaterThan(2);
 });
 it('preserva post valido quando outro post falha e informa busca parcial',async()=>{
 const f:typeof fetch=async input=>String(input).includes('index.php')?new Response('<a class="cover-link" href="https://redestorrents.com/demo/">Demo</a><a class="cover-link" href="https://redestorrents.com/slow/">Demo</a>'):String(input).includes('slow')?new Response('',{status:500}):new Response(post);
 const trace=newTrace();const result=await traces.run(trace,()=>searchSite(SITES.redetorrents,q,AbortSignal.timeout(1000),f));expect(result).toHaveLength(1);expect(trace.sources[0]).toMatchObject({ok:false});expect(trace.sources[0]?.message).toContain('parcial');
 });
 it('nao segue redirect de fonte para origem externa',async()=>{
 const f=vi.fn(async()=>new Response('',{status:302,headers:{location:'http://127.0.0.1/private'}}));expect(await searchSite(SITES.redetorrents,q,AbortSignal.timeout(1000),f as typeof fetch)).toEqual([]);expect(f).toHaveBeenCalledTimes(1);
 });
});

it('intermediario de post diferente nao impede consulta de alias posterior',async()=>{
 const queries:string[]=[];const f:typeof fetch=async input=>{const url=new URL(String(input));if(url.searchParams.has('s')){queries.push(url.searchParams.get('s')!);return new Response('<a class="title" href="https://www.starck-oficial.com/catalog/'+(queries.length===1?'wrong':'right')+'">Demo</a>');}if(url.pathname.endsWith('wrong'))return new Response('<h1>Outro Filme</h1><a data-u="invalido">Abrir</a>');return new Response(post);};
 const result=await searchSite(SITES.starck,{...q,titlePt:'Demo Local',titleOriginal:'Demo'},AbortSignal.timeout(1000),f);expect(queries).toContain('Demo');expect(result).toHaveLength(1);
});
