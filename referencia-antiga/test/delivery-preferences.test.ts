import {describe,it,expect,vi} from 'vitest';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {applyFilters,applyLimits,sortStreams,hideReadyEquivalents} from '../src/filter.js';
import {toStremioStream} from '../src/format.js';
import {createApp} from '../src/server.js';
import type {Stream,StreamQuery} from '../src/types.js';
import type {AddressInfo} from 'node:net';

const hash='a'.repeat(40),other='b'.repeat(40);
const p2p=(patch:Partial<Stream>={}):Stream=>({provider:'Fixture',name:'Fixture.Story.S01E02.PT-BR',magnet:`magnet:?xt=urn:btih:${hash}`,extra:{infoHash:hash},display:{release:'Fixture Story S01E02 PT-BR'},languages:['Portuguese (Brazil)'],...patch});
const http=(patch:Partial<Stream>={}):Stream=>({...p2p(),url:'https://synthetic.test/video',extra:{},nativeSelection:{infoHash:hash},display:{release:'Fixture Story S01E02 PT-BR',filename:'Fixture.Story.S01E02.PT-BR.mkv',torbox:'instant'},...patch});
const config=normalizeConfig({hideReadyP2P:true});

describe('preferência de entrega, sem mudar os perfis antigos',()=>{
 it('novas preferências são opt-in e preservadas ao codificar/reabrir',()=>{
  expect(normalizeConfig()).toMatchObject({preferHttp:false,hideReadyP2P:false});expect(encodeConfig(normalizeConfig())).toBe('');
  expect(decodeConfig(encodeConfig(normalizeConfig({ph:true,hp:true})))).toMatchObject({preferHttp:true,hideReadyP2P:true});
 });
 it('áudio continua antes da preferência HTTP; prioridade desativada preserva qualidade',()=>{
  const torrent=p2p({resolution:'4k'}),direct=http({resolution:'720p'});
  expect(sortStreams([direct,torrent],normalizeConfig({prioritizeInstant:false}))[0]).toBe(torrent);
  expect(sortStreams([torrent,direct],normalizeConfig({preferHttp:true,prioritizeInstant:false}))[0]).toBe(direct);
  expect(sortStreams([http({languages:['English']}),torrent],normalizeConfig({preferHttp:true,l:['Portuguese']}))[0]).toBe(torrent);
 });
 it('oculta só a alternativa nativa pronta equivalente e mantém o padrão antigo',()=>{
  const torrent=p2p(),direct=http(),rejected=vi.fn();expect(hideReadyEquivalents([torrent,direct],normalizeConfig())).toHaveLength(2);
  expect(hideReadyEquivalents([torrent,direct],config,rejected)).toEqual([direct]);expect(rejected).toHaveBeenCalledWith(torrent,'READY_HTTP_EQUIVALENT');expect(JSON.stringify(toStremioStream(direct))).not.toContain('nativeSelection');
 });
 it('hash, índice de arquivo ou contexto de mapa diferente não são equivalentes',()=>{
  expect(hideReadyEquivalents([p2p({extra:{infoHash:other},magnet:`magnet:?xt=urn:btih:${other}`}),http()],config)).toHaveLength(2);
  expect(hideReadyEquivalents([p2p({extra:{infoHash:hash,fileIdx:1}}),http({nativeSelection:{infoHash:hash,fileIdx:2}})],config)).toHaveLength(2);
  const mapping:NonNullable<Stream['episodeSelection']>={order:'absolute',absolute:25,targetEpisode:25,requested:{idKind:'imdb',id:'tt1234567',season:2,episode:1},source:{provider:'tmdb-episode-groups',groupId:'fixture',version:'v1',method:'explicit-group-entry',catalogVersion:'c1'},orderEvidence:'validated-page-absolute'};
  expect(hideReadyEquivalents([p2p({episodeSelection:mapping}),http()],config)).toHaveLength(2);
 });
 it.each(['prepare','unknown']as const)('HTTP %s não remove alternativa P2P',state=>expect(hideReadyEquivalents([p2p(),http({display:{release:'Fixture',torbox:state}})],config)).toHaveLength(2));
 it('externos sem identidade interna e índices inválidos são preservados',()=>{
  expect(hideReadyEquivalents([p2p({magnet:undefined}),http()],config)).toHaveLength(2);
  expect(hideReadyEquivalents([p2p(),http({nativeSelection:undefined})],config)).toHaveLength(2);
  expect(hideReadyEquivalents([p2p({extra:{infoHash:hash,fileIdx:-1}}),http({nativeSelection:{infoHash:hash,fileIdx:-1}})],config)).toHaveLength(2);
 });
 it('se filtros ou limites retirarem o HTTP, o P2P continua disponível',()=>{
  const onlyP2p=normalizeConfig({hp:true,st:'p2p'});expect(hideReadyEquivalents(applyFilters([p2p(),http()],onlyP2p),onlyP2p)).toHaveLength(1);
  const limited=normalizeConfig({hp:true,lh:1});const remaining=applyLimits([http({nativeSelection:{infoHash:other}}),http(),p2p()],limited);expect(hideReadyEquivalents(remaining,limited)).toHaveLength(2);
 });
 it('fluxo HTTP real entrega um cartão pronto, preserva contagens e não resolve/cria torrent',async()=>{
  const query:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:1:2',season:1,episode:2,title:'Fixture Story'};
  const resolve=vi.fn(async()=> 'https://synthetic.test/video');const app=createApp({providers:[{id:'test',search:async()=>[p2p()]}],resolve:async()=>query},{torbox:{inspect:async()=>new Map([[hash,{cached:true,files:[{name:'Fixture.Story.S01E02.PT-BR.mkv',size:12345}]}]]),resolve}});
  await new Promise<void>(done=>app.listen(0,'127.0.0.1',done));const base=`http://127.0.0.1:${(app.address()as AddressInfo).port}`,segment=encodeConfig(config);
  try{const body=await(await fetch(`${base}/${segment}/stream/series/${query.rawId}.json`)).json();expect(body.streams).toHaveLength(1);expect(body.streams[0].url).toBeTruthy();expect(JSON.stringify(body)).not.toContain('nativeSelection');const health=await(await fetch(`${base}/${segment}/health`)).json();expect(health.lastSearch).toMatchObject({hiddenEquivalentP2P:1,removedByFilters:0,removedByLimits:0});expect(resolve).not.toHaveBeenCalled();}
  finally{app.closeAllConnections();await new Promise<void>(done=>app.close(()=>done()));}
 });
});
