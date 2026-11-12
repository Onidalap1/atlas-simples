import {describe,it,expect,vi} from 'vitest';
import type {AddressInfo} from 'node:net';
import {pirateBayPage,indexedStream} from '../src/providers/international.js';
import {SITES,searchSite} from '../src/providers/sites.js';
import {createCustomProvider,mergeNative} from '../src/providers/custom.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {newTrace,traces} from '../src/trace.js';
import {createApp} from '../src/server.js';
import {TorBox} from '../src/torbox.js';
import type {StreamQuery} from '../src/types.js';
const hash='a'.repeat(40),other='b'.repeat(40);
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt42127457',rawId:'tt42127457:1:8',title:'Agent Kim Reactivated',titlePt:'Agente Kim: Reativado',season:1,episode:8,year:2026};
const record=(extra:Record<string,unknown>={})=>({id:'123',name:'Agent.Kim.Reactivated.S01E08.1080p.ENG.ITA.KOR.x264',info_hash:hash,category:'208',size:'805670314',seeders:'0',...extra});
const read=(data:unknown)=>pirateBayPage(JSON.stringify(data));

describe('ThePirateBay direto — contrato API Bay',()=>{
 it('constrói o magnet só do hash, ignora links, flags e alegações retornadas',()=>{
  const page=read([record({url:'https://outside.test/ad',magnet:'magnet:?xt=urn:btih:'+other,verified:true,cached:true,languages:['Portuguese (Brazil)'],status:'vip'})]);
  expect(page.issues).toEqual([]);expect(page.rows[0]).toMatchObject({hash,sizeBytes:805670314,seeders:0,category:'TV'});
  const stream=indexedStream(page.rows[0]!,q,'thepiratebay')!;
  expect(stream.magnet).toContain(hash);expect(stream.magnet).not.toContain(other);
  expect(stream.languages).toContain('Korean');expect(stream.languages).not.toContain('Portuguese (Brazil)');
  expect(stream.display?.torbox).toBeUndefined();expect(stream.extra?.fileIdx).toBeUndefined();
 });
 it('distingue vazio legítimo de envelope de erro e HTML',()=>{
  expect(read([]).issues).toEqual([]);
  expect(read([{id:'0',name:'No results returned'}]).rows).toEqual([]);
  expect(read({error:'failed'}).issues).toEqual(['PARSE_ERROR']);
  expect(pirateBayPage('<html>blocked</html>').issues).toEqual(['PARSE_ERROR']);
 });
 it.each([{info_hash:'invalid'},{name:''},{id:'0'},{category:'bad'},{name:'x'.repeat(601)}])('recusa registro sem contrato íntegro: %j',bad=>{
  const page=read([record(),record(bad)]);expect(page.rows).toHaveLength(1);expect(page.issues).toContain('PARSE_ERROR');
 });
 it.each(['101','203','204','301','401','501','601'])('não aceita categoria não destinada a filme/série %s',category=>expect(read([record({category})]).rows).toEqual([]));
 it('recusa filme em pedido de série e exige arquivo quando a categoria vídeo é genérica',()=>{
  expect(indexedStream(read([record({category:'207'})]).rows[0]!,q,'thepiratebay')).toBeUndefined();
  expect(indexedStream(read([record({category:'299'})]).rows[0]!,q,'thepiratebay')?.requiresFileSelection).toBe(true);
 });
 it('mantém ausência de tamanho/distribuidores sem inventar valores e limita página cheia',()=>{
  const row=read([record({size:'1e20',seeders:'-1'})]).rows[0]!;expect(row.sizeBytes).toBeUndefined();expect(row.seeders).toBeUndefined();
  const page=read(Array.from({length:101},()=>record()));expect(page.rows).toHaveLength(100);expect(page.limited).toBe(true);
 });
 it.each(['Other.Show.S01E08','Agent.Kim.Reactivated.S01E07','Agent.Kim.Reactivated.S02E08','Agent.Kim.Reactivated.Episode08','Agent.Kim.Reactivated.S01.08'])('guardas comuns recusam obra/episódio/ordem não comprovados: %s',name=>{
  expect(indexedStream(read([record({name})]).rows[0]!,q,'thepiratebay')).toBeUndefined();
 });
 it('pacote exige arquivo e legenda brasileira não vira áudio português',()=>{
  const stream=indexedStream(read([record({name:'Agent.Kim.Reactivated.S01.1080p.Korean.Audio.Subtitles.PT-BR'})]).rows[0]!,q,'thepiratebay')!;
  expect(stream).toMatchObject({seasonPack:true,requiresFileSelection:true});expect(stream.languages).toEqual(['Korean']);expect(stream.subtitleLanguages).toContain('PT-BR');
 });
 it('busca só a API pública e une repetidos sem perder procedência do Knaben',async()=>{
  const f=vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{const u=new URL(String(input));expect(u.origin).toBe('https://apibay.org');expect(u.pathname).toBe('/q.php');expect(u.searchParams.get('q')).toBe('Agent Kim Reactivated');expect(u.searchParams.get('cat')).toBe('0');expect(init?.redirect).toBe('manual');return Response.json([record()]);});
  const streams=await searchSite(SITES.thepiratebay,q,AbortSignal.timeout(3000),f);
  expect(streams).toHaveLength(1);expect(f).toHaveBeenCalledTimes(1);
  const native=indexedStream(read([record()]).rows[0]!,q,'knaben')!;
  expect(mergeNative([native,...streams])).toHaveLength(1);expect(mergeNative([native,...streams])[0]!.provenance).toEqual(['Knaben','ThePirateBay']);
 });
 it.each([403,429])('mantém recuperação e falha %s sem insistir',async status=>{
  const f=vi.fn(async()=>new Response('',{status,headers:{'Retry-After':'3600'}}));const trace=newTrace();
  await traces.run(trace,()=>searchSite(SITES.thepiratebay,q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);
  const next=newTrace();await traces.run(next,()=>searchSite(SITES.thepiratebay,q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);expect(next.sources[0]?.code).toBe('RECOVERING');
 });
 it('não segue redirecionamento para outro domínio',async()=>{
  const f=vi.fn(async(_input:string|URL|Request)=>new Response('',{status:302,headers:{Location:'https://outside.test/manifest.json'}}));const trace=newTrace();
  const streams=await traces.run(trace,()=>searchSite(SITES.thepiratebay,q,AbortSignal.timeout(2000),f));expect(streams).toEqual([]);
  expect(f.mock.calls.every(call=>String(call[0]).startsWith('https://apibay.org/'))).toBe(true);expect(trace.sources[0]?.code).toBe('REDIRECT_BLOCKED');
 });
 it('a fonte é opcional e serializa sem alterar seleções legadas',()=>{
  expect(normalizeConfig().torrentSites).not.toContain('thepiratebay');
  expect(decodeConfig(encodeConfig(normalizeConfig({sites:['thepiratebay'],sitesOnly:true}))).torrentSites).toEqual(['thepiratebay']);
 });
});

it('HTTP nativo confere arquivo no TorBox, preserva filtro e busca/diagnóstico não criam torrent',async()=>{
 const file={name:'Agent.Kim.Reactivated.S01E08.1080p.KOR.mkv',size:12345};
 const api=vi.fn(async(input:string|URL|Request)=>{expect(String(input)).toContain('/checkcached');return Response.json({success:true,data:[{hash,files:[{name:'Agent.Kim.Reactivated.S01E07.PT-BR.mkv',size:999},file]}]});});
 const provider=createCustomProvider(['thepiratebay'],async()=>Response.json([record({name:'Agent.Kim.Reactivated.S01.1080p.KOR'})]),true);
 const app=createApp({providers:[provider],resolve:async()=>q},{torbox:new TorBox('synthetic-key',api as typeof fetch)});
 await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(app.address()as AddressInfo).port;
 try{
  const cfg=encodeConfig(normalizeConfig({st:'http'}));
  const body=await(await fetch(base+'/'+cfg+'/stream/series/'+q.rawId+'.json')).json();expect(body.streams).toHaveLength(1);
  expect(body.streams[0]).toMatchObject({name:'1080p TB Instant',behaviorHints:{filename:file.name,videoSize:12345}});
  expect(body.streams[0].title).not.toContain('Português');
  const filtered=encodeConfig(normalizeConfig({st:'http',al:['Portuguese']}));
  const diagnostic=await(await fetch(base+'/'+filtered+'/diagnose/series/'+q.rawId+'.json')).json();expect(diagnostic.report.returned).toBe(0);
  expect(api.mock.calls.every(([url])=>String(url).includes('/checkcached'))).toBe(true);
 }finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}
});
