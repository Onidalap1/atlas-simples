import {afterEach,describe,it,expect,vi} from 'vitest';
import type {AddressInfo} from 'node:net';
import {handleStream,type HandlerDeps,type SearchDiagnostic} from '../src/handler.js';
import {createApp} from '../src/server.js';
import {NativeIndexWarmup} from '../src/native-warmup.js';
import type {NativeDiscoveryStore} from '../src/native-cache.js';
import {readIndexedNative} from '../src/providers/custom.js';
import {encodeConfig,normalizeConfig} from '../src/config.js';
import type {Stream,StreamQuery} from '../src/types.js';
import {streamDecision} from '../src/trace.js';

const network=vi.hoisted(()=>({fetch:vi.fn<typeof fetch>()}));
vi.mock('../src/source-network.js',()=>({sourceFetch:network.fetch}));
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:1:2',title:'Fixture Story',season:1,episode:2};
const hash='a'.repeat(40);
const originalObservation=Date.now()-1000;
const candidate=():Stream=>({provider:'Comando',name:'Fixture.Story.S01E02.PT-BR',magnet:'magnet:?xt=urn:btih:'+hash,extra:{infoHash:hash},display:{release:'Fixture.Story.S01E02.PT-BR'},languages:['Portuguese (Brazil)'],mediaHints:[{kind:'audio',language:'Portuguese (Brazil)',provider:'Comando',source:'page-label'}]});
const managers:NativeIndexWarmup[]=[];
const manager=()=>{const value=new NativeIndexWarmup();managers.push(value);return value;};
function store(streams=[candidate()]):NativeDiscoveryStore{return{get:vi.fn(async site=>site.id==='comando'?{streams:structuredClone(streams),observedAt:originalObservation,until:Date.now()+100000}:undefined),put:vi.fn(async()=>{}),flush:async()=>{},stats:()=>({available:true,hits:0,misses:0,writes:0,entries:0})};}
const config=(patch:Record<string,unknown>={})=>encodeConfig(normalizeConfig({sites:['comando'],cp:'portuguese-with-asian-subtitles',...patch}));
const reports:SearchDiagnostic[]=[];
const deps=(cache=store()):HandlerDeps=>({providers:[],resolve:async()=>q,nativeCache:cache,nativeWarmup:manager(),onSearch:r=>reports.push(structuredClone(r))});
afterEach(async()=>{const pending=managers.splice(0);for(const item of pending)item.close();await Promise.all(pending.map(item=>item.drain()));reports.length=0;vi.clearAllMocks();});
const empty=async()=>new Response('<main class="no-results">Nenhum resultado</main>');

describe('resposta antecipada somente com índice elegível e opções válidas',()=>{
 it('observação antiga responde primeiro e revalida em grupo independente',async()=>{
  let release!:()=>void;const pending=new Promise<void>(done=>{release=done;});network.fetch.mockImplementation(async()=>{await pending;return empty();});
  const cache=store();cache.get=vi.fn(async()=>({streams:[candidate()],observedAt:Date.now()-7*60*60*1000,until:Date.now()+100000}));const d=deps(cache);const result=await handleStream(config(),'series',q.rawId,d);expect(result.streams).toHaveLength(1);expect(reports.at(-1)).toMatchObject({responseMode:'indexed',revalidatingSources:['comando'],backgroundRevalidation:'started'});release();await d.nativeWarmup!.drain();
 });
 it('responde sem esperar a fonte ausente, preservando data e isolando diagnóstico do background',async()=>{
  let release!:()=>void;const wait=new Promise<void>(done=>{release=done;});network.fetch.mockImplementation(async()=>{await wait;return empty();});
  const d=deps(),result=await handleStream(config({sites:['comando','redetorrents']}),'series',q.rawId,d);
  expect(result.streams).toHaveLength(1);const final=reports.at(-1)!;expect(final).toMatchObject({state:'complete',responseMode:'indexed',deferredSources:['redetorrents'],backgroundDiscovery:'started'});
  expect(final.sourceStatuses?.[0]).toMatchObject({id:'comando',origin:'cache',observedAt:new Date(originalObservation).toISOString(),requests:0});const snapshot=JSON.stringify(final.trace);
  await vi.waitFor(()=>expect(network.fetch).toHaveBeenCalled());release();await d.nativeWarmup!.drain();expect(JSON.stringify(reports.at(-1)?.trace)).toBe(snapshot);
 });
 it('índice sem português não encerra a busca; fluxo completo permanece disponível',async()=>{
  network.fetch.mockImplementation(empty);const english=candidate();english.languages=['English'];english.mediaHints=[{kind:'audio',language:'English',provider:'Comando',source:'page-label'}];english.name='Fixture.Story.S01E02.ENG';english.display!.release=english.name;
  const cache=store([english]);const result=await handleStream(config(),'series',q.rawId,deps(cache));expect(result.streams).toHaveLength(0);expect(cache.get).toHaveBeenCalled();expect(reports.at(-1)?.responseMode).toBe('full');
 });
 it('pacote sem arquivo selecionado não encerra busca; erro no prepare do índice também cai no fluxo completo',async()=>{
  network.fetch.mockImplementation(empty);const pack={...candidate(),seasonPack:true};expect((await handleStream(config(),'series',q.rawId,deps(store([pack])))).streams).toHaveLength(0);expect(reports.at(-1)?.responseMode).toBe('full');
  const d=deps();d.prepareStreams=vi.fn().mockRejectedValueOnce(Error('synthetic availability failure')).mockResolvedValue([]);await handleStream(config(),'series',q.rawId,d);expect(reports.at(-1)?.state).toBe('complete');expect(reports.at(-1)?.responseMode).toBe('full');
 });
 it('preserva fontes externas, HTTP e conta na resposta rápida em vez de omiti-las',async()=>{
  network.fetch.mockImplementation(empty);
  const external=vi.fn(async()=>{const stream={...candidate(),provider:'external',url:'https://synthetic.test/direct',magnet:undefined,extra:{}};streamDecision(stream,'identity','PROVIDER_IDENTITY','accepted');return[stream];});const result=await handleStream(config(),'series',q.rawId,{...deps(),providers:[{id:'external',search:external}]});expect(external).toHaveBeenCalled();expect(result.streams.some(s=>s.url==='https://synthetic.test/direct')).toBe(true);expect(reports.at(-1)?.responseMode).toBe('indexed');const candidates=reports.at(-1)!.trace!.candidates;expect(new Set(candidates.map(c=>c.id)).size).toBe(candidates.length);
  const account=vi.fn(async()=>[]);await handleStream(config(),'series',q.rawId,{...deps(),telegramAccountSearch:account});expect(account).toHaveBeenCalled();expect(reports.at(-1)?.responseMode).toBe('indexed');
  const http=vi.fn(async()=>[]);await handleStream(config({hs:['thenkiri']}),'series',q.rawId,{...deps(),thenkiri:{search:http,resolve:vi.fn()}});expect(http).toHaveBeenCalled();expect(reports.at(-1)?.responseMode).toBe('indexed');
 });
 it('respeita fontes excluídas e o opt-out, sem transformar leitor injetado em índice público',async()=>{
  network.fetch.mockImplementation(empty);const cache=store(),d=deps(cache);await handleStream(config({sites:['comando','redetorrents'],p:['redetorrents']}),'series',q.rawId,d);expect(reports.at(-1)).toMatchObject({responseMode:'indexed',deferredSources:[]});expect(cache.get).toHaveBeenCalledTimes(1);
  await handleStream(config(),'series',q.rawId,{...deps(),indexFirst:false});expect(reports.at(-1)?.responseMode).toBe('full');
  const injected=vi.fn(empty),privateStore=store();expect(await readIndexedNative(['comando'],q,privateStore,injected)).toEqual({streams:[],hits:[]});expect(privateStore.get).not.toHaveBeenCalled();expect(injected).not.toHaveBeenCalled();
 });
 it('cache lento tem orçamento e miss não inicia rede pelo probe',async()=>{
  const cache=store();cache.get=async()=>new Promise(()=>{});expect(await readIndexedNative(['comando'],q,cache)).toEqual({streams:[],hits:[]});expect(network.fetch).not.toHaveBeenCalled();
 });
 it('servidor revalida TorBox e episódio antes da resposta rápida e diagnose mantém fluxo completo',async()=>{
  network.fetch.mockImplementation(empty);const pack={...candidate(),seasonPack:true,requiresFileSelection:true};const inspect=vi.fn(async()=>new Map([[hash,{cached:true,files:[{name:'Fixture.Story.S01E02.PT-BR.mkv',size:12345}]}]])),resolve=vi.fn(async()=> 'https://synthetic.test/video');
  const app=createApp({...deps(store([pack])),onSearch:undefined},{torbox:{inspect,resolve}});await new Promise<void>(done=>app.listen(0,'127.0.0.1',done));const base='http://127.0.0.1:'+(app.address()as AddressInfo).port,segment=config();
  try{const response=await fetch(`${base}/${segment}/stream/series/${q.rawId}.json`),body=await response.json();expect(response.status).toBe(200);expect(body.streams).toHaveLength(1);expect(body.streams[0].url).toBeTruthy();expect(inspect).toHaveBeenCalledWith([hash]);expect(resolve).not.toHaveBeenCalled();const health=await(await fetch(`${base}/${segment}/health`)).json();expect(health.lastSearch).toMatchObject({responseMode:'indexed',returned:1});expect(health.lastSearch.trace.decisions.some((v:{code:string})=>v.code==='DELIVERED')).toBe(true);
   const diagnostic=await(await fetch(`${base}/${segment}/diagnose/series/${q.rawId}.json`)).json();expect(diagnostic.report.responseMode).toBe('full');expect(resolve).not.toHaveBeenCalled();
  }finally{app.closeAllConnections();await new Promise<void>(done=>app.close(()=>done()));}
 });
});

describe('coleta pública em segundo plano limitada',()=>{
 it('revalidação repetida respeita pausa de cinco minutos mesmo depois do grupo terminar',async()=>{
  network.fetch.mockImplementation(empty);const warm=manager(),options={cache:store([]),forceRefresh:true,timeoutMs:1000};expect(warm.schedule(['comando'],q,options)).toBe('started');await warm.drain();const calls=network.fetch.mock.calls.length;expect(warm.schedule(['comando'],q,options)).toBe('cooldown');expect(network.fetch).toHaveBeenCalledTimes(calls);
 });
 it('compartilha grupo equivalente, limita dois grupos e fecha sem chamadas de conta',async()=>{
  network.fetch.mockImplementation(async(_input,init)=>new Promise((_resolve,reject)=>{const signal=init?.signal;signal?.addEventListener('abort',()=>reject(signal.reason),{once:true});if(signal?.aborted)reject(signal.reason);}));
  const warm=manager(),cache=store([]),options={cache,timeoutMs:1000};
  expect(warm.schedule(['comando'],q,options)).toBe('started');expect(warm.schedule(['comando'],q,options)).toBe('shared');expect(warm.schedule(['comando'],{...q,episode:3},options)).toBe('started');expect(warm.schedule(['comando'],{...q,episode:4},options)).toBe('busy');expect(warm.stats().active).toBe(2);
  warm.close();await warm.drain();expect(warm.stats()).toEqual({active:0,closed:true});expect(warm.schedule(['comando'],q,options)).toBe('busy');
 });
});
