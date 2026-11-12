import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {readFile} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import {createApp} from '../src/server.js';
import {TorBox} from '../src/torbox.js';
import {resolveEpisodeMapping,clearEpisodeMappingCache} from '../src/episode-mapping.js';
import {pageStreams,SITES} from '../src/providers/sites.js';
import {encodeConfig,normalizeConfig} from '../src/config.js';
import type {StreamQuery} from '../src/types.js';
const captured=JSON.parse(await readFile(new URL('./fixtures/episode-mapping/apothecary-group.json',import.meta.url),'utf8'));
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt26743760',rawId:'tt26743760:2:1',season:2,episode:1,title:'The Apothecary Diaries',titlePt:'Diários de uma Apotecária',aka:['Kusuriya no Hitorigoto']};
const hash='b'.repeat(40);const closers:(()=>Promise<void>)[]=[];
beforeEach(clearEpisodeMappingCache);afterEach(async()=>{await Promise.all(closers.splice(0).map(fn=>fn()));});
async function mappedQuery(){
  const f:typeof fetch=async input=>{const url=String(input);return Response.json(url.includes('/episode_groups')?{id:220542,results:[{id:captured.group.id,type:6,episode_count:110}]}:url.includes('/episode_group/')?captured.group:{id:5892111,season_number:1,episode_number:25,air_date:'2025-01-10',show_id:220542});};
  return {...q,episodeMapping:await resolveEpisodeMapping(q,{order:'cinemeta',tmdbId:220542,key:'synthetic-key',catalog:captured.catalog,fetch:f})};
}
async function fixture(withTorbox=true){
  const mapped=await mappedQuery();
  const page=`<main><h1>Diários de uma Apotecária 1ª Temporada</h1><div class="release-order">Ordem TMDB</div><a href="https://imdb.com/title/${q.id}">IMDb</a><a href="magnet:?xt=urn:btih:${hash}&dn=Kusuriya.no.Hitorigoto.S01E25">Download</a></main>`;
  const file={id:7,name:'Kusuriya.no.Hitorigoto.S01E25.mkv',size:12345};
  const api=vi.fn(async(input:string|URL|Request)=>{
    const url=String(input);
    if(url.includes('/checkcached'))return Response.json({success:true,data:[{hash,files:[file]}]});
    if(url.includes('/mylist'))return Response.json({success:true,data:[{id:900,hash,download_present:true,files:[{id:91,name:'Kusuriya.no.Hitorigoto.S01E26.mkv',size:99999},file]}]});
    if(url.includes('/requestdl')){expect(new URL(url).searchParams.get('file_id')).toBe('7');expect(new URL(url).searchParams.get('torrent_id')).toBe('900');return Response.json({success:true,data:'https://cdn.test/exact-episode.mkv'});}
    throw new Error('Creation and unexpected account operations forbidden');
  });
  const provider=vi.fn(async(query:StreamQuery)=>{expect(query.rawId).toBe(q.rawId);expect(query.season).toBe(2);expect(query.episode).toBe(1);return pageStreams(page,query,SITES.comando);});
  const app=createApp({providers:[{id:'native-fixture',search:provider}],resolve:async()=>mapped},withTorbox?{torbox:new TorBox('synthetic-account-key',api as typeof fetch)}:{});
  await new Promise<void>(resolve=>app.listen(0,'127.0.0.1',resolve));
  closers.push(()=>new Promise<void>(resolve=>{app.closeAllConnections();app.close(()=>resolve());}));
  const base=`http://127.0.0.1:${(app.address()as AddressInfo).port}`;
  const config=encodeConfig(normalizeConfig({eo:'cinemeta'}));
  return {mapped,base,api,stream:`${base}/${config}/stream/series/${q.rawId}.json`,diagnose:`${base}/${config}/diagnose/series/${q.rawId}.json`};
}
it('HTTP Instant e redirect usam mesmo mapa e ID real; busca/diagnóstico não criam torrents',async()=>{
  const f=await fixture();const {report}=await(await fetch(f.diagnose)).json();expect(report.trace.numbering.details.target).toMatchObject({order:'tmdb-aired',season:1,episode:25});
  const {streams}=await(await fetch(f.stream)).json();expect(streams).toHaveLength(1);expect(streams[0].name).toContain('Instant');expect(streams[0].title).toContain('T2E1 → TMDB T1E25');expect(streams[0].infoHash).toBeUndefined();expect(streams[0].fileIdx).toBeUndefined();
  expect(f.api.mock.calls.every(([url])=>String(url).includes('/checkcached'))).toBe(true);
  const selected=await fetch(streams[0].url,{redirect:'manual'});expect(selected.status).toBe(302);expect(selected.headers.get('location')).toBe('https://cdn.test/exact-episode.mkv');
  expect(f.api.mock.calls.every(([url])=>!String(url).includes('/createtorrent'))).toBe(true);
});
it('episódio convertido continua oculto em P2P quando não há seleção HTTP',async()=>{
  const f=await fixture(false);expect((await(await fetch(f.stream)).json()).streams).toHaveLength(0);expect(f.api).not.toHaveBeenCalled();
});
it('ticket de mapa revogado responde 503 antes de consultar a conta',async()=>{
  const f=await fixture();const {streams}=await(await fetch(f.stream)).json();const count=f.api.mock.calls.length;
  const catalog=structuredClone(captured.catalog);catalog.find((e:any)=>e.season===2&&e.episode===1).released='2025-01-11T14:00:00Z';
  await resolveEpisodeMapping(q,{order:'cinemeta',tmdbId:220542,key:'synthetic-key',catalog,fetch:async()=>Response.json({id:220542,results:[]})});
  const selected=await fetch(streams[0].url,{redirect:'manual'});expect(selected.status).toBe(503);expect(selected.headers.get('location')).toBeNull();expect(f.api.mock.calls).toHaveLength(count);
});
