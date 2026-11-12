import {describe,it,expect,vi} from 'vitest';
import type {AddressInfo} from 'node:net';
import {torrent9Search,torrent9Detail} from '../src/providers/torrent9.js';
import {indexedStream} from '../src/providers/international.js';
import {searchSite,SITES} from '../src/providers/sites.js';
import {createCustomProvider,mergeNative} from '../src/providers/custom.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {createApp} from '../src/server.js';
import {TorBox} from '../src/torbox.js';
import {newTrace,traces} from '../src/trace.js';
import type {StreamQuery} from '../src/types.js';
const hash='a'.repeat(40),other='b'.repeat(40),base='https://www7.torrent9.to';
const title='Agent.Kim.Reactivated.S01.MULTi.VFF.1080p.WEB.AAC.2.0.x264-GL0P';
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt42127457',rawId:'tt42127457:1:8',title:'Agent Kim Reactivated',season:1,episode:8,year:2026};
const magnet='magnet:?xt=urn:btih:'+hash+'&dn='+encodeURIComponent(title);
const row=(name=title,href='/torrent/123/agent-kim')=>`<tr><td><a href="${href}">${name}</a></td></tr>`;
const table=(rows=row())=>`<table class="table-striped"><tbody>${rows}</tbody></table>`;
const detail=(name=title,links=`<a href="${magnet}">Magnet</a>`) => `<div class="movie-section"><h1>${name}</h1></div><div class="movie-detail"><div class="download-btn">${links}</div></div>`;

describe('Torrent9 direto — identidade antes de seguir páginas',()=>{
 it('só segue a obra/temporada corretas na tabela, sem anúncios e aproximações',()=>{
  const page=torrent9Search(table(row()+row('The.Night.Agent.S01.1080p','/torrent/2/night')+row('Agent.Kim.Reactivated.S02.1080p','/torrent/3/kim2'))+`<aside><a href="/torrent/4/ad">${title}</a></aside>`,base,q);
  expect(page.links).toEqual([{url:base+'/torrent/123/agent-kim',title}]);expect(page.issues).toEqual([]);
 });
 it.each(['/torrent/123/agent-kim?ad=1','/torrent/123/agent-kim#x','/torrent/not-an-id/agent','/torrent/123/agent/extra'])('não aceita URL fora do contrato observado: %s',href=>expect(torrent9Search(table(row(title,href)),base,q).links).toEqual([]));
 it('layout desconhecido não vira vazio; mensagem vazia explícita é reconhecida',()=>{
  expect(torrent9Search('<html>Maintenance</html>',base,q).issues).toEqual(['LAYOUT_UNRECOGNIZED']);
  expect(torrent9Search('<p>Aucun résultat</p>',base,q).issues).toEqual([]);
 });
 it('declara leitura parcial quando tabela excede o limite',()=>expect(torrent9Search(table(row().repeat(101)),base,q).limited).toBe(true));
 it('duas âncoras do mesmo magnet são um torrent e ignoram magnet de widget',()=>{
  const page=torrent9Detail(detail(title,`<a href="${magnet}">A</a><a href="${magnet}">B</a>`)+`<aside><a href="magnet:?xt=urn:btih:${other}">ad</a></aside>`,title,q);
  expect(page.issues).toEqual([]);expect(page.rows).toHaveLength(1);expect(page.rows[0]!.hash).toBe(hash);
  expect(indexedStream(page.rows[0]!,q,'torrent9')).toMatchObject({provider:'Torrent9',seasonPack:true,requiresFileSelection:true});
 });
 it.each(['Other.Show.S01.1080p','Agent.Kim.Reactivated.S02.1080p',title+' REPACK'])('recusa página trocada ou título diferente do cartão: %s',name=>expect(torrent9Detail(detail(name),title,q).rows).toEqual([]));
 it('links externos ou torrent sem magnet não são executados nem tratados como vídeo',()=>{
  const page=torrent9Detail(detail(title,'<a href="https://outside.test/file.torrent">Download</a>'),title,q);
  expect(page.rows).toEqual([]);expect(page.issues).toEqual(['UNSUPPORTED_LINKS']);
 });
 it('sem caixa de download observada não extrai magnet do restante da página',()=>{
  expect(torrent9Detail(`<div class="movie-section"><h1>${title}</h1></div><a href="${magnet}">ad</a>`,title,q).issues).toEqual(['LAYOUT_UNRECOGNIZED']);
 });
 it('hashes contraditórios numa mesma declaração não viram opções',()=>{
  expect(torrent9Detail(detail(title,`<a href="${magnet}&xt=urn:btih:${other}">bad</a>`),title,q).rows).toEqual([]);
  expect(torrent9Detail(detail(title,`<a href="${magnet}">one</a><a href="magnet:?xt=urn:btih:${other}">two</a>`),title,q).rows).toEqual([]);
 });
 it('nome dn conflitante passa pela guarda comum antes da entrega',()=>{
  const page=torrent9Detail(detail(title,`<a href="magnet:?xt=urn:btih:${hash}&dn=Other.Show.S01">bad</a>`),title,q);
  expect(indexedStream(page.rows[0]!,q,'torrent9')).toBeUndefined();
 });
 it('legenda PT-BR no release não vira áudio português',()=>{
  const name='Agent.Kim.Reactivated.S01.1080p.Korean.Audio.Subtitles.PT-BR';
  const page=torrent9Detail(detail(name,`<a href="magnet:?xt=urn:btih:${hash}">m</a>`),name,q);
  const stream=indexedStream(page.rows[0]!,q,'torrent9')!;expect(stream.languages).toEqual(['Korean']);expect(stream.subtitleLanguages).toContain('PT-BR');
 });
 it('consulta só a busca e detalhe público; deduplica com fonte existente',async()=>{
  const f=vi.fn(async(input:string|URL|Request)=>{const u=new URL(String(input));expect(u.origin).toBe(base);return new Response(u.pathname.startsWith('/search_torrent/')?table():detail());});
  const streams=await searchSite(SITES.torrent9,q,AbortSignal.timeout(3000),f);expect(streams).toHaveLength(1);expect(f).toHaveBeenCalledTimes(2);
  const prior={...streams[0]!,provider:'Knaben',provenance:['Knaben']};expect(mergeNative([prior,...streams])).toHaveLength(1);
  expect(mergeNative([prior,...streams])[0]!.provenance).toEqual(['Knaben','Torrent9']);
 });
 it.each([403,429])('interrompe acesso %s e compartilha espera',async status=>{
  const f=vi.fn(async()=>new Response('',{status,headers:{'Retry-After':'3600'}}));const first=newTrace();
  await traces.run(first,()=>searchSite(SITES.torrent9,q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);
  const second=newTrace();await traces.run(second,()=>searchSite(SITES.torrent9,q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);expect(second.sources[0]?.code).toBe('RECOVERING');
 });
 it('mantém resultado encontrado quando outra página falha',async()=>{
  const second=title.replace('GL0P','GROUP');const f=vi.fn(async(input:string|URL|Request)=>{const u=new URL(String(input));return u.pathname.startsWith('/search_torrent/')?new Response(table(row()+row(second,'/torrent/2/second'))):u.pathname.includes('/123/')?new Response(detail()):new Response('',{status:503});});
  const trace=newTrace();const streams=await traces.run(trace,()=>searchSite(SITES.torrent9,q,AbortSignal.timeout(3000),f));expect(streams).toHaveLength(1);expect(trace.sources[0]?.coverage).toBe('partial');
 });
 it('nova fonte é opt-in e serializa sem alterar fontes legadas',()=>{
  expect(normalizeConfig().torrentSites).not.toContain('torrent9');expect(decodeConfig(encodeConfig(normalizeConfig({sites:['torrent9']}))).torrentSites).toEqual(['torrent9']);
 });
 it('limita todo o trabalho a seis acessos, incluindo detalhes e aliases',async()=>{
  let page=0;
  const f=vi.fn(async(input:string|URL|Request)=>{if(new URL(String(input)).pathname.startsWith('/search_torrent/')){page++;return new Response(table(row(title,`/torrent/${page*10+1}/one`)+row(title,`/torrent/${page*10+2}/two`)+row(title,`/torrent/${page*10+3}/three`)));}return new Response('<p>Layout changed</p>');});
  const trace=newTrace();await traces.run(trace,()=>searchSite(SITES.torrent9,{...q,titleOriginal:'Kim Bu jang',aka:['Manager Kim']},AbortSignal.timeout(3000),f));
  expect(f).toHaveBeenCalledTimes(6);expect(trace.sources[0]?.coverage).toBe('partial');expect(trace.decisions.some(d=>d.code==='BUDGET_EXHAUSTED')).toBe(true);
 });
 it('não segue nem redirecionamento interno de detalhe, evitando acessos sem espaçamento',async()=>{
  const f=vi.fn(async(input:string|URL|Request)=>new URL(String(input)).pathname.startsWith('/search_torrent/')?new Response(table()):new Response('',{status:302,headers:{Location:base+'/redirected-detail'}}));
  const trace=newTrace();const streams=await traces.run(trace,()=>searchSite(SITES.torrent9,q,AbortSignal.timeout(3000),f));
  expect(streams).toEqual([]);expect(f).toHaveBeenCalledTimes(2);expect(trace.sources[0]?.code).toBe('REDIRECT_BLOCKED');
 });
});

it('pacote Torrent9 chega ao HTTP TorBox com arquivo exato, sem criar torrent durante busca/diagnóstico',async()=>{
 const f=async(input:string|URL|Request)=>new Response(new URL(String(input)).pathname.startsWith('/search_torrent/')?table():detail());
 const api=vi.fn(async(input:string|URL|Request)=>{expect(String(input)).toContain('/checkcached');return Response.json({success:true,data:[{hash,files:[{name:'Agent.Kim.Reactivated.S01E07.mkv',size:20},{name:'Agent.Kim.Reactivated.S01E08.mkv',size:12345}]}]});});
 const app=createApp({providers:[createCustomProvider(['torrent9'],f,true)],resolve:async()=>q},{torbox:new TorBox('synthetic-key',api as typeof fetch)});
 await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const baseUrl='http://127.0.0.1:'+(app.address()as AddressInfo).port;
 try{const config=encodeConfig(normalizeConfig({st:'http'}));const body=await(await fetch(baseUrl+'/'+config+'/stream/series/'+q.rawId+'.json')).json();
  expect(body.streams).toHaveLength(1);expect(body.streams[0]).toMatchObject({name:'1080p TB Instant',behaviorHints:{filename:'Agent.Kim.Reactivated.S01E08.mkv',videoSize:12345}});
  const diag=await(await fetch(baseUrl+'/'+config+'/diagnose/series/'+q.rawId+'.json')).json();expect(diag.report.returned).toBe(1);expect(api.mock.calls.every(([url])=>String(url).includes('/checkcached'))).toBe(true);
 }finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}
});
