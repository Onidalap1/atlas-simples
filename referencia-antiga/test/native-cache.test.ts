import {afterEach,describe,it,expect} from 'vitest';
import {mkdtemp,readdir,readFile,writeFile,rm,stat,utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {NativeDiscoveryCache} from '../src/native-cache.js';
import {SITES} from '../src/providers/sites.js';
import type {Stream,StreamQuery} from '../src/types.js';
import {applyFilters} from '../src/filter.js';
import {normalizeConfig} from '../src/config.js';
import {classifyStream} from '../src/media-classification.js';

const directories:string[]=[];
afterEach(async()=>{for(const dir of directories.splice(0)){expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));expect(basename(dir)).toMatch(/^atlas-native-cache-/);await rm(dir,{recursive:true,force:true});}});
async function directory(){const dir=await mkdtemp(join(tmpdir(),'atlas-native-cache-'));directories.push(dir);return dir;}
const site=SITES.comando,hash='a'.repeat(40);
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:1:2',title:'Public Work',season:1,episode:2};
const stream=():Stream=>({provider:site.name,name:'Public.Work.S01E02.PT-BR',magnet:'magnet:?xt=urn:btih:'+hash,extra:{infoHash:hash,behaviorHints:{bingeGroup:'comando-tt1234567-1'}},display:{release:'Public.Work.S01E02.PT-BR'},languages:['Portuguese (Brazil)'],mediaHints:[{kind:'audio',language:'Portuguese (Brazil)',provider:site.name,source:'release-label'}]});
const files=async(dir:string)=>(await readdir(dir)).filter(name=>name.startsWith('atlas-')&&name.endsWith('.json'));

describe('observações nativas persistentes e descartáveis',()=>{
 it('uma resposta antiga não substitui a observação pública mais nova',async()=>{
  const dir=await directory();let now=1000;const cache=await NativeDiscoveryCache.open(dir,{now:()=>now});await cache.put(site,q,'http',[stream()],now);now=3000;const newer={...stream(),seeders:99};await cache.put(site,q,'http',[newer],now);await cache.put(site,q,'http',[{...stream(),seeders:1}],2000);expect((await cache.get(site,q,'http'))?.streams[0]?.seeders).toBe(99);
 });
 it('vazio revalidado retira somente a observação esperada e impede ressurreição após reinício',async()=>{
  const dir=await directory();let now=1000;const cache=await NativeDiscoveryCache.open(dir,{now:()=>now});await cache.put(site,q,'http',[stream()],now);now=2000;await cache.invalidate(site,q,'http',1000,now);expect(await cache.get(site,q,'http')).toBeUndefined();
  const reopened=await NativeDiscoveryCache.open(dir,{now:()=>now});await reopened.put(site,q,'http',[stream()],1500);expect(await reopened.get(site,q,'http')).toBeUndefined();now=3000;await reopened.put(site,q,'http',[stream()],now);expect((await reopened.get(site,q,'http'))?.observedAt).toBe(now);
 });
 it('vazio de consulta anterior não retira uma descoberta concorrente mais nova',async()=>{
  const dir=await directory();let now=1000;const cache=await NativeDiscoveryCache.open(dir,{now:()=>now});await cache.put(site,q,'http',[stream()],now);now=2000;await cache.put(site,q,'http',[stream()],now);now=3000;await cache.invalidate(site,q,'http',1000,now);expect((await cache.get(site,q,'http'))?.observedAt).toBe(2000);
  await cache.put(site,q,'http',[{...stream(),seeders:1}],now,{expectedObservedAt:1000});expect((await cache.get(site,q,'http'))?.observedAt).toBe(2000);
 });
 it('retém por trinta dias desde a coleta, atravessa reinício e expira sem renovar na leitura',async()=>{
  const dir=await directory(),observed=1000,month=30*24*60*60*1000;let now=observed;
  const first=await NativeDiscoveryCache.open(dir,{now:()=>now});await first.put(site,q,'http',[stream()],observed);await first.flush();
  now=observed+29*24*60*60*1000;
  const reopened=await NativeDiscoveryCache.open(dir,{now:()=>now});expect(reopened.stats().ttlMs).toBe(month);
  expect(await reopened.get(site,q,'http')).toMatchObject({observedAt:observed,until:observed+month});
  now=observed+month-1;expect(await reopened.get(site,q,'http')).toBeDefined();
  now=observed+month;expect(await reopened.get(site,q,'http')).toBeUndefined();
 });
 it('não prolonga registros antigos nem aceita prazo adulterado acima de trinta dias',async()=>{
  const dir=await directory(),observed=1000;let now=observed;
  const old=await NativeDiscoveryCache.open(dir,{now:()=>now,ttlMs:600000});await old.put(site,q,'http',[stream()],observed);
  const current=await NativeDiscoveryCache.open(dir,{now:()=>now,ttlMs:Number.MAX_SAFE_INTEGER});expect(current.stats().ttlMs).toBe(2592000000);
  expect((await current.get(site,q,'http'))?.until).toBe(observed+600000);now=observed+600000;expect(await current.get(site,q,'http')).toBeUndefined();
  await current.put(site,q,'http',[stream()],now);const file=join(dir,(await files(dir))[0]!);const entry=JSON.parse(await readFile(file,'utf8'));entry.until=entry.observedAt+2592000001;await writeFile(file,JSON.stringify(entry));
  expect(await current.get(site,q,'http')).toBeUndefined();await NativeDiscoveryCache.open(dir,{now:()=>now});expect(await files(dir)).toHaveLength(0);
 });
 it('nova instância restaura descoberta com data original e filtros atuais',async()=>{
  const dir=await directory();let now=1000;
  const first=await NativeDiscoveryCache.open(dir,{now:()=>now});await first.put(site,q,'http',[stream()],now);await first.flush();
  const second=await NativeDiscoveryCache.open(dir,{now:()=>now});now+=10;const hit=await second.get(site,q,'http');expect(hit?.observedAt).toBe(1000);expect(hit?.until).toBe(2592001000);expect(hit?.streams[0]?.extra?.behaviorHints).toEqual({bingeGroup:'comando-tt1234567-1'});
  const restored=classifyStream(hit!.streams[0]!,q);expect(applyFilters([restored],normalizeConfig({contentLanguagePolicy:'portuguese-with-asian-subtitles'}),undefined,q)).toHaveLength(1);expect(applyFilters([restored],normalizeConfig({el:['Portuguese (Brazil)']}),undefined,q)).toHaveLength(0);
  expect(second.stats()).toMatchObject({hits:1,entries:1});
 });
 it('preserva DHT/trackers públicos e cancela leitura sem prender admissão',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir),candidate=stream();candidate.extra!.sources=['dht:'+hash,'tracker:udp://tracker.example:6969/announce'];await cache.put(site,q,'http',[candidate],Date.now());const hit=await cache.get(site,q,'http');expect(hit?.streams[0]?.extra?.sources).toEqual(candidate.extra!.sources);
  const controller=new AbortController(),reading=cache.get(site,q,'http',controller.signal);controller.abort();expect(await reading).toBeUndefined();expect(cache.stats().lastError).toBeUndefined();expect(await cache.get(site,q,'http')).toBeDefined();
 });
 it('admissão de leitura limita I/O e depois libera os slots',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir);await cache.put(site,q,'http',[stream()],Date.now());const results=await Promise.all(Array.from({length:17},()=>cache.get(site,q,'http')));expect(results.filter(Boolean)).toHaveLength(16);expect(await cache.get(site,q,'http')).toBeDefined();
 });
 it('rajada de escrita tem fila limitada e libera capacidade após drenar',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir),now=Date.now();
  await Promise.all(Array.from({length:40},(_,index)=>cache.put(site,{...q,episode:index+1},'http',[stream()],now)));
  expect(cache.stats().writes).toBe(32);expect(await files(dir)).toHaveLength(32);
  await cache.put(site,{...q,episode:40},'http',[stream()],now);expect(cache.stats().writes).toBe(33);expect(await cache.get(site,{...q,episode:40},'http')).toBeDefined();
 });
 it.each([
  {category:'general' as const,name:'Public.Work.S01E02.Legendado',audio:'English',section:'Áudio: Inglês; Legendas: Português brasileiro',visible:false},
  {category:'anime' as const,name:'Public.Work.S01E02.JPN.Legendado',audio:'Japanese',section:'Áudio original: Japonês; Legendas: Português brasileiro',visible:true},
 ])('restauração mantém áudio/legenda e política da categoria $category',async fixture=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir);const query:StreamQuery={...q,workMedia:{source:'cinemeta',category:fixture.category,countries:fixture.category==='anime'?['JP']:['US'],genres:fixture.category==='anime'?['Animation']:['Drama'],originalLanguages:[fixture.audio]}};
  const raw:Stream={...stream(),name:fixture.name,display:{release:fixture.name},languages:[fixture.audio],subtitleLanguages:['Portuguese (Brazil)'],mediaHints:[{kind:'audio',language:fixture.audio,provider:site.name,source:'provider-field'}],mediaContext:{sectionText:fixture.section}};
  const before=classifyStream(structuredClone(raw),query);await cache.put(site,query,'http',[raw],Date.now());const restored=await cache.get(site,query,'http');expect(restored).toBeDefined();const after=classifyStream(restored!.streams[0]!,query);expect(after.languages).toEqual(before.languages);expect(after.subtitleLanguages).toEqual(before.subtitleLanguages);expect(after.classification?.audioConflict).toBe(before.classification?.audioConflict);const config=normalizeConfig({contentLanguagePolicy:'portuguese-with-asian-subtitles'});expect(applyFilters([after],config,undefined,query).length>0).toBe(fixture.visible);
 });
 it('leitura não renova validade e relógio anterior à observação não serve dados',async()=>{
  const dir=await directory();let now=1000;const cache=await NativeDiscoveryCache.open(dir,{now:()=>now,ttlMs:100});await cache.put(site,q,'http',[stream()],now);now=1050;expect(await cache.get(site,q,'http')).toBeDefined();now=1101;expect(await cache.get(site,q,'http')).toBeUndefined();
  const reopened=await NativeDiscoveryCache.open(dir,{now:()=>now,ttlMs:100});expect(await files(dir)).toHaveLength(0);expect(await reopened.get(site,q,'http')).toBeUndefined();
  now=2000;await reopened.put(site,q,'http',[stream()],now);now=1999;expect(await reopened.get(site,q,'http')).toBeUndefined();
 });
 it('consulta, fonte, versão e modo fazem parte da chave',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir,{version:'fixture-v1'});await cache.put(site,q,'http',[stream()],Date.now());
  expect(await cache.get(site,{...q,episode:3},'http')).toBeUndefined();expect(await cache.get({...site,baseUrl:'https://other.example'},q,'http')).toBeUndefined();expect(await cache.get(site,q,'browser')).toBeUndefined();expect(await(await NativeDiscoveryCache.open(dir,{version:'fixture-v2'})).get(site,q,'http')).toBeUndefined();
 });
 it.each(['url','httpSource','telegramSource','episodeSelection']as const)('não persiste transporte privado ou mapa: %s',async field=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir);const candidate=stream();(candidate as unknown as Record<string,unknown>)[field]=field==='url'?'https://private.example/file':{};await cache.put(site,q,'http',[candidate],Date.now());expect(await files(dir)).toEqual([]);
 });
 it('não persiste disponibilidade, confirmação manual, mensagens ou proxy de conta',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir);const candidates=[{...stream(),display:{release:'Public',torbox:'instant' as const}},{...stream(),display:{release:'Public',audioConfirmation:{language:'Portuguese',method:'user-playback' as const,date:'2026-10-26'}}},{...stream(),mediaContext:{messageText:'private fixture'}},{...stream(),extra:{infoHash:hash,behaviorHints:{proxyHeaders:{Authorization:'synthetic'}}}}];
  for(const candidate of candidates)await cache.put(site,q,'http',[candidate],Date.now());expect(await files(dir)).toEqual([]);
 });
 it('descarta campos desconhecidos e rejeita tokens em dados/trackers',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir);const candidate=stream();candidate.extra!.privateSession='synthetic-session-marker';await cache.put(site,q,'http',[candidate],Date.now());const name=(await files(dir))[0]!;expect(await readFile(join(dir,name),'utf8')).not.toContain('synthetic-session-marker');
  const other={...q,episode:3};const secret=stream();secret.magnet+='&tr='+encodeURIComponent('https://tracker.example/announce?token='+'synthetic-marker');await cache.put(site,other,'http',[secret],Date.now());expect(await files(dir)).toHaveLength(1);
 });
 it('vazio, observação vencida e resposta muito grande não são registros válidos',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir,{maxEntryBytes:512});await cache.put(site,q,'http',[],Date.now());await cache.put(site,q,'http',[stream()],Date.now()-2592000001);await cache.put(site,q,'http',[{...stream(),display:{release:'x'.repeat(400)}}],Date.now());expect(await files(dir)).toEqual([]);
 });
 it('JSON corrompido vira miss e limpeza preserva arquivos de outros nomes',async()=>{
  const dir=await directory(),cache=await NativeDiscoveryCache.open(dir);await cache.put(site,q,'http',[stream()],Date.now());const name=(await files(dir))[0]!;await writeFile(join(dir,name),'{broken');expect(await cache.get(site,q,'http')).toBeUndefined();await writeFile(join(dir,'keep.txt'),'foreign');await NativeDiscoveryCache.open(dir);expect(await readFile(join(dir,'keep.txt'),'utf8')).toBe('foreign');expect(await files(dir)).toEqual([]);
 });
 it('limites de entradas removem só observações próprias mais antigas',async()=>{
  const dir=await directory();let now=1000;const cache=await NativeDiscoveryCache.open(dir,{now:()=>now,maxEntries:2});
  for(let episode=2;episode<=4;episode++){now++;await cache.put(site,{...q,episode},'http',[stream()],now);}
  expect(await files(dir)).toHaveLength(2);expect(await cache.get(site,q,'http')).toBeUndefined();expect(await cache.get(site,{...q,episode:4},'http')).toBeDefined();
 });
 it('limite total de bytes continua válido depois de várias escritas',async()=>{
  const dir=await directory();let now=1000;const cache=await NativeDiscoveryCache.open(dir,{now:()=>now,maxBytes:2048});const candidate=stream();candidate.name='Public.Work.'+'x'.repeat(280);candidate.display!.release=candidate.name;
  for(let episode=2;episode<=5;episode++){now++;await cache.put(site,{...q,episode},'http',[candidate],now);}
  const names=await files(dir);const total=(await Promise.all(names.map(name=>stat(join(dir,name))))).reduce((sum,entry)=>sum+entry.size,0);expect(total).toBeLessThanOrEqual(2048);expect(await cache.get(site,{...q,episode:5},'http')).toBeDefined();expect(await cache.get(site,q,'http')).toBeUndefined();
 });
 it('destino indisponível não altera arquivo existente nem impede cache miss',async()=>{
  const dir=await directory(),file=join(dir,'not-a-directory');await writeFile(file,'preserve');const cache=await NativeDiscoveryCache.open(file);expect(cache.stats().available).toBe(false);expect(await cache.get(site,q,'http')).toBeUndefined();await cache.put(site,q,'http',[stream()],Date.now());expect(await readFile(file,'utf8')).toBe('preserve');
 });
 it('temporário antigo de escrita interrompida é removido sem tocar outro arquivo',async()=>{
  const dir=await directory();const name='.atlas-'+'a'.repeat(64)+'-'+'b'.repeat(16)+'.tmp';await writeFile(join(dir,name),'interrupted');await utimes(join(dir,name),new Date(0),new Date(0));await writeFile(join(dir,'foreign.tmp'),'preserve');await NativeDiscoveryCache.open(dir);expect((await readdir(dir)).includes(name)).toBe(false);expect(await readFile(join(dir,'foreign.tmp'),'utf8')).toBe('preserve');
 });
});
