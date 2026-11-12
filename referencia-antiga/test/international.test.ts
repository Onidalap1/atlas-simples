import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {describe,it,expect,vi} from 'vitest';
import {nyaaPage,knabenPage,indexedStream,indexSearchPlan,type IndexedRelease} from '../src/providers/international.js';
import {searchSite,SITES,SITE_IDS} from '../src/providers/sites.js';
import {createCustomProvider,mergeNative} from '../src/providers/custom.js';
import {planSearch} from '../src/search-plan.js';
import {newTrace,traces,mediaEvidence} from '../src/trace.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {ProfileStore} from '../src/profiles.js';
import {createApp} from '../src/server.js';
import {TorBox} from '../src/torbox.js';
import type {StreamQuery} from '../src/types.js';
const rss=readFileSync(new URL('./fixtures/international/nyaa.xml',import.meta.url),'utf8');
const json=readFileSync(new URL('./fixtures/international/knaben.json',import.meta.url),'utf8');
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt43691353',rawId:'tt43691353:1:4',title:'Overgeared',titleOriginal:'Tempal: Item no Chikara',season:1,episode:4,year:2026};
const royal:StreamQuery={type:'series',idKind:'imdb',id:'tt38828946',rawId:'tt38828946:1:11',title:'My Royal Nemesis',aka:['Wicked World'],season:1,episode:11,year:2026};
const hash='a'.repeat(40);
const row=(title:string,extra:Partial<IndexedRelease>={}):IndexedRelease=>({title,hash,magnet:'magnet:?xt=urn:btih:'+hash,category:'TV / HD',...extra});
const parse=(title:string,query=q)=>indexedStream(row(title),query,'knaben');

describe('Nyaa RSS e Knaben GET, sem executar links retornados',()=>{
 it('lê as estruturas capturadas e somente dados de download, com seeders reais',()=>{
  const n=nyaaPage(rss);expect(n.issues).toEqual([]);expect(n.rows).toHaveLength(4);
  expect(n.rows[0]).toMatchObject({hash,seeders:5,sizeBytes:433586176});
  const k=knabenPage(json);expect(k.issues).toEqual([]);expect(k.rows.length).toBeGreaterThan(0);expect(k.rows[0]?.hash).toBe(hash);
 });
 it('categoria não inglesa do Nyaa não implica idioma português',()=>{
  const n=nyaaPage(rss).rows[0]!;const s=indexedStream(n,q,'nyaa');expect(s).toBeDefined();expect(s?.languages).toEqual(['Korean']);expect(s?.subtitleLanguages||[]).toEqual([]);expect(s?.seeders).toBe(5);
 });
 it('lista multilíngue só indica legendas; áudio explícito permanece separado',()=>{
  const s=parse('Overgeared S01E04 [Korean Dub] [Multiple Subtitle] [ENG] [POR-BR]');
  expect(s?.languages).toEqual(['Korean']);expect(s?.subtitleLanguages).toEqual(['ENG','POR-BR']);
  expect(parse('Overgeared S01E04 [MULTISUB]')?.languages).toEqual([]);
 });
 it('áudio extraído do nome não vira campo declarado pelo provedor no diagnóstico',()=>{
  const trace=newTrace();traces.run(trace,()=>{const s=parse('Overgeared S01E04 [Korean Dub] [Multiple Subtitle] [POR-BR]')!;mediaEvidence(s,Array.isArray(s.extra?.languages));});
  const evidence=trace.candidates.flatMap(c=>c.evidence||[]);
  expect(evidence).toContainEqual(expect.objectContaining({kind:'audio',language:'Korean',source:'release-label',status:'indicated'}));
  expect(evidence.some(e=>e.source==='provider-field')).toBe(false);
 });
 it('aceita série coreana por alias conhecido, sem tradução inventada',()=>{
  expect(parse('Wicked.World.S01E11.1080p.WEB-DL',royal)).toBeDefined();expect(parse('Other.World.S01E11.1080p.WEB-DL',royal)).toBeUndefined();
 });
 it.each(['Younger S05E01 1080p','Someone You S05E01 1080p','You Again S05E01 1080p'])('nome curto não é substring de outra obra: %s',name=>{
  expect(parse(name,{...q,title:'You',titleOriginal:undefined,season:5,episode:1})).toBeUndefined();
 });
 it('título em inglês não é pista de áudio inglês',()=>{
  const s=parse('English.Teacher.S01E04.1080p',{...q,title:'English Teacher',titleOriginal:undefined});expect(s?.languages).toEqual([]);
 });
 it.each(['Overgeared S01E03','Overgeared S02E04','Overgeared Episode04','Overgeared - 04','Overgeared [04]','Overgeared S01 - 04','Overgeared S01 Episode04b','Overgeared S01 04 1080p','Overgeared S01 04v2 1080p','Overgeared S01E04 [05] [1080p]'])('não inventa temporada/ordem nem pacote para %s',name=>expect(parse(name)).toBeUndefined());
 it('números técnicos explícitos não são episódios adicionais',()=>{
  expect(parse('Overgeared S01E04 [2026] [1080p] [H.264] [10bit] [5.1] [12345678]')).toBeDefined();
  expect(parse('Overgeared S01E04 1080p WEB-DL DDP5.1 H.264')).toBeDefined();
 });
 it('pacote explícito e vários episódios exigem seleção de arquivo',()=>{
  expect(parse('Overgeared S01 Complete 1080p')).toMatchObject({seasonPack:true,requiresFileSelection:true});
  expect(parse('Overgeared S01E03-E04 1080p')).toMatchObject({requiresFileSelection:true});
  expect(parse('Overgeared S01 01-12 1080p')).toBeUndefined();
 });
 it.each(['Mushoku Tensei II S01E06','Mushoku Tensei Part 2 S01E06','Mushoku Tensei Cour 2 S01E06'])('continuação não herda alias geral: %s',name=>expect(parse(name,{...q,title:'Mushoku Tensei',titleOriginal:undefined,aka:['Mushoku Tensei II'],episode:6})).toBeUndefined());
 it('Kitsu não recebe temporada 1 automaticamente',()=>expect(parse('Overgeared S01E04',{...q,idKind:'kitsu',id:'1',rawId:'kitsu:1:4',season:undefined})).toBeUndefined());
 it('mapa TMDB pré-existente não transforma bare25 em ordem absoluta',()=>{
  expect(parse('The Apothecary Diaries - 25 [1080p]',{...q,title:'The Apothecary Diaries',titleOriginal:undefined,season:2,episode:1})).toBeUndefined();
 });
 it('filmes sem IMDb exigem título e ano; especiais não se disfarçam de episódio',()=>{
  const movie={...q,type:'movie'as const,title:'A Silent Voice',titleOriginal:undefined,season:undefined,episode:undefined,year:2016};
  expect(indexedStream(row('A Silent Voice 2016 1080p',{category:'Anime - English-translated'}),movie,'nyaa')).toBeDefined();
  expect(indexedStream(row('A Silent Voice 2020 1080p',{category:'Movies'}),movie,'knaben')).toBeUndefined();
  expect(indexedStream(row('A Silent Voice 1080p',{category:'Movies'}),movie,'knaben')).toBeUndefined();
  expect(parse('Overgeared S01E04 Special 1080p')).toBeUndefined();
 });
 it('magnet dn diferente não herda a identidade da linha',()=>{
  expect(indexedStream(row('Overgeared S01E04',{magnetTitle:'Other Show S01E04'}),q,'knaben')).toBeUndefined();
  expect(indexedStream(row('Overgeared S01E04',{magnetTitle:'Overgeared S01E03'}),q,'knaben')).toBeUndefined();
 });
 it('ano explícito de edição da série não ignora conflito, sem confundir ano posterior da temporada',()=>{
  const luther={...q,title:'Luther',titleOriginal:undefined,season:1,episode:2,year:2010};
  expect(parse('Luther.2021.S01E02.1080p',luther)).toBeUndefined();
  expect(parse('Luther [2021] S01E02 1080p',luther)).toBeUndefined();
  expect(parse('Luther (2021) S01E02 1080p',luther)).toBeUndefined();
  expect(parse('Luther.2010.S01E02.1080p',luther)).toBeDefined();
  expect(parse('Luther.S01E02.2021.1080p',luther)).toBeDefined();
 });
 it('magnet com BTIH contraditório ou inválido é recusado; repetição equivalente e BTMH são permitidos',()=>{
  const release={title:'Overgeared S01E04',hash,category:'TV'};
  const magnet='magnet:?xt=urn:btih:'+hash;
  for(const extra of ['&xt=urn:btih:'+'b'.repeat(40),'&xt=urn:btih:invalid'])expect(knabenPage(JSON.stringify({hits:[{...release,magnetUrl:magnet+extra}]})).issues).toEqual(['PARSE_ERROR']);
  const equivalent='VKVKVKVKVKVKVKVKVKVKVKVKVKVKVKVK';
  expect(knabenPage(JSON.stringify({hits:[{...release,magnetUrl:magnet+'&xt=urn:btih:'+equivalent+'&xt=urn:btmh:1220'+'b'.repeat(64)}]})).issues).toEqual([]);
 });
 it.each(['{}','{"error":"maintenance"}','{"hits":{}}','bad json','{"hits":[],"error":"rate"}'])('API inválida não é vazia: %s',raw=>expect(knabenPage(raw).issues).toEqual(['PARSE_ERROR']));
 it('respostas vazias comprovadas e layout trocado são distintos',()=>{
  expect(knabenPage('{"hits":[],"total":0}')).toMatchObject({rows:[],issues:[]});
  expect(knabenPage('{"hits":[],"total":10}').issues).toContain('LAYOUT_UNRECOGNIZED');
  expect(nyaaPage('<html>maintenance</html>').issues).toEqual(['LAYOUT_UNRECOGNIZED']);
  expect(nyaaPage('<rss><channel><title>Nyaa</title><link>https://nyaa.si/</link></channel></rss>').issues).toEqual([]);
 });
 it('hash contraditório ou inválido recusa só a linha defeituosa',()=>{
  const good={title:'Overgeared S01E04',hash,category:'TV'};
  const data=knabenPage(JSON.stringify({hits:[good,{...good,magnetUrl:'magnet:?xt=urn:btih:'+'b'.repeat(40)},{...good,hash:'bad'}]}));
  expect(data.rows).toHaveLength(1);expect(data.issues).toEqual(['PARSE_ERROR','PARSE_ERROR']);
 });
 it('seeders e tamanho ausentes são desconhecidos; origem não vira URL para consulta',()=>{
  const data=knabenPage(JSON.stringify({hits:[{title:'Overgeared S01E04',hash,details:'https://outside.test/ad',link:'https://outside.test/file.torrent'}]}));
  const s=indexedStream(data.rows[0]!,q,'knaben');expect(s?.seeders).toBeUndefined();expect(s?.sizeBytes).toBeUndefined();expect(s?.requiresFileSelection).toBe(true);
 });
 it('metadados de cache do indexador não são cache TorBox ou fileIdx',()=>{
  const data=knabenPage(JSON.stringify({hits:[{title:'Overgeared S01E04',hash,category:'TV',cached:true,verified:true,id:7,liveSeeders:0,seeders:99}]}));const s=indexedStream(data.rows[0]!,q,'knaben');expect(s?.seeders).toBe(0);expect(s?.extra?.fileIdx).toBeUndefined();expect(s?.display?.torbox).toBeUndefined();
 });
 it('seleção internacional mantém nomes e contexto universal para título curto',()=>{
  const p=planSearch({...q,title:'You',titleOriginal:undefined,season:5,episode:1},'knaben',{audience:'international'});expect(p.some(t=>t.term==='You S05E01')).toBe(true);expect(p.some(t=>t.term==='You')).toBe(true);expect(p.some(t=>t.term.includes('temporada'))).toBe(false);
 });
 it('plano dos índices limita consultas, preserva nomes Unicode e coordenadas, com alternativa simples para pacotes',()=>{
  const request={...q,titleOriginal:'テムパル',aka:['Tempal','Overgeared!','Other Alias','Another Alias']};
  const snapshot=JSON.stringify(request);const p=indexSearchPlan(request,'nyaa');
  expect(p.length).toBeLessThanOrEqual(5);expect(p.at(-1)?.reason).toBe('plain-fallback');
  expect(p.slice(0,-1).every(t=>t.term.endsWith(' S01E04'))).toBe(true);
  expect(p.some(t=>t.name==='テムパル')).toBe(true);expect(new Set(p.slice(0,-1).map(t=>t.term)).size).toBe(p.length-1);
  expect(JSON.stringify(request)).toBe(snapshot);
 });
 it('magnet exagerado invalida apenas sua linha, sem descartar resposta parcial',()=>{
  const good={title:'Overgeared S01E04',hash,category:'TV'};
  const result=knabenPage(JSON.stringify({hits:[good,{...good,magnetUrl:'magnet:?xt=urn:btih:'+hash+'&dn='+'x'.repeat(17000)}]}));
  expect(result.rows).toHaveLength(1);expect(result.issues).toEqual(['PARSE_ERROR']);
 });
 it.each(['nyaa','knaben']as const)('%s consulta apenas o endpoint público e compartilha infraestrutura',async id=>{
  const f=vi.fn(async(input:string|URL|Request)=>{const u=new URL(String(input));expect(u.origin).toBe(SITES[id].baseUrl);expect(u.searchParams.get('q')).toBeTruthy();expect(u.href).not.toContain('.torrent');return new Response(id==='nyaa'?rss:json);});
  const t=newTrace();const request=id==='nyaa'?q:royal;const result=await traces.run(t,()=>searchSite(SITES[id],request,AbortSignal.timeout(2000),f));expect(result.length).toBeGreaterThan(0);expect(t.sources[0]?.id).toBe(id);expect(f.mock.calls.length).toBeLessThanOrEqual(5);
 });
 it.each([403,429])('HTTP%s interrompe os dois adaptadores sem repetir durante recuperação',async status=>{
  for(const id of ['nyaa','knaben']as const){const f=vi.fn(async()=>new Response('',{status,headers:{'Retry-After':'3600'}}));const t=newTrace();await traces.run(t,()=>searchSite(SITES[id],q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);const next=newTrace();await traces.run(next,()=>searchSite(SITES[id],q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);expect(next.sources[0]?.code).toBe('RECOVERING');}
 });
 it('um alias com erro posterior preserva os candidatos já encontrados',async()=>{
  let calls=0;const t=newTrace();const out=await traces.run(t,()=>searchSite(SITES.nyaa,q,AbortSignal.timeout(2000),async()=>++calls===1?new Response(rss):new Response('',{status:503})));
  expect(out.length).toBeGreaterThan(0);expect(t.sources[0]).toMatchObject({coverage:'partial',code:'HTTP_ERROR'});
 });
 it('fontes deduplicam por hash e preservam procedência, sem tocar seleção antiga',()=>{
  const n=parse('Overgeared S01E04')!,k=indexedStream(row('Overgeared S01E04'),q,'nyaa')!;expect(mergeNative([n,k])[0]?.provenance).toEqual(['Knaben','Nyaa']);
  expect(decodeConfig(encodeConfig(normalizeConfig({sites:['nyaa','knaben'],sitesOnly:true}))).torrentSites).toEqual(['nyaa','knaben']);
  expect(normalizeConfig({sites:['redetorrents'],sitesOnly:true}).torrentSites).toEqual(['redetorrents']);expect(SITE_IDS).toContain('knaben');
 });
});

it('configuração HTTP oferece as duas opções sem ativar perfil antigo, preservando link e chaves',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'atlas-index-'));const store=await ProfileStore.open(join(dir,'profiles.json'));
 const id=await store.save({config:normalizeConfig({sites:['redetorrents'],sitesOnly:true,tmdbKey:'synthetic-tmdb'}),torboxApiKey:'synthetic-torbox'});
 const app=createApp({providers:[],torrentSites:[]},{profiles:store});await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${(app.address()as AddressInfo).port}`;
 try{
  const html=await(await fetch(`${base}/${id}/configure`)).text();const boot=JSON.parse(html.match(/const bootstrap = (.+);/)![1]!);
  for(const [source,name]of Object.entries({nyaa:'Nyaa',knaben:'Knaben',animetosho:'AnimeTosho',aniraws:'Aniraws'}))expect(boot.availableSites).toContainEqual({id:source,name,experimental:true});
  expect(boot.initial.sites).toEqual(['redetorrents']);expect(html).not.toContain('synthetic-tmdb');expect(html).not.toContain('synthetic-torbox');
  const r=await fetch(base+'/api/profiles',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Config-Token':boot.csrf},body:JSON.stringify({profileId:id,config:{sites:['redetorrents','nyaa','knaben'],sitesOnly:true},tmdbKey:'',torboxApiKey:''})});
  expect(r.status).toBe(201);expect((await r.json()).path).toBe(`/${id}/manifest.json`);
  expect((await ProfileStore.open(join(dir,'profiles.json'))).get(id)).toMatchObject({config:{torrentSites:['redetorrents','nyaa','knaben'],tmdbKey:'synthetic-tmdb'},torboxApiKey:'synthetic-torbox'});
 }finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));await rm(dir,{recursive:true,force:true});}
});

it('índice → diagnóstico → HTTP Instant → seleção usa arquivo real, sem criação durante busca',async()=>{
 const file={id:73,name:'Overgeared.S01E04.mkv',size:12345};
 const api=vi.fn(async(input:string|URL|Request)=>{
  const url=String(input);
  if(url.includes('/checkcached'))return Response.json({success:true,data:[{hash,files:[file]}]});
  if(url.includes('/mylist'))return Response.json({success:true,data:[{id:900,hash,download_present:true,files:[{id:9,name:'Overgeared.S01E05.mkv',size:99999},file]}]});
  if(url.includes('/requestdl')){expect(new URL(url).searchParams.get('file_id')).toBe('73');return Response.json({success:true,data:'https://cdn.test/correct-episode.mkv'});}
  throw new Error('Unexpected account mutation');
 });
 const provider=createCustomProvider(['knaben'],async()=>Response.json({hits:[{title:'Overgeared S01E04 1080p',hash,category:'TV'}],total:1}),true);
 const app=createApp({providers:[provider],resolve:async()=>q},{torbox:new TorBox('synthetic-key',api as typeof fetch)});
 await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${(app.address()as AddressInfo).port}`;
 const config=encodeConfig(normalizeConfig({st:'http'}));
 try{
  const {report}=await(await fetch(`${base}/${config}/diagnose/series/${q.rawId}.json`)).json();expect(report.state).toBe('complete');
  const {streams}=await(await fetch(`${base}/${config}/stream/series/${q.rawId}.json`)).json();expect(streams).toHaveLength(1);
  expect(streams[0]).toMatchObject({name:'1080p TB Instant',behaviorHints:{filename:file.name,videoSize:12345}});
  expect(api.mock.calls.every(([url])=>String(url).includes('/checkcached'))).toBe(true);
  const response=await fetch(streams[0].url,{redirect:'manual'});expect(response.status).toBe(302);expect(response.headers.get('location')).toBe('https://cdn.test/correct-episode.mkv');
  expect(api.mock.calls.some(([url])=>String(url).includes('/createtorrent'))).toBe(false);
 }finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}
});
