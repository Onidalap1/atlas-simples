import {beforeEach,describe,expect,it,vi} from 'vitest';
import {readFile} from 'node:fs/promises';
import {episodeMatches,episodeEvidence,multipleEpisodes,absoluteEpisodeMatches} from '../src/torrents.js';
import {resolveEpisodeMapping,clearEpisodeMappingCache,episodeSelection,validateAbsoluteGroup,validateProductionGroup,selectionIsCurrent,catalogObservation} from '../src/episode-mapping.js';
import {cachedVideo,selectVideoFile,TorBox} from '../src/torbox.js';
import {pageMatches,pageStreams,searchSite,SITES} from '../src/providers/sites.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {mergeNative} from '../src/providers/custom.js';
import {newTrace,traces} from '../src/trace.js';
import {clearMetaCache,resolveMeta} from '../src/meta.js';
import type {StreamQuery} from '../src/types.js';

const captured=JSON.parse(await readFile(new URL('./fixtures/episode-mapping/apothecary-group.json',import.meta.url),'utf8'));
const query:StreamQuery={type:'series',idKind:'imdb',id:'tt26743760',rawId:'tt26743760:2:1',season:2,episode:1,title:'The Apothecary Diaries',titlePt:'Diários de uma Apotecária',titleOriginal:'薬屋のひとりごと',aka:['Kusuriya no Hitorigoto'],year:2023};
const hash='e'.repeat(40);
function capturedFetch(group=structuredClone(captured.group)) {
  return vi.fn(async(input: string|URL|Request)=>{
    const url=String(input);
    if(url.includes('/episode_groups'))return Response.json({id:220542,results:[{id:group.id,type:6,episode_count:110}]});
    if(url.includes('/episode_group/'))return Response.json(group);
    const coordinate=/\/season\/(\d+)\/episode\/(\d+)/.exec(url)!;
    const ep=group.groups.flatMap((g:any)=>g.episodes).find((e:any)=>e.season_number===Number(coordinate[1])&&e.episode_number===Number(coordinate[2]));
    return ep?Response.json({...ep,show_id:220542}):new Response('',{status:404});
  }) as typeof fetch;
}
const options=(f:typeof fetch,catalog=captured.catalog)=>({order:'cinemeta' as const,tmdbId:220542,catalog,key:'synthetic-metadata-key',fetch:f});
beforeEach(clearEpisodeMappingCache);

describe('um leitor de numeração para busca e arquivo',()=>{
  it.each(['Show.S01E03-E04','Show.S01E03E04','Show.1x03-04','Show.S01.Ep03-Ep04'])('distingue múltiplos episódios em %s',name=>{
    expect(episodeMatches(name,1,3)).toBe(true);expect(episodeMatches(name,1,4)).toBe(true);expect(episodeMatches(name,1,5)).toBe(false);expect(multipleEpisodes(name)).toBe(true);
  });
  it('não preenche lacunas, inverte intervalos ou aceita faixa excessiva',()=>{
    expect(episodeMatches('Show.S01E03E05',1,4)).toBe(false);
    expect(episodeEvidence('Show.S01E05-E03').invalid).toBe(true);
    expect(episodeMatches('Show.S01E01-E200',1,3)).toBe(false);
    expect(episodeMatches('S02/Ep03.mkv',1,3)).toBe(false);
  });
  it.each(['S01E03v2','1x03v2','Ep03v2'])('versão de release %s não vira arquivo genérico',token=>{
    expect(episodeMatches('Demo.Show.'+token,1,3)).toBe(true);
    expect(cachedVideo({cached:true,files:[{name:`Demo.Show.${token}.mkv`}]},1,4,'Demo.Show.S01E04')).toBeUndefined();
  });
  it.each(['S01E10000','S01EXX','S01E03b'])('marcador malformado %s não entra no fallback',token=>{
    expect(episodeEvidence(token).invalid).toBe(true);
    expect(()=>selectVideoFile([{id:7,name:`Demo.${token}.mkv`}],1,4,'Demo.S01E04')).toThrow();
  });
  it('bare número não declara ordem absoluta',()=>{
    expect(episodeMatches('Show - 25.mkv',2,1)).toBe(false);
    expect(absoluteEpisodeMatches('Show - 25.mkv',25)).toBe(true);
    expect(absoluteEpisodeMatches('Show.S01E25.mkv',25)).toBe(false);
  });
});

describe('mapas com evidência e ordem declarada',()=>{
  it.each([[2,1,25,5892111],[3,2,50,7810338]])('captura real Cinemeta T%sE%s → TMDB T1E%s',async(season,episode,target,id)=>{
    const f=capturedFetch();const request={...query,season,episode,rawId:`${query.id}:${season}:${episode}`};
    const mapping=await resolveEpisodeMapping(request,options(f));
    expect(mapping).toMatchObject({status:'verified',inputOrder:'cinemeta',target:{order:'tmdb-aired',season:1,episode:target,tmdbEpisodeId:id,tmdbSeriesId:220542},source:{provider:'tmdb-episode-groups',method:'explicit-group-entry',groupId:captured.group.id}});
    expect(mapping?.source?.version).toMatch(/^sha256:[a-f\d]{64}$/);
    expect(mapping?.source?.catalogVersion).toMatch(/^sha256:/);
    expect(request.rawId).toBe(`${query.id}:${season}:${episode}`);
    expect(mapping?.target?.order).not.toBe('absolute');
  });
  it('sem declaração de ordem não consulta a rede de mapas',async()=>{
    const f=capturedFetch();expect(await resolveEpisodeMapping(query,{...options(f),order:'strict'})).toMatchObject({status:'unmapped',reason:'INPUT_ORDER_UNSPECIFIED'});expect(f).not.toHaveBeenCalled();
    expect(normalizeConfig().episodeOrder).toBe('strict');
    expect(decodeConfig(encodeConfig(normalizeConfig({eo:'cinemeta'}))).episodeOrder).toBe('cinemeta');
  });
  it('Kitsu é uma entrada própria, sem virar absoluto da franquia',async()=>{
    const f=capturedFetch();expect(await resolveEpisodeMapping({...query,idKind:'kitsu',id:'123',season:undefined},options(f))).toMatchObject({reason:'KITSU_ENTRY_ORDER_UNMAPPED',inputOrder:'kitsu-entry'});expect(f).not.toHaveBeenCalled();
  });
  it('data repetida no catálogo, inclusive especial omitido do grupo, impede o mapa',async()=>{
    const f=capturedFetch();const target=captured.catalog.find((ep:any)=>ep.season===2&&ep.episode===1);
    const catalog=[...captured.catalog,{id:query.id+':0:999',season:0,episode:999,released:target.released}];
    expect(await resolveEpisodeMapping(query,options(f,catalog))).toMatchObject({status:'ambiguous',reason:'CATALOG_DATE_AMBIGUOUS'});expect(f).not.toHaveBeenCalled();
  });
  it('coordenadas duplicadas ou ID de outra obra invalidam o catálogo, mesmo com datas diferentes',async()=>{
    const f=capturedFetch();
    for(const extra of [{id:'tt9999999:2:1',season:2,episode:1,released:'2030-01-01T00:00:00Z'},captured.catalog.find((ep:any)=>ep.season===2&&ep.episode===1)])
      expect(await resolveEpisodeMapping(query,options(f,[...captured.catalog,extra]))).toMatchObject({reason:'CATALOG_SNAPSHOT_INVALID'});
    expect(f).not.toHaveBeenCalled();
  });
  it('dois episódios no mesmo dia no grupo não ganham associação por aproximação',async()=>{
    const group=structuredClone(captured.group);group.groups[0].episodes[0].air_date='2025-01-10';
    expect(await resolveEpisodeMapping(query,options(capturedFetch(group)))).toMatchObject({status:'conflicting',reason:'EPISODE_DATE_CONFLICT'});
  });
  it('episódio inexistente ou especial não usa soma de temporadas',async()=>{
    const f=capturedFetch();expect(await resolveEpisodeMapping({...query,season:0},options(f))).toMatchObject({reason:'SPECIAL_OR_INVALID_EPISODE'});
    expect(await resolveEpisodeMapping({...query,episode:999},options(f))).toMatchObject({reason:'CATALOG_EPISODE_UNVERIFIED'});expect(f).not.toHaveBeenCalled();
  });
  it('múltiplos grupos, grupo de outro show e endpoint canônico conflitante não escolhem primeiro',async()=>{
    const fake:typeof fetch=async()=>Response.json({id:999,results:[]});expect(await resolveEpisodeMapping(query,options(fake))).toMatchObject({reason:'GROUP_RESPONSE_INVALID'});
    const duplicate:typeof fetch=async()=>Response.json({id:220542,results:[{type:6,id:captured.group.id},{type:6,id:'a'.repeat(24)}]});expect(await resolveEpisodeMapping(query,options(duplicate))).toMatchObject({status:'ambiguous'});
    const real=capturedFetch();const conflict:typeof fetch=async(input,init)=>String(input).includes('/season/')?Response.json({id:999,season_number:1,episode_number:25,air_date:'2025-01-10'}):real(input,init);
    expect(await resolveEpisodeMapping(query,options(conflict))).toMatchObject({status:'conflicting',reason:'CANONICAL_EPISODE_CONFLICT'});
  });
  it('IDs e ordens duplicados, saltos e contagem incompleta são recusados',()=>{
    const group=structuredClone(captured.group);group.groups[0].episodes[1].id=group.groups[0].episodes[0].id;
    expect(validateProductionGroup(group,group.id,110).status).toBe('ambiguous');
    const gap=structuredClone(captured.group);gap.groups[0].episodes[0].order=900;
    expect(validateProductionGroup(gap,gap.id,110).status).toBe('ambiguous');
    expect(validateProductionGroup(captured.group,captured.group.id,109).status).toBe('ambiguous');
  });
  it('reutilização conserva versão e mudança de grupo invalida seleção antiga',async()=>{
    let now=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>now);
    try{
      const group=structuredClone(captured.group);const f=capturedFetch(group);
      const mapping=await resolveEpisodeMapping(query,options(f));const selected=episodeSelection({...query,episodeMapping:mapping},'tmdb-aired')!;
      expect(selectionIsCurrent(selected)).toBe(true);const calls=vi.mocked(f).mock.calls.length;
      expect(await resolveEpisodeMapping(query,options(f))).toEqual(mapping);expect(vi.mocked(f).mock.calls.length).toBe(calls);
      now+=6*3600000+1;group.groups[1].name='Season 2';group.groups[1].note='version changed';
      const updated=await resolveEpisodeMapping(query,options(f));expect(updated?.source?.version).not.toBe(mapping?.source?.version);expect(selectionIsCurrent(selected)).toBe(false);
    }finally{vi.restoreAllMocks();}
  });
  it('nova evidência contraditória de catálogo revoga o contexto anterior antes da conta',async()=>{
    const f=capturedFetch();const mapping=await resolveEpisodeMapping(query,options(f));const selection=episodeSelection({...query,episodeMapping:mapping},'tmdb-aired')!;
    expect(selectionIsCurrent(selection)).toBe(true);
    const catalog=structuredClone(captured.catalog);catalog.find((e:any)=>e.season===2&&e.episode===1).released='2025-01-11T14:00:00.000Z';
    expect(await resolveEpisodeMapping(query,options(f,catalog))).toMatchObject({status:'conflicting'});
    expect(selectionIsCurrent(selection)).toBe(false);
    const account=vi.fn(async()=>Response.json({success:true,data:[]}));
    await expect(new TorBox('synthetic-account',account as typeof fetch).resolve('magnet:?xt=urn:btih:'+hash,hash,2,1,'Kusuriya.no.Hitorigoto.S01E25',false,{mapping:selection})).rejects.toThrow('mapa');
    expect(account).not.toHaveBeenCalled();
  });
  it('operação antiga em voo e cache antigo não sobrescrevem catálogo novo conflitante',async()=>{
    const oldObservation=catalogObservation();const oldOptions={...options(capturedFetch()),catalogObservation:oldObservation};
    const initial=await resolveEpisodeMapping(query,oldOptions);const selection=episodeSelection({...query,episodeMapping:initial},'tmdb-aired')!;
    let release!:()=>void;let started!:()=>void;
    const entered=new Promise<void>(r=>started=r);const gate=new Promise<void>(r=>release=r);
    const base=capturedFetch();const delayed:typeof fetch=async(input,init)=>{if(String(input).includes('/season/')){started();await gate;}return base(input,init);};
    const old=resolveEpisodeMapping(query,{...options(delayed),catalogObservation:oldObservation});await entered;
    const catalog=structuredClone(captured.catalog);catalog.find((e:any)=>e.season===2&&e.episode===1).released='2025-01-11T14:00:00.000Z';
    const fresh=await resolveEpisodeMapping(query,{...options(capturedFetch(),catalog),catalogObservation:catalogObservation()});expect(fresh?.status).toBe('conflicting');
    release();expect((await old)?.status).not.toBe('verified');expect(selectionIsCurrent(selection)).toBe(false);
    expect(await resolveEpisodeMapping(query,oldOptions)).toMatchObject({reason:'STALE_CATALOG_OBSERVATION'});expect(selectionIsCurrent(selection)).toBe(false);
  });
  it('consultas simultâneas do mesmo catálogo compartilham a verificação sem perder o mapa',async()=>{
    const f=capturedFetch();const maps=await Promise.all([resolveEpisodeMapping(query,options(f)),resolveEpisodeMapping(query,options(f))]);
    expect(maps[0]?.status).toBe('verified');expect(maps[1]).toEqual(maps[0]);expect(vi.mocked(f).mock.calls).toHaveLength(3);
  });
  it('Retry-After do serviço de metadados impede novas leituras durante recuperação',async()=>{
    let now=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>now);
    try{
      const f=vi.fn(async()=>new Response('',{status:429,headers:{'Retry-After':'600'}}));
      expect(await resolveEpisodeMapping(query,options(f as typeof fetch))).toMatchObject({reason:'MAPPING_RATE_LIMITED'});
      now+=31000;await resolveEpisodeMapping(query,options(f as typeof fetch));
      expect(f).toHaveBeenCalledTimes(1);
    }finally{vi.restoreAllMocks();}
  });
  it('ordem absoluta só vem de grupo2 explícito, nunca de grupo6 ou soma nominal',async()=>{
    const id='a'.repeat(24);const eps=[{id:1,season_number:1,episode_number:1,order:0,air_date:'2020-01-01'},{id:2,season_number:1,episode_number:2,order:1,air_date:'2020-01-02'},{id:3,season_number:2,episode_number:1,order:2,air_date:'2020-01-03'}];
    const group={id,type:2,groups:[{order:0,episodes:eps}]};expect(validateAbsoluteGroup(group,id,3).status).toBe('verified');
    const f:typeof fetch=async input=>Response.json(String(input).includes('/episode_groups')?{id:220542,results:[{id,type:2,episode_count:3}]}:String(input).includes('/episode_group/')?group:{...eps[2],show_id:220542});
    const catalog=[{id:query.id+':2:1',season:2,episode:1,released:'2020-01-03T00:00:00.000Z'}];
    const mapping=await resolveEpisodeMapping(query,options(f,catalog));expect(mapping).toMatchObject({status:'verified',target:{order:'absolute',episode:3}});
    const q={...query,title:'Demo Show',titlePt:'Demo Show',titleOriginal:'Demo Show',aka:[],year:2020,episodeMapping:mapping};
    const html=`<main><h1>Demo Show 2ª Temporada</h1><div class="release-order">Numeração absoluta</div><a href="magnet:?xt=urn:btih:${hash}&dn=Demo.Show.Ep03">Download</a></main>`;
    const out=pageStreams(html,q,SITES.comando);expect(out).toHaveLength(1);expect(out[0]!.episodeSelection?.absolute).toBe(3);expect(out[0]!.requiresFileSelection).toBe(true);
    expect(pageStreams(html.replace('Numeração absoluta',''),q,SITES.comando)).toHaveLength(0);
    expect(selectVideoFile([{id:7,name:'Demo.Show.Ep03.mkv'}],2,1,'Demo.Show.Ep03',{mapping:out[0]!.episodeSelection,workNames:['Demo Show']})).toBe(7);
  });
  it.each([null,{id:'tt26743760:9:9',season:'9',episode:9,released:'2025-01-10T14:00:00.000Z'}])('metadado malformado não é descartado para fabricar unicidade (%j)',async bad=>{
    clearMetaCache();const api=capturedFetch();
    const f:typeof fetch=async(input,init)=>{
      const url=String(input);
      if(url.includes('cinemeta'))return Response.json({meta:{id:query.id,name:query.title,videos:[...captured.catalog,bad]}});
      if(url.includes('/find/'))return Response.json({tv_results:[{id:220542,name:query.titlePt,original_name:query.titleOriginal}]});
      if(url.includes('alternative_titles'))return Response.json({results:[]});
      if(/\/tv\/220542\?/.test(url))return Response.json({id:220542,original_language:'ja',origin_country:['JP'],genres:[{name:'Animation'}]});
      return api(input,init);
    };
    const result=await resolveMeta(query,{fetch:f,tmdbKey:'synthetic-metadata',episodeOrder:'cinemeta'});
    expect(result.title).toBe(query.title);expect(result.episodeMapping).toMatchObject({status:'unavailable',reason:'CATALOG_SNAPSHOT_INVALID'});
    expect(vi.mocked(api).mock.calls).toHaveLength(0);
  });
});

describe('ordem do anúncio, identidade e seleção do arquivo',()=>{
  const page=(declaration='Ordem TMDB',release='Kusuriya.no.Hitorigoto.S01E25')=>`<main><h1>Diários de uma Apotecária - 1ª Temporada</h1><div class="release-order">${declaration}</div><a href="https://imdb.com/title/${query.id}">IMDb</a><a href="magnet:?xt=urn:btih:${hash}&dn=${release}">Download</a></main>`;
  it('a rota TMDB fica ligada ao pedido e chega à seleção sem alterar rawId',async()=>{
    const mapping=await resolveEpisodeMapping(query,options(capturedFetch()));const mapped={...query,episodeMapping:mapping};
    const out=pageStreams(page(),mapped,SITES.comando);expect(out).toHaveLength(1);expect(out[0]).toMatchObject({requiresFileSelection:true,episodeSelection:{order:'tmdb-aired',requested:{season:2,episode:1},targetSeason:1,targetEpisode:25}});
    const context={mapping:out[0]!.episodeSelection,workNames:out[0]!.workNames};
    const files=[{id:91,name:'Kusuriya.no.Hitorigoto.S01E26.mkv',size:900},{id:7,name:'Kusuriya.no.Hitorigoto.S01E25.mkv',size:100}];
    expect(selectVideoFile(files,2,1,out[0]!.display!.release,context)).toBe(7);
    expect(cachedVideo({cached:true,files},2,1,out[0]!.display!.release,context)?.filename).toContain('S01E25');
    expect(pageStreams(page(''),mapped,SITES.comando)).toHaveLength(0);
    expect(pageStreams(page(),query,SITES.comando)).toHaveLength(0);
    expect(selectVideoFile(files.reverse(),2,1,out[0]!.display!.release,context)).toBe(7);
    expect(()=>selectVideoFile([{id:7,name:'Kusuriya.S02E01/Other.S01E25.mkv'}],2,1,out[0]!.display!.release,context)).toThrow();
    expect(mapped.rawId).toBe('tt26743760:2:1');
  });
  it('Mushoku II, partes/cours sem mapa e IMDb relacionado não passam pelo IMDb geral',()=>{
    const q={...query,id:'tt13293588',title:'Mushoku Tensei',titlePt:'Mushoku Tensei',titleOriginal:'無職転生',season:1,episode:6};
    for(const suffix of ['II','2','Part 2','Cour 2','2nd Season'])expect(pageMatches(`<h1>Mushoku Tensei ${suffix}</h1><a href="https://imdb.com/title/${q.id}">IMDb</a>`,q)).toBe(false);
    const trace=newTrace();const graph=`<h1>Outra Obra</h1><script type="application/ld+json">{"@graph":[{"@type":"TVSeries","sameAs":"https://imdb.com/title/tt9999999"},{"@type":"TVSeries","sameAs":"https://imdb.com/title/${q.id}"}]}</script>`;
    expect(traces.run(trace,()=>pageMatches(graph,q))).toBe(false);expect(trace.rejected.PRIMARY_IDENTITY_AMBIGUOUS).toBe(1);
  });
  it.each(['Part 2','Cour 2'])('K/C-drama não converte %s em temporada automaticamente',suffix=>{
    for(const title of ['Agent Kim Reactivated','The Lament of Autumn'])expect(pageMatches(`<h1>${title} ${suffix}</h1><a href="https://imdb.com/title/${query.id}">IMDb</a>`,{...query,title,titlePt:title,titleOriginal:title,season:2})).toBe(false);
  });
  it('contextos de seleção distintos não são unidos só pelo mesmo hash',async()=>{
    const mapping=await resolveEpisodeMapping(query,options(capturedFetch()));const mapped=pageStreams(page(),{...query,episodeMapping:mapping},SITES.comando)[0]!;
    const plain={...mapped,episodeSelection:undefined,requiresFileSelection:undefined};expect(mergeNative([plain,mapped])).toHaveLength(2);
  });
  it('release de temporada conflitante e arquivo multi-episódio não fingem episódio exato',()=>{
    expect(cachedVideo({cached:true,files:[{name:'Demo.S01E03.mkv'}]},1,3,'Demo.S02.Complete')).toBeUndefined();
    expect(()=>selectVideoFile([{id:7,name:'Demo.S01E03-E04.mkv'}],1,4,'Demo.S01E03-E04')).toThrow();
    expect(()=>selectVideoFile([{id:7,name:'video.mkv'}],1,4,'Demo.S01E03-E04')).toThrow();
  });
  it('IDs reais não viram posição de array e IDs inválidos/duplicados são recusados',()=>{
    expect(selectVideoFile([{id:91,name:'Show.S01E02.mkv'},{id:7,name:'Show.S01E03.mkv'}],1,3)).toBe(7);
    for(const id of [-1,'7',undefined])expect(()=>selectVideoFile([{id,name:'Show.S01E03.mkv'}],1,3)).toThrow();
    expect(()=>selectVideoFile([{id:7,name:'Show.S01E03.mkv'},{id:7,name:'Show.S01E04.mkv'}],1,3)).toThrow();
  });
  it('coleção não escolhe outro filme só porque ele é maior',()=>{
    const files=[{id:91,name:'Other.Movie.2020.mkv',size:900},{id:7,name:'Requested.Movie.2020.mkv',size:100}];
    expect(selectVideoFile(files,undefined,undefined,'Requested.Movie.2020',{workNames:['Requested Movie']})).toBe(7);
  });
  it('pasta legítima com temporada escrita não vira sufixo de outra obra',()=>{
    const file={id:4,name:'O Mentalista 5ª Temporada (2012) Dublado 720p (By-LuanHarper)/O Mentalista S05E05 - Amanhecer Violento 720p By-LuanHarper.mp4',short_name:'O Mentalista S05E05 - Amanhecer Violento 720p By-LuanHarper.mp4',size:406199364};
    const context={workNames:['O Mentalista','The Mentalist'],canonicalNames:['O Mentalista','The Mentalist']};
    expect(cachedVideo({cached:true,files:[file]},5,5,'O Mentalista 5ª Temporada (2012) Dublado 720p',context)?.sizeBytes).toBe(406199364);
    expect(selectVideoFile([file],5,5,'O Mentalista 5ª Temporada (2012) Dublado 720p',context)).toBe(4);
    expect(cachedVideo({cached:true,files:[file]},4,5,'O Mentalista S04',context)).toBeUndefined();
  });
  it('prefixo de franquia não aceita outro título e genérico maior não ganha do identificado',()=>{
    const context={workNames:['Alien'],canonicalNames:['Alien']};const files=[{id:7,name:'Alien.1979.mkv',size:1000},{id:91,name:'Alien.Romulus.2024.mkv',size:2000},{id:92,name:'video.mkv',size:3000}];
    expect(selectVideoFile(files,undefined,undefined,'Alien.1979',context)).toBe(7);
    expect(cachedVideo({cached:true,files},undefined,undefined,'Alien.1979',context)?.filename).toBe('Alien.1979.mkv');
    expect(selectVideoFile([{id:8,name:'Alien.Directors.Cut.1979.mkv'}],undefined,undefined,'Alien.1979',context)).toBe(8);
  });
  it.each(['II','Part.2','Cour.2'])('continuação %s no arquivo não herda a identidade do anúncio',suffix=>{
    const files=[{id:91,name:`Mushoku.Tensei.${suffix}.S01E03.mkv`,size:900}];
    const context={workNames:['Mushoku Tensei']};
    expect(cachedVideo({cached:true,files},1,3,'Mushoku.Tensei.S01E03',context)).toBeUndefined();
    expect(()=>selectVideoFile(files,1,3,'Mushoku.Tensei.S01E03',context)).toThrow();
    expect(selectVideoFile([{id:7,name:'Mushoku.Tensei.S01E03.mkv'}],1,3,'Mushoku.Tensei.S01E03',context)).toBe(7);
  });
  it('ordem absoluta verifica contradição entre caminho, nome e short_name',()=>{
    const context={mapping:{order:'absolute' as const,absolute:25,targetEpisode:25,requested:{idKind:'imdb' as const,id:query.id,season:2,episode:1},source:{provider:'tmdb-episode-groups' as const,groupId:'a'.repeat(24),version:'test',catalogVersion:'test',method:'explicit-group-entry' as const},orderEvidence:'validated-page-absolute' as const},workNames:['Demo']};
    for(const [name,short_name]of [['Demo -24.mkv','Demo -25.mkv'],['Demo -25.mkv','Demo -24.mkv'],['Demo -24/Demo -25.mkv','Demo -25.mkv']]){
      expect(cachedVideo({cached:true,files:[{id:91,name,short_name}]},2,1,'Demo -25',context)).toBeUndefined();
      expect(()=>selectVideoFile([{id:91,name,short_name}],2,1,'Demo -25',context)).toThrow();
    }
    expect(selectVideoFile([{id:7,name:'Demo -25.mkv',short_name:'Demo -25.mkv'}],2,1,'Demo -25',context)).toBe(7);
  });
});


describe('prova de ordem preservada nos adaptadores da fase 4',()=>{
  it.each(['widget','slider'])('declaração em %s não autoriza conversão',async css=>{
    const mapping=await resolveEpisodeMapping(query,options(capturedFetch()));
    const html='<h1>Diários de uma Apotecária S01</h1><a href="https://imdb.com/title/tt26743760/">IMDb</a><main><div class="'+css+'">Ordem TMDB</div><a href="magnet:?xt=urn:btih:'+hash+'&dn=Kusuriya.S01E25.mkv">Download</a></main>';
    expect(pageStreams(html,{...query,episodeMapping:mapping},SITES.redetorrents)).toEqual([]);
    expect(pageStreams(html.replace('class="'+css+'"','class="release-order"'),{...query,episodeMapping:mapping},SITES.redetorrents)).toHaveLength(1);
  });
  it('BluDVPlay conserva declaração própria do episódio fora da tabela',async()=>{
    const mapping=await resolveEpisodeMapping(query,options(capturedFetch()));
    const f:typeof fetch=async input=>{const u=new URL(String(input));return new Response(u.search?'<div class="result-item"><div class="title"><a href="/series/apotecaria/">Diários de uma Apotecária</a></div></div>':u.pathname.includes('/series/')?'<h1>Diários de uma Apotecária</h1><a href="https://imdb.com/title/tt26743760/">IMDb</a><a href="/episodios/apotecaria-2x1/">Episode</a>':'<h1>Diários de uma Apotecária S01E25</h1><div class="release-order">Ordem TMDB</div><div id="torrent"><a href="magnet:?xt=urn:btih:'+hash+'&dn=Kusuriya.S01E25.mkv">Download</a></div>');};
    const out=await searchSite(SITES.bludvplay,{...query,episodeMapping:mapping},AbortSignal.timeout(2000),f);
    expect(out).toMatchObject([{requiresFileSelection:true,episodeSelection:{order:'tmdb-aired',targetSeason:1,targetEpisode:25}}]);
  });
});
