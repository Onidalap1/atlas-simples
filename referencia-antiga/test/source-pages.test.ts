import {readFileSync} from 'node:fs';
import {describe,it,expect,vi} from 'vitest';
import {explicitlyEmpty,pageStreams,rankedSearchLinks,searchSite,SITES} from '../src/providers/sites.js';
import {newTrace,traces} from '../src/trace.js';
import {createCustomProvider} from '../src/providers/custom.js';
import type {StreamQuery} from '../src/types.js';
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt13210838',rawId:'tt13210838:2:1',title:'Magnatas do Crime',season:2,episode:1};
const hash='a'.repeat(40);
const magnet=`magnet:?xt=urn:btih:${hash}&dn=Magnatas.do.Crime.S02E01.1080p.mkv`;
const parent=`<h1>Magnatas do Crime</h1><a href="https://imdb.com/title/${q.id}/">IMDb</a>`;
const result='<div class="result-item"><div class="title"><a href="/series/magnatas/">Magnatas do Crime</a></div></div>';
const torrent=`<div id="torrent"><div class="download-row"><a href="${magnet}">Download</a></div></div>`;
async function diagnosed(id:keyof typeof SITES,f:typeof fetch,query=q){const t=newTrace();const out=await traces.run(t,()=>searchSite(SITES[id],query,AbortSignal.timeout(3000),f));return{t,out};}

describe('HTML público das sete fontes, fase 4',()=>{
 it.each(['comando','torrentdosfilmes','bludvplay','starck']as const)('reconhece vazio capturado de %s, sem chamar posts',async id=>{
  const html=readFileSync(new URL(`./fixtures/source-pages/${id}-empty.html`,import.meta.url),'utf8');
  expect(explicitlyEmpty(html)).toBe(true);
  const f=vi.fn(async()=>new Response(html));const {t,out}=await diagnosed(id,f);
  expect(out).toEqual([]);expect(t.sources[0]).toMatchObject({code:'EMPTY',ok:true});expect(f).toHaveBeenCalledTimes(1);
 });
 it('não confunde manutenção e widgets com vazio comprovado',()=>{
  expect(explicitlyEmpty('<main><h1>Manutenção</h1></main><footer class="no-result">Sem resultados para mostrar</footer>')).toBe(false);
  expect(explicitlyEmpty('<body class="search search-no-results"><main>Maintenance</main></body>')).toBe(false);
 });
 it('resultados com links não interpretados não viram vazio saudável',async()=>{
  const {t}=await diagnosed('comando',async()=>new Response('<h2 class="entry-title"><a href="/?p=123">Magnatas do Crime</a></h2>'));
  expect(t.sources[0]).toMatchObject({code:'LAYOUT_UNRECOGNIZED',ok:false});
 });
 it('ignora resultados de widgets e magnets de recomendações mesmo em filme',()=>{
  expect(rankedSearchLinks('<aside><h2 class="entry-title"><a href="/other/">Magnatas do Crime</a></h2></aside>',SITES.comando.baseUrl,q,SITES.comando.resultSelector)).toEqual([]);
  const movie={...q,type:'movie'as const,season:undefined,episode:undefined};
  expect(pageStreams(parent+`<aside><a href="${magnet}">Other</a></aside>`,movie,SITES.comando)).toEqual([]);
 });
 it('Starck mantém href magnet válido quando data-u é incompatível',()=>{
  expect(pageStreams(parent+`<a data-u="invalid" href="${magnet}">Download</a>`,q,SITES.starck)).toHaveLength(1);
 });
 it('Starck data-u inválido sem magnet é intermediário não suportado',async()=>{
  const {t}=await diagnosed('starck',async input=>new Response(new URL(String(input)).search?'<a class="title" href="/catalog/magnatas/">Magnatas do Crime</a>':parent+'<a data-u="invalid" href="#">Download</a>'));
  expect(t.sources[0]?.code).toBe('UNSUPPORTED_LINKS');
 });
 it.each([{rows:[]},{rows:[{title:'Magnatas',url:'/tv-shows/magnatas'}]},{rows:[{error:'maintenance'}]}])('Vaca distingue array vazio de estrutura incompatível $rows',async({rows})=>{
  const {t}=await diagnosed('vaca',async()=>Response.json(rows));expect(t.sources[0]?.code).toBe(rows.length?'LAYOUT_UNRECOGNIZED':'EMPTY');
 });
 it('Vaca preserva item válido quando outro tem formato incompatível',async()=>{
  const {t,out}=await diagnosed('vaca',async input=>new URL(String(input)).search?Response.json([{title:'Magnatas do Crime',link:SITES.vaca.baseUrl+'/pt/tv-shows/magnatas/'},{bad:true}]):new Response(parent+torrent));
  expect(out).toHaveLength(1);expect(t.sources[0]).toMatchObject({code:'LAYOUT_UNRECOGNIZED',coverage:'partial'});
 });
 it.each(['vaca','bludvplay']as const)('%s preserva magnet direto validado se página filha falhar',async id=>{
  const {out,t}=await diagnosed(id,async input=>{const u=new URL(String(input));
   if(u.search)return id==='vaca'?Response.json([{title:'Magnatas do Crime',link:SITES.vaca.baseUrl+'/pt/tv-shows/magnatas/'}]):new Response(result);
   if(u.pathname.includes('/tv-shows/')||u.pathname.includes('/series/'))return new Response(parent+torrent+(id==='vaca'?'<a href="/pt/tv/magnatas/season/temporada-2/">Season</a>':'<a href="/episodios/magnatas-2x1/">Episode</a>'));
   return new Response('',{status:500});
  });expect(out).toHaveLength(1);expect(t.sources[0]).toMatchObject({code:'HTTP_ERROR',coverage:'partial'});
 });
 it('Vaca consulta índice público só para a própria obra e temporada',async()=>{
  const called:string[]=[];
  const {out}=await diagnosed('vaca',async input=>{
   const u=new URL(String(input));called.push(u.pathname);
   if(u.pathname.includes('admin-ajax'))return Response.json([{title:'Magnatas do Crime',link:SITES.vaca.baseUrl+'/pt/tv-shows/magnatas/'}]);
   if(u.pathname.includes('tv-shows'))return new Response(parent+'<a href="/pt/season-internal/?show=62904">Temporadas</a>');
   if(u.pathname.includes('season-internal'))return new Response('<a href="/tv/another/season/temporada-2/">Outra</a><a href="/tv/magnatas/season/temporada-2/">Temporada 2</a>');
   return new Response('<h1>Temporada 2</h1>'+torrent);
  });expect(out).toHaveLength(1);expect(called).not.toContain('/tv/another/season/temporada-2/');
 });
 it.each(['<h1>Magnatas do Crime S01E01</h1>','<h1>Outra Obra</h1>','<a href="https://imdb.com/title/tt9999999/">IMDb</a>'])('Vaca recusa conflitos expostos pela temporada filha %s',async child=>{
  const {out}=await diagnosed('vaca',async input=>{
   const u=new URL(String(input));if(u.search)return Response.json([{title:'Magnatas do Crime',link:SITES.vaca.baseUrl+'/pt/tv-shows/magnatas/'}]);
   return new Response(u.pathname.includes('tv-shows')?parent+'<a href="/pt/tv/magnatas/season/temporada-2/">Temporada 2</a>':child+torrent);
  });expect(out).toEqual([]);
 });
 it.each(['<h1>Magnatas do Crime: 1x1</h1>','<h1>Magnatas do Crime: 2x2</h1>','<h1>Outra Obra: 2x1</h1>','<a href="https://imdb.com/title/tt9999999/">IMDb</a>'])('BluDVPlay recusa episódio filho conflitante %s',async child=>{
  const {out}=await diagnosed('bludvplay',async input=>{const u=new URL(String(input));return new Response(u.search?result:u.pathname.includes('/series/')?parent+'<a href="/episodios/magnatas-2x1/">Episódio</a>':child+torrent);});expect(out).toEqual([]);
 });
 it('BluDVPlay ignora episódio relacionado e aceita coleção principal',async()=>{
  const called:string[]=[];const {out}=await diagnosed('bludvplay',async input=>{const u=new URL(String(input));called.push(u.pathname);return new Response(u.search?result:u.pathname.includes('/series/')?parent+'<aside><a href="/episodios/outra-2x1/">Outra</a></aside><a href="/episodios/magnatas-2x1/">Correto</a>':'<h1>Magnatas do Crime: 2x1</h1>'+torrent);});expect(out).toHaveLength(1);expect(called).not.toContain('/episodios/outra-2x1/');
 });
 it.each([false,true])('BluDVPlay informa layout perdido no estágio público (intermediário=%s)',async intermediate=>{
  const {t,out}=await diagnosed('bludvplay',async input=>{const u=new URL(String(input));return new Response(u.search?result:u.pathname.includes('/series/')?parent+'<a href="/episodios/magnatas-2x1/">Episódio</a>':u.pathname.includes('/episodios/')?(intermediate?'<div id="torrent"><a href="/links/item/">Download</a></div>':'<div>New template</div>'):'<div>New link template</div>');});expect(out).toEqual([]);expect(t.sources[0]?.code).toBe('LAYOUT_UNRECOGNIZED');
 });
 it.each(['<h1>Outra Obra: 2x1</h1>','<h1>Download</h1><a href="https://imdb.com/title/tt9999999/">IMDb</a>','<h1>Magnatas do Crime: 2x2</h1>'])('BluDVPlay valida conflitos no último intermediário %s',async evidence=>{
  const {out}=await diagnosed('bludvplay',async input=>{const u=new URL(String(input));return new Response(u.search?result:u.pathname.includes('/series/')?parent+'<a href="/episodios/magnatas-2x1/">Episode</a>':u.pathname.includes('/episodios/')?'<div id="torrent"><a href="/links/item/">Download</a></div>':evidence+`<a id="link" href="${magnet}">Download</a>`);});expect(out).toEqual([]);
 });
 it('BluDVPlay preserva magnet rápido enquanto outro intermediário aguarda',async()=>{
  let release!:()=>void;const waiting=new Promise<void>(r=>{release=r;});let slowStarted=false;
  const f:typeof fetch=async(input,init)=>{const u=new URL(String(input));if(u.search)return new Response(result);if(u.pathname.includes('/series/'))return new Response(parent+'<a href="/episodios/magnatas-2x1/">Episode</a>');if(u.pathname.includes('/episodios/'))return new Response('<div id="torrent"><a href="/links/fast/">Fast</a><a href="/links/slow/">Slow</a></div>');if(u.pathname.includes('slow')){slowStarted=true;await waiting;init?.signal?.throwIfAborted();}return new Response(`<a id="link" href="${magnet}">Download</a>`);};
  const provider=createCustomProvider(['bludvplay'],f,true);const c=new AbortController();const short=provider.search(q,c.signal);const long=provider.search(q,AbortSignal.timeout(3000));
  await vi.waitFor(()=>expect(slowStarted).toBe(true));await new Promise(r=>setTimeout(r,30));c.abort();expect(await short).toHaveLength(1);release();expect(await long).toHaveLength(1);
 });
});
