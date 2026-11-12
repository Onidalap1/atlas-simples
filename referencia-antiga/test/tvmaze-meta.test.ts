import {beforeEach,describe,it,expect,vi} from 'vitest';
import {TvmazeMetadata} from '../src/tvmaze-meta.js';
import {resolveMeta,clearMetaCache} from '../src/meta.js';
import {classifyStream} from '../src/media-classification.js';
import type {StreamQuery} from '../src/types.js';
import {newTrace,traces} from '../src/trace.js';

const q:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:1:2',season:1,episode:2};
const show={id:42,name:'River of Glass',externals:{imdb:q.id},premiered:'2026-01-01',network:{country:{code:'KR'}},language:'Korean',genres:['Drama']};
const aliases=[{name:'Rio de Vidro',country:{code:'BR'}},{name:'유리 강',country:{code:'KR'}}];
function transport(){return vi.fn<typeof fetch>(async input=>{
 const url=new URL(String(input));
 if(url.hostname!=='api.tvmaze.com')return new Response('',{status:503});
 if(url.pathname==='/lookup/shows')return new Response(null,{status:301,headers:{location:'/shows/42'}});
 return Response.json(url.pathname.endsWith('/akas')?aliases:show);
});}
beforeEach(()=>clearMetaCache());

describe('fallback exato de catálogo, sem conta ou inferência de faixa',()=>{
 it('recupera título/aliases por IMDb exato, mantém coordenadas e proveniência sem inventar português ou catálogo',async()=>{
  const f=transport(),trace=newTrace(),statuses:Record<string,string>={};const result=await traces.run(trace,()=>resolveMeta(q,{fetch:f,onStatus:(service,state)=>{statuses[service]=state;}}));
  expect(result).toMatchObject({title:show.name,id:q.id,season:1,episode:2,workMedia:{source:'tvmaze',category:'kdrama',countries:['KR'],originalLanguages:['Korean']}});
  expect(result.titlePt).toBeUndefined();expect(result.seriesCatalog).toBeUndefined();expect(result.aliases).toContainEqual({name:'Rio de Vidro',role:'alternative',source:'tvmaze',country:'BR'});expect(result.episodeMapping?.status).not.toBe('verified');
  const classified=classifyStream({provider:'Fixture',name:'River.of.Glass.S01E02.mkv'},result);expect(classified.languages??[]).toEqual([]);expect(classified.subtitleLanguages??[]).toEqual([]);
  expect(statuses.tvmaze).toBe('ok');expect(trace.names.some(n=>n.source==='tvmaze')).toBe(true);expect(f.mock.calls.filter(([url])=>String(url).includes('tvmaze'))).toHaveLength(3);
 });
 it('fluxo Cinemeta saudável e título fornecido não fazem consulta extra',async()=>{
  const f=transport();f.mockImplementation(async()=>Response.json({meta:{name:show.name,id:q.id,genres:['Drama'],country:'South Korea'}}));
  await resolveMeta(q,{fetch:f});expect(f.mock.calls.some(([url])=>String(url).includes('tvmaze'))).toBe(false);
  clearMetaCache();f.mockClear().mockImplementation(async()=>new Response('',{status:503}));await resolveMeta({...q,title:'Public title supplied'},{fetch:f});expect(f.mock.calls.some(([url])=>String(url).includes('tvmaze'))).toBe(false);
 });
 it('título TMDB disponível prevalece sem fallback; filme/Kitsu não usam lookup de séries',async()=>{
  const f=transport();f.mockImplementation(async input=>String(input).includes('/find/')?Response.json({tv_results:[{id:99,name:show.name,original_name:'Original Title',first_air_date:'2026-01-01'}]}):new Response('',{status:503}));
  expect((await resolveMeta(q,{fetch:f,tmdbKey:'synthetic-key'})).titlePt).toBe(show.name);expect(f.mock.calls.some(([url])=>String(url).includes('tvmaze'))).toBe(false);
  clearMetaCache();f.mockClear();await resolveMeta({...q,type:'movie'},{fetch:f});await resolveMeta({...q,type:'anime',idKind:'kitsu',id:'1234'},{fetch:f});expect(f.mock.calls.some(([url])=>String(url).includes('tvmaze'))).toBe(false);
 });
 it.each([{externals:{imdb:'tt9999999'}},{externals:{}},{id:0},{name:''},{name:'Invalid\nTitle'},{premiered:'2025-01-01'}])('não aceita identidade inválida/contraditória: %j',async change=>{
  const f=vi.fn<typeof fetch>(async()=>Response.json({...show,...change}));expect((await new TvmazeMetadata(f).resolve({...q,year:2026})).state).toBe('identity-mismatch');expect(f).toHaveBeenCalledTimes(1);
 });
 it.each(['https://evil.example/shows/42','http://api.tvmaze.com/shows/42','/people/42','/shows/42?token=synthetic','/shows/42#anchor'])('não segue redirecionamento incompatível: %s',async location=>{
  const f=vi.fn<typeof fetch>(async()=>new Response(null,{status:301,headers:{location}}));expect((await new TvmazeMetadata(f).resolve(q)).state).toBe('redirect-blocked');expect(f).toHaveBeenCalledTimes(1);
 });
 it('JSON inválido, corpo grande e indisponibilidade são falhas seguras',async()=>{
  for(const [response,state]of [[new Response('{broken'),'parse-error'],[new Response('x'.repeat(512*1024+1)),'too-large'],[new Response('',{status:404}),'http_404']]as const){
   const result=await new TvmazeMetadata(async()=>response).resolve(q);expect(result.state).toBe(state);expect(result.meta).toBeUndefined();
  }
  const f=vi.fn<typeof fetch>(async()=>new Response('',{status:503}));expect((await resolveMeta(q,{fetch:f})).title).toBeUndefined();
 });
 it('falha de aliases conserva o título verificado e país não vira tradução nem áudio',async()=>{
  const f=vi.fn<typeof fetch>(async input=>String(input).endsWith('/akas')?new Response('',{status:404}):Response.json(show));const result=await new TvmazeMetadata(f).resolve(q);expect(result.state).toBe('partial');expect(result.meta?.title).toBe(show.name);expect(result.meta?.aliases).toEqual([{name:show.name,role:'base',source:'tvmaze'}]);
 });
 it('429 impõe pausa sem retries e retoma após Retry-After',async()=>{
  let now=1000;const f=vi.fn<typeof fetch>(async input=>String(input).endsWith('/akas')?Response.json([]):Response.json(show));f.mockResolvedValueOnce(new Response('',{status:429,headers:{'Retry-After':'60'}}));
  const client=new TvmazeMetadata(f,()=>now);expect((await client.resolve(q)).state).toBe('rate-limited');expect((await client.resolve(q)).state).toBe('rate-limited');expect(f).toHaveBeenCalledTimes(1);now+=60001;expect((await client.resolve(q)).state).toBe('ok');expect(f).toHaveBeenCalledTimes(3);
 });
 it('compartilha consulta equivalente, limita quatro identidades e não mistura consumidores',async()=>{
  let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});const f=vi.fn<typeof fetch>(async input=>{const url=new URL(String(input));if(url.pathname.endsWith('/akas'))return Response.json([]);await wait;return Response.json({...show,externals:{imdb:url.searchParams.get('imdb')}});});
  const client=new TvmazeMetadata(f);const first=client.resolve(q),same=client.resolve(q);const others=[1,2,3].map(n=>client.resolve({...q,id:'tt123456'+n}));expect((await client.resolve({...q,id:'tt7654321'})).state).toBe('busy');release();const [a,b,...rest]=await Promise.all([first,same,...others]);expect(rest.every(item=>item.state==='ok')).toBe(true);a.meta!.title='Changed outside';expect(b.meta!.title).toBe(show.name);expect(f).toHaveBeenCalledTimes(8);
 });
 it('prazo encerra transporte pendente, libera admissão e não expõe erro bruto',async()=>{
  let bounded:AbortSignal|undefined;const f=vi.fn<typeof fetch>(async(_input,init)=>{bounded=init?.signal??undefined;return new Promise(()=>{});});const client=new TvmazeMetadata(f,Date.now,20);expect(await client.resolve(q)).toEqual({state:'timeout'});expect(bounded?.aborted).toBe(true);f.mockImplementation(async()=>new Response('',{status:404}));expect((await client.resolve(q)).state).toBe('http_404');
 });
 it('orçamento de 18 acessos em dez segundos limita rajada mesmo com respostas rápidas',async()=>{
  let now=1000;const f=vi.fn<typeof fetch>(async input=>{const url=new URL(String(input));return Response.json(url.pathname.endsWith('/akas')?[]:{...show,externals:{imdb:url.searchParams.get('imdb')}});});const client=new TvmazeMetadata(f,()=>now);
  for(let index=0;index<9;index++)expect((await client.resolve({...q,id:'tt333333'+index})).state).toBe('ok');
  expect((await client.resolve(q)).state).toBe('busy');expect(f).toHaveBeenCalledTimes(18);now+=10001;expect((await client.resolve(q)).state).toBe('ok');expect(f).toHaveBeenCalledTimes(20);
 });
 it('prazo cancela também corpo que parou após os cabeçalhos',async()=>{
  let cancelled=false;const body=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(Buffer.from('{'));},cancel(){cancelled=true;}});const client=new TvmazeMetadata(async()=>new Response(body),Date.now,20);expect(await client.resolve(q)).toEqual({state:'timeout'});expect(cancelled).toBe(true);
 });
});
