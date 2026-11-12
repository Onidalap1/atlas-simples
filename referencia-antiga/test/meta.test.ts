import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeConfig, encodeConfig, normalizeConfig } from '../src/config.js';
import { clearMetaCache, resolveMeta } from '../src/meta.js';
import type { StreamQuery } from '../src/types.js';

const q: StreamQuery = { type: 'movie', rawId: 'tt0133093', idKind: 'imdb', id: 'tt0133093' };
const json = (b: unknown, ok = true) => ({ ok, json: async () => b }) as Response;

function mockFetch(routes: Record<string, unknown | null>) {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    for (const [frag, body] of Object.entries(routes)) {
      if (u.includes(frag)) return body === null ? json({}, false) : json(body);
    }
    return json({}, false);
  }) as unknown as typeof fetch;
}

beforeEach(() => clearMetaCache());

describe('resolveMeta', () => {
  it('sem chave TMDB usa só a Cinemeta', async () => {
    const f = mockFetch({ cinemeta: { meta: { name: 'The Matrix', year: '1999' } } });
    const r = await resolveMeta(q, { fetch: f });
    expect(r).toMatchObject({ title: 'The Matrix', year: 1999 });
    expect(r.titlePt).toBeUndefined();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('com chave TMDB traz titlePt, titleOriginal e aka sem repetidos', async () => {
    const f = mockFetch({
      cinemeta: { meta: { name: 'The Matrix', year: '1999' } },
      '/find/tt0133093': { movie_results: [{ id: 603, title: 'Matrix', original_title: 'The Matrix', release_date: '1999-03-30' }] },
      '/movie/603/alternative_titles': { titles: [{ title: 'Matrix' }, { title: 'Matrix 1' }] },
    });
    const r = await resolveMeta(q, { fetch: f, tmdbKey: 'chave-de-teste-123' });
    expect(r).toMatchObject({ titlePt: 'Matrix', titleOriginal: 'The Matrix', year: 1999 });
    expect(r.aka).toEqual(['Matrix', 'The Matrix', 'Matrix 1']);
  });

  it('série usa tv_results e results', async () => {
    const f = mockFetch({
      cinemeta: { meta: { name: 'Dark' } },
      '/find/tt5753856': { tv_results: [{ id: 70523, name: 'Dark', original_name: 'Dark', first_air_date: '2017-12-01' }] },
      '/tv/70523/alternative_titles': { results: [{ title: 'Dark (série)' }] },
    });
    const r = await resolveMeta({ ...q, type: 'series', id: 'tt5753856', rawId: 'tt5753856:1:1', season: 1, episode: 1 }, { fetch: f, tmdbKey: 'chave-de-teste-123' });
    expect(r.aka).toEqual(['Dark', 'Dark (série)']);
    expect(r.year).toBe(2017);
  });

  it('TMDB fora do ar cai na Cinemeta sem quebrar', async () => {
    const f = mockFetch({ cinemeta: { meta: { name: 'The Matrix', year: 1999 } }, 'themoviedb': null });
    const r = await resolveMeta(q, { fetch: f, tmdbKey: 'chave-de-teste-123' });
    expect(r.title).toBe('The Matrix');
    expect(r.titlePt).toBeUndefined();
  });

  it('trocar uma chave inválida permite nova consulta sem reiniciar o servidor', async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      const value = String(url);
      if (value.includes('cinemeta')) return json({ meta: { name: 'The Matrix', year: '1999' } });
      if (value.includes('bad-key')) return json({}, false);
      if (value.includes('/find/')) return json({ movie_results: [{ id: 603, title: 'Matrix', original_title: 'The Matrix' }] });
      return json({ titles: [] });
    }) as unknown as typeof fetch;
    expect((await resolveMeta(q, { fetch: f, tmdbKey: 'bad-key' })).titlePt).toBeUndefined();
    expect((await resolveMeta(q, { fetch: f, tmdbKey: 'good-key' })).titlePt).toBe('Matrix');
  });

  it('token v4 vai em Authorization, chave v3 vai em api_key', async () => {
    const f = mockFetch({ cinemeta: { meta: { name: 'X' } } });
    await resolveMeta(q, { fetch: f, tmdbKey: 'eyJabcdefghijk' });
    const tmdbCall = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes('themoviedb'));
    expect(String(tmdbCall?.[0])).not.toContain('api_key');
    expect((tmdbCall?.[1] as RequestInit).headers).toMatchObject({ Authorization: 'Bearer eyJabcdefghijk' });
  });
});

describe('work metadata for automatic content policy',()=>{
 const series:StreamQuery={type:'series',idKind:'imdb',id:'tt7654321',rawId:'tt7654321:1:1',season:1,episode:1};
 it('retains origin/genres/original language and validated catalog coordinates',async()=>{
  clearMetaCache();const f=vi.fn(async()=>Response.json({meta:{id:series.id,name:'Any Korean Drama',country:'South Korea',genres:['Drama'],language:'Korean',videos:[{id:series.id+':1:1',season:1,episode:1},{id:series.id+':1:2',season:1,episode:2}]}})) as typeof fetch;
  const result=await resolveMeta(series,{fetch:f});expect(result.workMedia).toMatchObject({category:'kdrama',originalLanguages:['Korean'],source:'cinemeta'});expect(result.seriesCatalog).toMatchObject({seasons:[1],requestedEpisodeKnown:true});expect((result as any).languages).toBeUndefined();
  const reused=await resolveMeta({...series,rawId:series.id+':1:3',episode:3},{fetch:f});expect(reused.seriesCatalog?.requestedEpisodeKnown).toBe(false);expect(vi.mocked(f)).toHaveBeenCalledTimes(1);
 });
 it('does not grant category from metadata for a conflicting ID',async()=>{clearMetaCache();const f=vi.fn(async()=>Response.json({meta:{id:'tt999999',name:'Korean Title',country:'South Korea',genres:['Drama'],language:'Korean'}})) as typeof fetch;expect((await resolveMeta(series,{fetch:f})).workMedia).toBeUndefined();});
 it('ignores ambiguous TMDB results when granting the category exception',async()=>{
  clearMetaCache();const f=vi.fn(async(input)=>{const url=String(input);return Response.json(url.includes('cinemeta')?{meta:{id:series.id,name:'Same Name',country:'United States',genres:['Animation'],language:'English'}}:url.includes('/find/')?{tv_results:[{id:1,name:'Same Name'},{id:2,name:'Same Name'}]}:url.includes('alternative_titles')?{results:[]}:{id:1,original_language:'ko',origin_country:['KR'],genres:[{name:'Drama'}]});}) as typeof fetch;
  expect((await resolveMeta(series,{fetch:f,tmdbKey:'synthetic-key'})).workMedia?.category).toBe('general');
 });
 it('uses validated Kitsu metadata without needing a manually selected title',async()=>{clearMetaCache();const input:StreamQuery={type:'anime',idKind:'kitsu',id:'5',rawId:'kitsu:5:1',episode:1};const f=vi.fn(async()=>Response.json({meta:{id:'kitsu:5',name:'Any Anime'}})) as typeof fetch;expect((await resolveMeta(input,{fetch:f})).workMedia?.category).toBe('anime');});
 it('retries incomplete work metadata after the short cache period',async()=>{
  clearMetaCache();let now=Date.now(),available=false;const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
  const f=vi.fn(async(input)=>{const u=String(input);if(u.includes('cinemeta'))return Response.json({meta:{id:series.id,name:'Any Drama'}});if(u.includes('/find/'))return Response.json({tv_results:[{id:99,name:'Qualquer Drama'}]});if(u.includes('alternative_titles'))return Response.json({results:[]});return available?Response.json({id:99,origin_country:['KR'],genres:[{name:'Drama'}],original_language:'ko'}):new Response('',{status:503});}) as typeof fetch;
  try{expect((await resolveMeta(series,{fetch:f,tmdbKey:'synthetic-key'})).workMedia?.category).toBe('unknown');available=true;now+=31000;expect((await resolveMeta(series,{fetch:f,tmdbKey:'synthetic-key'})).workMedia?.category).toBe('kdrama');}finally{clock.mockRestore();clearMetaCache();}
 });
});

describe('config tmdbKey', () => {
  it('ida e volta e rejeita chave inválida', () => {
    const cfg = normalizeConfig({ tk: 'chave-de-teste-123' });
    expect(decodeConfig(encodeConfig(cfg)).tmdbKey).toBe('chave-de-teste-123');
    expect(normalizeConfig({ tk: 'a b' }).tmdbKey).toBeUndefined();
    expect(normalizeConfig({ tk: 'curta' }).tmdbKey).toBeUndefined();
  });
});

import { langMatches, sortStreams, applyFilters } from '../src/filter.js';
import { ptVariants } from '../src/config.js';

describe('português Brasil x Portugal', () => {
  it('ptVariants segue a prioridade de idioma', () => {
    expect(ptVariants(normalizeConfig())).toEqual(['pt-BR']);
    expect(ptVariants(normalizeConfig({ l: ['Portuguese (Brazil)'] }))).toEqual(['pt-BR']);
    expect(ptVariants(normalizeConfig({ l: ['Portuguese (Portugal)'] }))).toEqual(['pt-PT']);
    expect(ptVariants(normalizeConfig({ l: ['Portuguese (Portugal)', 'Portuguese (Brazil)'] }))).toEqual(['pt-BR', 'pt-PT']);
  });
  it('variantes distintas não se confundem; genérico casa na prioridade', () => {
    expect(langMatches('Portuguese (Brazil)', 'Portuguese (Portugal)')).toBe(false);
    expect(langMatches('Portuguese', 'Portuguese (Brazil)')).toBe(true);
    expect(langMatches('Portuguese', 'Portuguese (Portugal)', true)).toBe(false);
    expect(langMatches('Portuguese (Brazil)', 'Portuguese', true)).toBe(true);
  });
  it('prioridade ordena Brasil antes de Portugal e exclusão remove só a variante', () => {
    const cfg = normalizeConfig({ l: ['Portuguese (Brazil)'], el: ['Portuguese (Portugal)'] });
    const mk = (name: string, languages: string[]) => ({ provider: 'x', name, languages });
    const kept = applyFilters([mk('pt', ['Portuguese (Portugal)']), mk('br', ['Portuguese (Brazil)']), mk('gen', ['Portuguese']), mk('en', ['English'])], cfg);
    expect(sortStreams(kept, cfg).map((s) => s.name)).toEqual(['br', 'gen', 'en']);
  });
  it('TMDB pt-PT: pede a variante e devolve titlePtPT', async () => {
    const f = mockFetch({
      cinemeta: { meta: { name: 'The Matrix' } },
      'language=pt-PT': { movie_results: [{ id: 603, title: 'Matrix PT', original_title: 'The Matrix', release_date: '1999-03-30' }] },
      'language=pt-BR': { movie_results: [{ id: 603, title: 'Matrix BR', original_title: 'The Matrix', release_date: '1999-03-30' }] },
      '/alternative_titles': { titles: [] },
    });
    const r = await resolveMeta(q, { fetch: f, tmdbKey: 'chave-de-teste-123', ptVariants: ['pt-BR', 'pt-PT'] });
    expect(r).toMatchObject({ titlePt: 'Matrix BR', titlePtPT: 'Matrix PT' });
    clearMetaCache();
    const r2 = await resolveMeta(q, { fetch: f, tmdbKey: 'chave-de-teste-123', ptVariants: ['pt-PT'] });
    expect(r2.titlePtPT).toBe('Matrix PT');
    expect(r2.titlePt).toBeUndefined();
  });
});
