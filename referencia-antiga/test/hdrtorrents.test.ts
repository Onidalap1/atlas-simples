import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {describe,it,expect,vi} from 'vitest';
import {SITES,pageStreams,pageMatches,rankedSearchLinks,searchSite} from '../src/providers/sites.js';
import {createCustomProvider,mergeNative} from '../src/providers/custom.js';
import {newTrace,traces} from '../src/trace.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {ProfileStore} from '../src/profiles.js';
import {createApp} from '../src/server.js';
import {cachedVideo,selectVideoFile} from '../src/torbox.js';
import type {StreamQuery} from '../src/types.js';
const fixture=(name:string)=>readFileSync(new URL(`./fixtures/hdrtorrents/${name}.html`,import.meta.url),'utf8');
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt13210838',rawId:'tt13210838:2:1',title:'The Gentlemen',titlePt:'Magnatas do Crime',season:2,episode:1,year:2024};
const anime:StreamQuery={type:'series',idKind:'imdb',id:'tt26743760',rawId:'tt26743760:1:6',title:'The Apothecary Diaries',titlePt:'Diários de uma Apotecária',titleOriginal:'Kusuriya no Hitorigoto',season:1,episode:6,year:2023};
const post=fixture('magnatas-detail');
const search=fixture('search');
const magnet=`magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=Magnatas.S02.1080p`;

describe('HDRTorrents: caminhos públicos e identidade',()=>{
 it.each([
  {name:'Demo Show - 04.mkv'},
  {name:'Demo Show - 03.mkv'},
  {name:'Demo.Show.S01E03.mkv',short_name:'Demo Show - 04.mkv'},
  {name:'Demo Show - 04.mkv',short_name:'video.mkv'},
 ])('arquivo com número sem ordem comprovada não é genérico: $name',file=>{
  const files=[{id:7,size:1000,...file}],ctx={workNames:['Demo Show'],canonicalNames:['Demo Show']};
  expect(cachedVideo({cached:true,files},1,3,'Demo.Show.S01E03',ctx)).toBeUndefined();
  expect(()=>selectVideoFile(files,1,3,'Demo.Show.S01E03',ctx)).toThrow();
  expect(selectVideoFile([{id:7,name:'video.mkv',size:1000}],1,3,'Demo.Show.S01E03',ctx)).toBe(7);
 });
 it('seleciona a temporada correta na estrutura real e lê pacote sem confundir ano da temporada',async()=>{
  const ranked=rankedSearchLinks(search,SITES.hdrtorrents.baseUrl,q,SITES.hdrtorrents.resultSelector);
  expect(ranked[0]!.url).toContain('2a-temporada');
  const f=vi.fn(async(input:string|URL|Request)=>{const u=new URL(String(input));if(u.search){expect(u.searchParams.get('busca')).toBe('Magnatas do Crime');return new Response(search);}return new Response(u.pathname.includes('2a-temporada')?post:'<h1>Outra temporada</h1>');});
  const t=newTrace();const out=await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),f));
  expect(out).toMatchObject([{provider:'HDRTorrents',seasonPack:true,resolution:'1080p',extra:{infoHash:'a'.repeat(40)}}]);
  expect(out[0]!.visuals||[]).not.toContain('HDR');expect(out[0]!.seeders).toBeUndefined();
  expect(t.sources[0]).toMatchObject({id:'hdrtorrents',code:'OK'});expect(f.mock.calls.every(([u])=>new URL(String(u)).origin===SITES.hdrtorrents.baseUrl)).toBe(true);
 });
 it('página de anime separa legenda portuguesa indicada de áudio e não converte temporada',()=>{
  const html=fixture('apotecaria-detail');const out=pageStreams(html,anime,SITES.hdrtorrents);
  expect(out.length).toBeGreaterThan(0);expect(out.every(s=>!s.seasonPack)).toBe(true);
  expect(out.every(s=>!s.languages?.some(l=>/Portuguese/.test(l)))).toBe(true);
  expect(out.some(s=>s.subtitleLanguages?.includes('POR-BR'))).toBe(true);
  expect(out.map(s=>s.resolution)).toEqual(['720p','1080p']);
  expect(pageStreams(html,{...anime,season:2,episode:1,rawId:'tt26743760:2:1'},SITES.hdrtorrents)).toEqual([]);
 });
 it('conflito real entre resolução da linha e release permanece desconhecido',()=>{
  const out=pageStreams(post.replace('MKV X265 WEB-DL 1080P','MKV X265 WEB-DL 720P'),q,SITES.hdrtorrents);
  expect(out).toHaveLength(1);expect(out[0]!.resolution).toBeUndefined();
  const compact=post.replace('MKV X265 WEB-DL 1080P','MKV X265 WEB-DL 720P').replace(/>\s+</g,'><');
  expect(pageStreams(compact,q,SITES.hdrtorrents)[0]!.resolution).toBeUndefined();
 });
 it('ordinal da linha e DN precisam concordar no episódio',()=>{
  const html=fixture('apotecaria-detail').replaceAll('S01E06','S01E07');
  const only=html.replace(/<div class="download-row">[\s\S]*?<\/div>\s*(?=<div class="download-row">|<\/div>)/g,row=>row.includes('06º EPISÓDIO')?row:'');
  expect(pageStreams(only,{...anime,episode:7,rawId:'tt26743760:1:7'},SITES.hdrtorrents)).toEqual([]);
 });
 it('mantém guardas de IMDb, temporada, sequência, parte e ano',()=>{
  expect(pageMatches(post,{...q,season:1})).toBe(false);
  const wrongId=post.replace('<main>','<main><a href="https://imdb.com/title/tt9999999/">IMDb</a>');
  expect(pageStreams(wrongId,q,SITES.hdrtorrents)).toEqual([]);
  const h='<main><h1>Mushoku Tensei II Torrent (2024)</h1><a href="https://imdb.com/title/tt13293588/">IMDb</a><div class="item-downloads"><div class="download-row"><a href="'+magnet+'">Download</a></div></div></main>';
  expect(pageStreams(h,{...q,id:'tt13293588',title:'Mushoku Tensei',titlePt:undefined,season:1,episode:6},SITES.hdrtorrents)).toEqual([]);
 });
 it('só extrai linhas da área de download da obra, sem magnets de relacionados',()=>{
  const html=post.replace('</main>',`<div class="related"><div class="item-downloads"><div class="download-row"><a href="${magnet.replace('a'.repeat(40),'c'.repeat(40))}">Other</a></div></div></div><a href="${magnet.replace('a'.repeat(40),'d'.repeat(40))}">Ad</a></main>`);
  expect(pageStreams(html,q,SITES.hdrtorrents)).toHaveLength(1);
 });
 it('paginação declarada é limitada a duas páginas, sem sair da fonte',async()=>{
  const visited:string[]=[];const f:typeof fetch=async input=>{const u=new URL(String(input));visited.push(u.href);
   if(u.pathname==='/index.php')return new Response('<main><a class="media-card-link" href="/season-one/" title="Magnatas do Crime - 1ª Temporada">Magnatas do Crime</a></main><ul class="pagination"><a class="page-link" href="https://outside.test/pagina/2/">2</a><a class="page-link" href="/pesquisa/Magnatas/pagina/2/">2</a></ul>');
   if(u.pathname.includes('/pagina/2/'))return new Response(search+'<ul class="pagination"><a class="page-link" href="/pesquisa/Magnatas/pagina/3/">3</a></ul>');return new Response(post);
  };expect(await searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),f)).toHaveLength(1);
  expect(visited.some(u=>u.includes('/pagina/2/'))).toBe(true);expect(visited.some(u=>u.includes('/pagina/3/')||u.includes('outside.test'))).toBe(false);
 });
 it('busca difusa sem nome correspondente tenta outro alias antes de visitar posts ou paginação',async()=>{
  const visited:string[]=[];const f:typeof fetch=async input=>{const u=new URL(String(input));visited.push(u.href);if(u.searchParams.get('busca')==='Magnatas do Crime')return new Response('<main><a class="media-card-link" href="/unrelated/" title="Outro Filme">Outro</a></main><ul class="pagination"><a class="page-link" href="/pesquisa/Magnatas/pagina/2/">2</a></ul>');return new Response(u.search?search:post);};
  expect(await searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),f)).toHaveLength(1);expect(visited.some(u=>u.includes('unrelated')||u.includes('/pagina/2/'))).toBe(false);expect(visited.some(u=>u.includes('The+Gentlemen'))).toBe(true);
 });
 it.each([403,429])('HTTP %s interrompe aliases e preserva recuperação',async status=>{
  const f=vi.fn(async()=>new Response('',{status,headers:{'Retry-After':'3600'}}));const t=newTrace();await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),f));
  expect(t.sources[0]?.code).toBe(status===403?'BLOCKED':'RATE_LIMITED');expect(f).toHaveBeenCalledTimes(1);
  const next=newTrace();await traces.run(next,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),f));expect(next.sources[0]?.code).toBe('RECOVERING');expect(f).toHaveBeenCalledTimes(1);
 });
 it.each([['<p>Nenhum resultado encontrado</p>','EMPTY'],['<main>Layout alterado</main>','LAYOUT_UNRECOGNIZED']])('não transforma HTML desconhecido em vazio: %s',async(html,code)=>{
  const t=newTrace();await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),async()=>new Response(html)));expect(t.sources[0]?.code).toBe(code);
 });
 it('vazio capturado prevalece sobre publicidade genérica de que encontrou o nome',async()=>{
  const t=newTrace();await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),async()=>new Response(fixture('empty'))));expect(t.sources[0]).toMatchObject({code:'EMPTY',ok:true});
 });
 it('magnet inválido no download é erro de leitura, preservando candidato válido',async()=>{
  const html=post.replace('</main>','<div class="item-downloads"><div class="download-row"><div class="download-name">Other</div><a href="magnet:?xt=urn:btih:invalid">Download</a></div></div></main>');
  const t=newTrace();const out=await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),async input=>new Response(new URL(String(input)).search?search:html)));
  expect(out).toHaveLength(1);expect(t.sources[0]).toMatchObject({code:'PARSE_ERROR',coverage:'partial'});
 });
 it('post validado sem área de download interpretável recebe diagnóstico próprio',async()=>{
  const t=newTrace();await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),async input=>new Response(new URL(String(input)).search?search:post.replaceAll('item-downloads','new-downloads'))));
  expect(t.sources[0]?.code).toBe('LAYOUT_UNRECOGNIZED');expect(t.decisions.some(d=>d.code==='DOWNLOAD_ROWS_UNRECOGNIZED')).toBe(true);
 });
 it('mantém descoberta parcial se outro post falhar e une procedência sem duplicar torrent',async()=>{
  const t=newTrace();const out=await traces.run(t,()=>searchSite(SITES.hdrtorrents,q,AbortSignal.timeout(2000),async input=>{
   const u=new URL(String(input));if(u.search)return new Response('<main><a class="media-card-link" href="/right/" title="Magnatas do Crime">Magnatas</a><a class="media-card-link" href="/fail/" title="Magnatas do Crime">Magnatas</a></main>');return u.pathname==='/fail/'?new Response('',{status:500}):new Response(post);
  }));expect(out).toHaveLength(1);expect(t.sources[0]).toMatchObject({coverage:'partial',code:'HTTP_ERROR'});
  const old=pageStreams(post,q,{...SITES.hdrtorrents,name:'RedeTorrents'})[0]!;const merged=mergeNative([old,...out]);expect(merged).toHaveLength(1);expect(merged[0]!.provenance).toEqual(['RedeTorrents','HDRTorrents']);
 });
 it('cache de HDR e Rede é separado, sem alterar as seleções antigas',async()=>{
  const calls:string[]=[];const f:typeof fetch=async input=>{const u=new URL(String(input));calls.push(u.hostname);return new Response(u.search?(u.hostname.includes('hdr')?search:'<a class="cover-link" href="/post/">Magnatas do Crime</a>'):post);};
  await createCustomProvider(['hdrtorrents'],f,true).search(q,AbortSignal.timeout(2000));const before=calls.length;await createCustomProvider(['redetorrents'],f,true).search(q,AbortSignal.timeout(2000));expect(calls.length).toBeGreaterThan(before);expect(calls).toContain('redestorrents.com');
  const cfg=normalizeConfig({sites:['redetorrents'],sitesOnly:true});expect(decodeConfig(encodeConfig(cfg)).torrentSites).toEqual(['redetorrents']);
  expect(normalizeConfig({sitesOnly:true}).torrentSites).toEqual([]);
  expect(decodeConfig(encodeConfig(normalizeConfig({sites:['hdrtorrents','fake'],sitesOnly:true}))).torrentSites).toEqual(['hdrtorrents']);
 });
});

it('HTTP de configuração oferece HDR sem ativar perfil antigo; salvar preserva link e chaves vazias',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'atlas-hdr-'));const store=await ProfileStore.open(join(dir,'profiles.json'));
 const id=await store.save({config:normalizeConfig({sites:['redetorrents'],sitesOnly:true,tmdbKey:'synthetic-tmdb'}),torboxApiKey:'synthetic-torbox'});
 const app=createApp({providers:[],torrentSites:[]},{profiles:store});await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${(app.address()as AddressInfo).port}`;
 try{const html=await(await fetch(`${base}/${id}/configure`)).text();const boot=JSON.parse(html.match(/const bootstrap = (.+);/)![1]!);
  expect(boot.availableSites).toContainEqual({id:'hdrtorrents',name:'HDRTorrents',experimental:true});expect(boot.initial.sites).toEqual(['redetorrents']);expect(html).not.toContain('synthetic-tmdb');expect(html).not.toContain('synthetic-torbox');
  const r=await fetch(base+'/api/profiles',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Config-Token':boot.csrf},body:JSON.stringify({profileId:id,config:{sites:['redetorrents','hdrtorrents'],sitesOnly:true},tmdbKey:'',torboxApiKey:''})});expect(r.status).toBe(201);expect((await r.json()).path).toBe(`/${id}/manifest.json`);
  const reopened=await ProfileStore.open(join(dir,'profiles.json'));expect(reopened.get(id)).toMatchObject({config:{torrentSites:['redetorrents','hdrtorrents'],tmdbKey:'synthetic-tmdb'},torboxApiKey:'synthetic-torbox'});
 }finally{await new Promise<void>(r=>app.close(()=>r()));await rm(dir,{recursive:true,force:true});}
});
