import {afterEach,it,expect,vi} from 'vitest';
import {mkdtemp,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {NativeDiscoveryCache} from '../src/native-cache.js';
import {resolveEpisodeMapping,episodeSelection,clearEpisodeMappingCache} from '../src/episode-mapping.js';
import {SITES} from '../src/providers/sites.js';
import type {Stream,StreamQuery} from '../src/types.js';
import {createCustomProvider} from '../src/providers/custom.js';
import {newTrace,traces} from '../src/trace.js';
const network=vi.hoisted(()=>({fetch:vi.fn<typeof fetch>()}));
vi.mock('../src/source-network.js',()=>({sourceFetch:network.fetch}));

const dirs:string[]=[];
afterEach(async()=>{clearEpisodeMappingCache();for(const dir of dirs.splice(0)){expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));expect(basename(dir)).toMatch(/^atlas-media-records-/);await rm(dir,{recursive:true,force:true});}});
const site=SITES.comando,hash='a'.repeat(40);
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:2:1',title:'Fixture Story',season:2,episode:1};
const candidate=():Stream=>({provider:site.name,name:'Fixture.Story.PT-BR',magnet:'magnet:?xt=urn:btih:'+hash,extra:{infoHash:hash,fileIdx:3},display:{release:'Fixture.Story.PT-BR',filename:'Fixture.Story.S01E02.PT-BR.mkv'},languages:['Portuguese (Brazil)'],mediaHints:[{kind:'audio',language:'Portuguese (Brazil)',provider:site.name,source:'page-label'}]});
const catalog=[{id:q.id+':1:1',season:1,episode:1,released:'2025-01-01'},{id:q.id+':2:1',season:2,episode:1,released:'2025-01-08'}];
const group={id:'cccccccccccccccccccccccc',type:6,groups:[{order:1,name:'Season 1',episodes:[{id:101,season_number:1,episode_number:1,order:0,air_date:'2025-01-01'}]},{order:2,name:'Season 2',episodes:[{id:102,season_number:1,episode_number:2,order:0,air_date:'2025-01-08'}]}]};
const api:typeof fetch=async input=>Response.json(String(input).includes('/episode_groups')?{id:123,results:[{id:group.id,type:6,episode_count:2}]}:String(input).includes('/episode_group/')?group:{id:102,show_id:123,season_number:1,episode_number:2,air_date:'2025-01-08'});
async function mapped(){const mapping=await resolveEpisodeMapping(q,{order:'cinemeta',tmdbId:123,key:'synthetic-key',catalog,fetch:api});if(mapping?.status!=='verified')throw Error(mapping?.reason??'Mapping unavailable');return{...q,episodeMapping:mapping};}
async function setup(){const dir=await mkdtemp(join(tmpdir(),'atlas-media-records-'));dirs.push(dir);return{dir,cache:await NativeDiscoveryCache.open(dir)};}
async function stored(dir:string){const file=(await readdir(dir)).find(v=>/^atlas-[a-f\d]{64}\.json$/.test(v))!;return{file:join(dir,file),data:JSON.parse(await readFile(join(dir,file),'utf8'))};}

it('leitor produtivo persiste mapa da página e recupera sem HTTP após revalidar metadados',async()=>{
 const {dir,cache}=await setup(),query=await mapped();
 const search='<h2 class="entry-title"><a href="/fixture-story/">Fixture Story</a></h2>';
 const detail=`<h1>Fixture Story S01E02</h1><a href="https://imdb.com/title/${q.id}">IMDb</a><div class="entry-content"><p class="release-order">Ordem TMDB</p><p>Áudio: Português</p><a href="magnet:?xt=urn:btih:${hash}&dn=Fixture.Story.S01E02.DUAL.1080p">Download</a></div>`;
 network.fetch.mockImplementation(async input=>new Response(new URL(String(input)).search?search:detail));
 const first=await createCustomProvider(['comando'],undefined,false,10000,cache).search(query,AbortSignal.timeout(10000));expect(first).toHaveLength(1);expect(first[0]?.episodeSelection?.targetEpisode).toBe(2);await cache.flush();expect((await stored(dir)).data.records.maps).toHaveLength(1);
 clearEpisodeMappingCache();const current=await mapped();network.fetch.mockClear();network.fetch.mockRejectedValue(Error('Native HTTP forbidden after restart'));const reopened=await NativeDiscoveryCache.open(dir),trace=newTrace();
 const second=await traces.run(trace,()=>createCustomProvider(['comando'],undefined,false,10000,reopened).search(current,AbortSignal.timeout(10000)));expect(second).toHaveLength(1);expect(second[0]?.episodeSelection?.targetEpisode).toBe(2);expect(network.fetch).not.toHaveBeenCalled();expect(trace.sources[0]).toMatchObject({origin:'cache',cacheStorage:'disk'});
});

it('separa release/hash, anúncios de arquivo e observações sem duplicar a release',async()=>{
 const {dir,cache}=await setup(),first=candidate(),second={...candidate(),extra:{infoHash:hash,fileIdx:4},display:{release:'Fixture other observation',filename:'Fixture.Story.S01E03.PT-BR.mkv'}};
 await cache.put(site,q,'http',[first,second],Date.now());const {data}=await stored(dir);expect(data.schema).toBe(2);expect(data.streams).toBeUndefined();expect(data.records.releases).toHaveLength(1);expect(data.records.files).toHaveLength(2);expect(data.records.observations).toHaveLength(2);expect(data.records.files[0].evidence).toBe('native-advertisement');expect(data.records.observations[0].attributes.magnet).toBeUndefined();
 const restored=await cache.get(site,q,'http');expect(restored?.streams).toHaveLength(2);expect(restored?.streams[0]).toMatchObject({magnet:first.magnet,extra:{infoHash:hash,fileIdx:3},display:{filename:first.display!.filename},languages:['Portuguese (Brazil)']});expect(restored?.streams[1]?.extra?.fileIdx).toBe(4);
});
it('arquivo sem índice explícito não vira arquivo confirmado nem deduz numeração',async()=>{
 const {dir,cache}=await setup(),stream=candidate();delete stream.extra!.fileIdx;await cache.put(site,q,'http',[stream],Date.now());expect((await stored(dir)).data.records.files).toEqual([]);expect((await cache.get(site,q,'http'))?.streams[0]?.extra?.fileIdx).toBeUndefined();
});
it('snapshot não troca a identidade ou episódio do pedido ao restaurar referências',async()=>{
 const {dir,cache}=await setup();await cache.put(site,q,'http',[candidate()],Date.now());const {file,data}=await stored(dir);expect(data.records.work).toMatchObject({id:q.id,rawId:q.rawId,season:2,episode:1});data.records.work.id='tt7654321';await writeFile(file,JSON.stringify(data));expect(await cache.get(site,q,'http')).toBeUndefined();
});
it('preserva variantes públicas de magnet do mesmo hash e sua observação original',async()=>{
 const {dir,cache}=await setup(),first=candidate(),second={...candidate(),magnet:candidate().magnet+'&dn=Alternate.Public.Name'};await cache.put(site,q,'http',[first,second],Date.now());const {data}=await stored(dir);expect(data.records.releases).toHaveLength(1);expect(data.records.releases[0].magnets).toHaveLength(2);const restored=await cache.get(site,q,'http');expect(restored?.streams[0]?.magnet).toBe(first.magnet);expect(restored?.streams[1]?.magnet).toBe(second.magnet);
});
it('rejeita referências cruzadas de arquivo e atributos privados após ler o disco',async()=>{
 const {dir,cache}=await setup();await cache.put(site,q,'http',[candidate()],Date.now());const {file,data}=await stored(dir);data.records.files[0].releaseId='b'.repeat(40);await writeFile(file,JSON.stringify(data));expect(await cache.get(site,q,'http')).toBeUndefined();
 data.records.files[0].releaseId=hash;data.records.observations[0].attributes.url='https://private.test/video';await writeFile(file,JSON.stringify(data));expect(await cache.get(site,q,'http')).toBeUndefined();
});
it('mapa persistido exige metadados atuais e não autoriza sozinho depois da retomada',async()=>{
 const {dir,cache}=await setup(),query=await mapped();expect(query.episodeMapping.status).toBe('verified');const selection=episodeSelection(query,'tmdb-aired')!;expect(selection.targetEpisode).toBe(2);
 await cache.put(site,query,'http',[{...candidate(),episodeSelection:selection,requiresFileSelection:true}],Date.now());const {data}=await stored(dir);expect(data.records.maps).toHaveLength(1);expect(data.records.observations[0].mapId).toBe(data.records.maps[0].id);expect(JSON.stringify(data)).not.toContain('synthetic-key');
 clearEpisodeMappingCache();const reopened=await NativeDiscoveryCache.open(dir);expect(await reopened.get(site,query,'http')).toBeUndefined();const current=await mapped();expect((await reopened.get(site,current,'http'))?.streams[0]?.episodeSelection).toEqual(selection);
});
it('nova observação conflitante revoga mapa persistido mesmo consultando a chave antiga',async()=>{
 const {cache}=await setup(),query=await mapped(),selection=episodeSelection(query,'tmdb-aired')!;await cache.put(site,query,'http',[{...candidate(),episodeSelection:selection}],Date.now());
 const changed=catalog.map(v=>v.season===2?{...v,released:'2025-01-09'}:v);const mapping=await resolveEpisodeMapping(q,{order:'cinemeta',tmdbId:123,key:'synthetic-key',catalog:changed,fetch:api});expect(mapping?.status).toBe('conflicting');expect(await cache.get(site,query,'http')).toBeUndefined();
});
it('persistência sem mapa validado, ou com versão/episódio alterado, não cria snapshot',async()=>{
 const {dir,cache}=await setup(),query=await mapped(),selection=episodeSelection(query,'tmdb-aired')!;await cache.put(site,query,'http',[{...candidate(),episodeSelection:{...selection,targetEpisode:9}}],Date.now());await cache.put(site,q,'http',[{...candidate(),episodeSelection:selection}],Date.now());expect(await readdir(dir)).toEqual([]);
});
it('novo processo não restaura autoridade do mapa, mas recupera dados após corroborar os metadados',async()=>{
 const {dir,cache}=await setup(),query=await mapped(),selection=episodeSelection(query,'tmdb-aired')!;await cache.put(site,query,'http',[{...candidate(),episodeSelection:selection}],Date.now());await cache.flush();
 const url=(name:string)=>pathToFileURL(resolve('src',name)).href;
 const code=`globalThis.fetch=async()=>{throw Error('Network disabled');};const {NativeDiscoveryCache}=await import(${JSON.stringify(url('native-cache.ts'))});const {resolveEpisodeMapping}=await import(${JSON.stringify(url('episode-mapping.ts'))});const cache=await NativeDiscoveryCache.open(${JSON.stringify(dir)});const previous=${JSON.stringify(query)};const before=await cache.get(${JSON.stringify(site)},previous,'http');const api=async input=>Response.json(String(input).includes('/episode_groups')?{id:123,results:[{id:'cccccccccccccccccccccccc',type:6,episode_count:2}]}:String(input).includes('/episode_group/')?${JSON.stringify(group)}:{id:102,show_id:123,season_number:1,episode_number:2,air_date:'2025-01-08'});const current={...previous,episodeMapping:await resolveEpisodeMapping(previous,{order:'cinemeta',tmdbId:123,key:'synthetic-key',catalog:${JSON.stringify(catalog)},fetch:api})};const after=await cache.get(${JSON.stringify(site)},current,'http');console.log(JSON.stringify({before:!!before,restored:after?.streams.length??0,target:after?.streams[0]?.episodeSelection?.targetEpisode}));`;
 const output=execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',code],{cwd:process.cwd(),encoding:'utf8',timeout:10000});expect(JSON.parse(output.trim())).toEqual({before:false,restored:1,target:2});
},15000);
