import { beforeEach, describe, expect, it } from 'vitest';
import { planSearch, titleNames } from '../src/search-plan.js';
import { clearMetaCache, resolveMeta } from '../src/meta.js';
import { pageMatches, rankedSearchLinks, searchSite, SITES } from '../src/providers/sites.js';
import { newTrace, traces } from '../src/trace.js';
import type { StreamQuery } from '../src/types.js';

const q: StreamQuery = { type: 'series', rawId: 'tt26743760:2:1', idKind: 'imdb', id: 'tt26743760', season: 2, episode: 1,
  titlePt: 'Diários de uma Apotecária', title: 'The Apothecary Diaries', titleOriginal: '薬屋のひとりごと',
  aka: ['Kusuriya', 'Zápisky lékárnice', 'Kusuriya no Hitorigoto', '药屋少女的呢喃'] };
beforeEach(clearMetaCache);
describe('nomes recebidos e plano limitado por fonte', () => {
  it('reserva o nome latino completo antes de regional incidental ou raiz truncada', () => {
    // Payload synthetic: prioritization test, not evidence of episode mapping or Portuguese audio.
    const terms = planSearch(q, 'redetorrents');
    expect(terms.map(t => t.term)).toContain('Kusuriya no Hitorigoto');
    expect(terms.map(t => t.term)).toContain('薬屋のひとりごと');
    expect(terms[0]?.term).toBe('Diários de uma Apotecária');
    expect(terms.findIndex(t=>t.term==='Kusuriya no Hitorigoto')).toBeLessThan(terms.findIndex(t=>t.term==='Zápisky lékárnice'));
    expect(terms).toHaveLength(5);
    expect(q).toMatchObject({ season: 2, episode: 1 });
  });
  it('deduplica equivalentes sem retirar Unicode dos termos transmitidos', () => {
    const query = { ...q, aka: ['DIÁRIOS de uma Apotecária', 'Kusuriya   no Hitorigoto', 'KUSURIYA NO HITORIGOTO', '药屋少女的呢喃'] };
    const terms = planSearch(query, 'starck');
    expect(terms.filter(t=>/Kusuriya/i.test(t.term))).toHaveLength(1);
    expect(terms.filter(t=>/diários/i.test(t.term))).toHaveLength(1);
    expect(titleNames(query).some(n=>n.name==='药屋少女的呢喃')).toBe(true);
  });
  it.each(['김부장','薬屋のひとりごと','秋の哀歌','秋日悲歌'])('preserva alternativa em escrita própria %s', name => {
    const query = { ...q, title: undefined, titlePt: undefined, titleOriginal: undefined, aka: [name] };
    expect(planSearch(query, 'comando')[0]?.term).toBe(name);
  });
  it('prioriza contexto de Você/You e mantém fallback sem traduções curtas incidentais', () => {
    const query = { ...q, id: 'tt7335184', rawId: 'tt7335184:5:1', season: 5, titlePt: 'Você', title: 'You', titleOriginal: 'You', aka: ['Ti','TY','Te'] };
    expect(planSearch(query, 'redetorrents').map(t=>t.term).slice(0,4)).toEqual(['Você 5 temporada', 'You 5 temporada', 'Você', 'You']);
    expect(pageMatches('<h1>Você 5ª Temporada</h1><a href="https://imdb.com/title/tt9999999">IMDb</a>', query)).toBe(false);
    expect(pageMatches('<h1>Você 4ª Temporada</h1><a href="https://imdb.com/title/tt7335184">IMDb</a>', query)).toBe(false);
  });
  it('contexto de ano é uma consulta, nunca um título de identidade', () => {
    const query = { ...q, type: 'movie' as const, title: 'Up', titlePt: undefined, titleOriginal: undefined, aka: [], year: 2009 };
    expect(planSearch(query, 'starck').map(t=>t.term)).toEqual(['Up 2009', 'Up']);
    expect(titleNames(query).map(t=>t.name)).not.toContain('Up 2009');
  });
  it('resposta chinesa ao pedido de português não ultrapassa o nome internacional', () => {
    const query = { ...q,title:'The Lament of Autumn',titlePt:'玉簟秋',titleOriginal:'玉簟秋',aka:[] };
    expect(planSearch(query,'comando').map(t=>t.term)).toEqual(['The Lament of Autumn','玉簟秋']);
  });
  it('conserva nomes coreanos recebidos e formas latinas sem inventar romanização', () => {
    const query = { ...q, id: 'tt42127457', titlePt: 'Agente Kim: Reativado', title: 'Agent Kim Reactivated', titleOriginal: '김부장', aka: ['Kim-bu-jang','Kim Bujang'] };
    const plan = planSearch(query, 'comando');
    expect(plan.map(t=>t.term)).toContain('김부장');
    expect(plan.some(t=>t.term==='Kim-bu-jang')).toBe(true);
    expect(plan.every(t=>t.reason!=='context-season')).toBe(true);
  });
  it('título alternativo curto legítimo continua elegível', () => {
    const query = { ...q, title: 'Catalog Name', titlePt: 'Nome Local', titleOriginal: '原題', aka: ['Dark'] };
    expect(planSearch(query,'comando').map(t=>t.term)).toContain('Dark');
  });
  it('não funde kana com e sem dakuten nem inventa nomes romanizados', () => {
    const query = { ...q, title: undefined, titlePt: undefined, titleOriginal: undefined, aka: ['カ','ガ'] };
    expect(planSearch(query,'comando').map(t=>t.term)).toEqual(['カ','ガ']);
  });
  it('conserva várias origens do mesmo nome antes de deduplicar a consulta', () => {
    const query = { ...q, aliases: [
      { name:'Example Alias',role:'alternative' as const,source:'tmdb' as const,country:'CZ' },
      { name:'Example Alias',role:'alternative' as const,source:'tmdb' as const,country:'JP',type:'Romaji' },
      { name:'Example Alias',role:'alternative' as const,source:'kitsu' as const },
    ] };
    expect(titleNames(query).filter(n=>n.name==='Example Alias')).toHaveLength(3);
    expect(planSearch(query,'comando').filter(n=>n.term==='Example Alias')).toHaveLength(1);
  });
  it('anotação recebida de romanização vence regionais longos sem perder o título simples', () => {
    const query = { ...q, aliases:[
      { name:'Regional alternative with many extra words',role:'alternative' as const,source:'tmdb' as const,country:'CZ' },
      { name:'Another regional title with many words',role:'alternative' as const,source:'tmdb' as const,country:'FR' },
      { name:'Kusuriya no Hitorigoto',role:'alternative' as const,source:'tmdb' as const,country:'JP',type:'Romaji' },
    ] };
    expect(planSearch(query,'comando').map(n=>n.term)).toContain('Kusuriya no Hitorigoto');
    const short = { ...query,title:'You',titlePt:'Você',titleOriginal:'You',aka:[] };
    expect(planSearch(short,'comando').some(n=>n.reason==='plain-fallback')).toBe(true);
    expect(planSearch(short,'comando').length).toBeLessThanOrEqual(5);
  });
  it.each([['tt38828946','My Royal Nemesis'],['tt37109705','The Lament of Autumn']])('nomes continuam vinculados ao pedido %s', (id,title) => {
    const query = { ...q, id, rawId:`${id}:1:2`, title, titlePt: undefined, titleOriginal: undefined, aka: [] };
    expect(planSearch(query,'comando').map(t=>t.term)).toEqual([title]);
    expect(pageMatches(`<h1>${title}</h1><a href="https://imdb.com/title/tt9999999">IMDb</a>`,query)).toBe(false);
  });
  it('não visita seis anúncios irrelevantes por tentativa de título genérico', async () => {
    const query = { ...q, titlePt:'Você', title:'You', titleOriginal:'You',aka:[],season:5 };
    const visited:string[]=[];
    const cards=Array.from({length:6},(_,i)=>`<h2 class="entry-title"><a href="/outro-${i}/">Outra Série ${i} - 5ª Temporada</a></h2>`).join('');
    expect(rankedSearchLinks(cards,SITES.comando.baseUrl,query,SITES.comando.resultSelector)[0]).toMatchObject({titleScore:0,score:50});
    const f:typeof fetch=async input=>{const url=new URL(String(input));visited.push(url.pathname);return new Response(url.pathname==='/'?cards:'<h1>Outra Série</h1>');};
    const trace=newTrace();
    await traces.run(trace,()=>searchSite(SITES.comando,query,AbortSignal.timeout(2000),f));
    expect(visited.filter(path=>path==='/')).toHaveLength(4);
    expect(visited.filter(path=>path!=='/')).toHaveLength(1); // one opaque fallback total; never six posts per name
    expect(trace.terms[0]).toMatchObject({name:'Você',term:'Você 5 temporada',reason:'context-season'});
  });
  it('fallback simples ainda pode conferir uma página sem nome no cartão', async () => {
    const query={...q,title:'It',titlePt:undefined,titleOriginal:undefined,aka:[],season:1,episode:2};
    const paths:string[]=[];
    const f:typeof fetch=async input=>{const url=new URL(String(input));paths.push(url.pathname);return new Response(url.pathname==='/'?'<h2 class="entry-title"><a href="/specific-post/">Episódio disponível</a></h2>':`<h1>It - 1ª Temporada</h1><a href="https://imdb.com/title/${query.id}">IMDb</a><a href="magnet:?xt=urn:btih:${'e'.repeat(40)}&dn=It.S01E02">Download</a>`);};
    const out=await searchSite(SITES.comando,query,AbortSignal.timeout(2000),f);
    expect(out).toHaveLength(1);
    expect(paths).toEqual(['/','/','/specific-post/']);
  });
  it('IMDb e continuação conflitantes continuam recusados com aliases adicionais', () => {
    const query={...q,id:'tt13293588',title:'Mushoku Tensei',titlePt:'Mushoku Tensei',titleOriginal:'無職転生',aka:['Mushoku Tensei: Isekai Ittara Honki Dasu'],season:1};
    expect(pageMatches('<h1>Mushoku Tensei II (2024)</h1><a href="https://imdb.com/title/tt13293588">IMDb</a>',query)).toBe(false);
  });
});

describe('procedência de metadados e estabilidade do cache', () => {
  it.each(['imdb','kitsu'] as const)('falha total %s não fica seis horas em cache', async idKind => {
    let calls=0;
    const f:typeof fetch=async()=>{if(++calls===1)throw new Error('Synthetic outage');return Response.json({meta:{name:'Recovered Name'}});};
    const query={...q,idKind};
    expect((await resolveMeta(query,{fetch:f})).aliases).toBeUndefined();
    expect((await resolveMeta(query,{fetch:f})).title).toBe('Recovered Name');
    expect(calls).toBe(2);
  });
  it('país e idioma solicitado não viram idioma confirmado, nem áudio', async () => {
    const f:typeof fetch=async input=>String(input).includes('cinemeta')?Response.json({meta:{name:'The Apothecary Diaries'}}):String(input).includes('alternative_titles')?Response.json({results:[{title:'Kusuriya no Hitorigoto',iso_3166_1:'JP',type:'Romaji'}]}):Response.json({tv_results:[{id:999,name:'薬屋のひとりごと',original_name:'薬屋のひとりごと'}]});
    const resolved=await resolveMeta(q,{tmdbKey:'synthetic',fetch:f});
    expect(resolved.aliases).toContainEqual({name:'Kusuriya no Hitorigoto',role:'alternative',source:'tmdb',country:'JP',type:'Romaji'});
    const name=resolved.aliases?.find(n=>n.role==='localized');
    expect(name).toMatchObject({localeRequested:'pt-BR',name:'薬屋のひとりごと'});
    expect(name).not.toHaveProperty('localeConfirmed');
    expect(resolved).not.toHaveProperty('languages');
    const cached=await resolveMeta(q,{tmdbKey:'synthetic',fetch:f});
    expect(cached).toEqual(resolved);
    expect(planSearch(cached,'comando')).toEqual(planSearch(resolved,'comando'));
  });
  it('ordem de chegada das respostas não muda a chave de busca', async () => {
    async function run(delayBase:boolean){
      clearMetaCache();
      const f:typeof fetch=async input=>{const base=String(input).includes('cinemeta');if(base===delayBase)await new Promise(r=>setTimeout(r,5));return Response.json(base?{meta:{name:'Catalog Name'}}:String(input).includes('alternative_titles')?{results:[{title:'Alternative Name'}]}:{tv_results:[{id:1,name:'Nome Brasileiro',original_name:'原題'}]});};
      return resolveMeta(q,{tmdbKey:'synthetic',fetch:f});
    }
    expect(JSON.stringify(await run(true))).toBe(JSON.stringify(await run(false)));
  });
});
