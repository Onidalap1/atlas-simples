import {describe,it,expect} from 'vitest';
import {classifyStream,languageNames,workMedia} from '../src/media-classification.js';
import {applyFilters,sortStreams} from '../src/filter.js';
import {normalizeConfig,encodeConfig,decodeConfig} from '../src/config.js';
import {handleStream} from '../src/handler.js';
import {toStremioStream} from '../src/format.js';
import type {Stream,StreamQuery} from '../src/types.js';
import {fromUpstream} from '../src/providers/upstream.js';
import {mergeNative} from '../src/providers/custom.js';

const q:StreamQuery={type:'series',idKind:'imdb',id:'tt123456',rawId:'tt123456:1:1',season:1,episode:1,title:'Sample Story'};
const s=(patch:Partial<Stream>={})=>({provider:'test',name:'Sample.Story.S01E01.mp4',url:'https://synthetic.test/video',...patch});
const classify=(patch:Partial<Stream>={})=>classifyStream(s(patch),q);
const policy=normalizeConfig({cp:'portuguese-with-asian-subtitles'});
const asian=(country:string,genre='Drama')=>({...q,workMedia:workMedia({source:'tmdb',type:'series',countries:[country],genres:[genre],originalLanguages:[country==='KR'?'ko':country==='JP'?'ja':'zh']})});

describe('automatic language evidence',()=>{
 it.each(['page-label','message-label','release-label'] as const)('preserves subtitle origin through merge and repeated classification: %s',source=>{
  const hash='b'.repeat(40);
  const base:Stream={provider:'First source',name:'Sample Story S01E01',extra:{infoHash:hash},display:{release:'Sample Story S01E01'}};
  const observed:Stream={...base,provider:'Subtitle source',subtitleLanguages:['PT-BR'],mediaHints:[{kind:'subtitle',language:'PT-BR',provider:'Subtitle source',source}]};
  const merged=mergeNative([classifyStream(base,q),classifyStream(observed,q)])[0]!;
  for(let i=0;i<2;i++)classifyStream(merged,q);
  expect(merged.subtitleLanguages).toEqual(['Portuguese (Brazil)']);
  expect(merged.mediaHints).toContainEqual({kind:'subtitle',language:'Portuguese (Brazil)',provider:'Subtitle source',source});
  expect(merged.mediaHints).not.toContainEqual(expect.objectContaining({kind:'subtitle',provider:'First source'}));
  expect(merged.classification?.evidence).toContainEqual({kind:'subtitle',language:'Portuguese (Brazil)',source});
  expect(merged.languages).toEqual([]);
  expect(applyFilters([merged],policy,undefined,q)).toEqual([]);
 });
 it.each([false,true])('deduplicação preserva indicação da página mesmo após escolher filename, ordem invertida=%s',async reverse=>{
  const hash='a'.repeat(40),display={release:'Sample Story S01 DUAL'};
  const release:Stream={provider:'Release source',name:'Sample.Story.S01.DUBLADO.DUAL',extra:{infoHash:hash},display,languages:['Portuguese'],mediaHints:[{kind:'audio',language:'Portuguese',provider:'Release source',source:'release-label'}]};
  const page:Stream={provider:'BluDV',name:'Sample.Story.S01.DUAL',extra:{infoHash:hash},display,languages:['Portuguese','English'],mediaHints:[{kind:'audio',language:'Portuguese',provider:'BluDV',source:'page-label'},{kind:'audio',language:'English',provider:'BluDV',source:'page-label'}]};
  const input=reverse?[page,release]:[release,page],merged=mergeNative(structuredClone(input))[0]!;
  const selected=classifyStream({...merged,url:'https://synthetic.test/video',display:{...merged.display,release:merged.display?.release??merged.name,filename:'Sample.Story.S01E01.mkv'}},q);expect(selected.languages).toEqual(expect.arrayContaining(['Portuguese','English']));expect(selected.mediaHints).toContainEqual({kind:'audio',language:'Portuguese',provider:'BluDV',source:'page-label'});expect(applyFilters([selected],policy,undefined,q)).toHaveLength(1);
  const result=await handleStream(encodeConfig(policy),'series',q.rawId,{providers:input.map(item=>({id:item.provider,search:async()=>[structuredClone(item)]})),resolve:async()=>q,prepareStreams:async streams=>streams.map(item=>({...item,url:'https://synthetic.test/video',display:{...item.display,release:item.display?.release??item.name,filename:'Sample.Story.S01E01.mkv'}}))});expect(result.streams).toHaveLength(1);expect(result.streams[0]!.name).toContain('Português indicado');expect(result.streams[0]!.title).toContain('BluDV');
 });
 it('pista antiga somente do release não supera filename inglês selecionado',()=>{
  const selected=classify({name:'Sample.Story.S01.DUBLADO.DUAL',display:{release:'Sample Story S01 DUAL',filename:'Sample.Story.S01E01.ENG.mkv'},languages:['Portuguese'],mediaHints:[{kind:'audio',language:'Portuguese',provider:'test',source:'release-label'}]});expect(selected.languages).toEqual(['English']);expect(applyFilters([selected],policy,undefined,q)).toEqual([]);
 });
 it.each([['PT-BR','Portuguese (Brazil)'],['Português do Brasil','Portuguese (Brazil)'],['English','English'],['japonês','Japanese'],['coreano','Korean'],['mandarim','Chinese'],['tailandês','Thai'],['ko','Korean'],['pt','Portuguese']])('normalizes %s', (label,expected)=>expect(languageNames(label)).toContain(expected));
 it('uses scoped audio and subtitle fields separately',()=>{const item=classify({mediaContext:{pageText:'Áudio: Japonês\nLegendas: Português (PT/BR)'}});expect(item.languages).toEqual(['Japanese']);expect(item.subtitleLanguages).toEqual(['Portuguese (Brazil)']);});
 it('uses page, message, filename and provider indications with provenance',()=>{
  const page=classify({mediaContext:{pageText:'Idioma: Português do Brasil'}});expect(page.languages).toEqual(['Portuguese (Brazil)']);expect(page.classification?.evidence[0]?.source).toBe('page-label');
  const message=classify({mediaContext:{messageText:'Áudio: Coreano\nLegenda: PT-BR'}});expect(message.languages).toEqual(['Korean']);expect(message.classification?.evidence.some(e=>e.source==='message-label')).toBe(true);
  expect(classify({name:'Sample.Story.S01E01.1080p.DUAL.PT-BR.ENG.mkv'}).languages).toEqual(expect.arrayContaining(['Portuguese (Brazil)','English']));
  expect(classify({languages:['por']}).languages).toEqual(['Portuguese']);
 });
 it('does not convert subtitle language or catalog original language into file audio',()=>{
  const item=classify({name:'Sample.Story.S01E01.[Subs PT-BR].mp4'});expect(item.languages).toEqual([]);expect(item.subtitleLanguages).toEqual(['Portuguese (Brazil)']);
  const catalog=classifyStream(s(),asian('KR'));expect(catalog.languages).toEqual([]);
 });
 it('applies a calibrated source convention to any dubbed section, not a title/file allowlist',()=>{for(let i=0;i<30;i++){const item=classifyStream(s({name:`Unseen.Work.${i}.EP10.dub.mp4`,mediaContext:{sectionText:'EPISÓDIOS DUBLADOS:',dubbedLanguage:'Portuguese (Brazil)'}}),{...q,id:'tt'+i,title:'Unseen Work '+i,episode:10});expect(item.languages).toEqual(['Portuguese (Brazil)']);expect(item.display?.audioConfirmation).toBeUndefined();}});
 it('explicit Thai dubbing overrides the Portuguese source convention',()=>{const item=classify({mediaContext:{sectionText:'Dublado em tailandês',dubbedLanguage:'Portuguese (Brazil)'}});expect(item.languages).toEqual(['Thai']);expect(item.languages).not.toContain('Portuguese (Brazil)');});
 it('shows a conflict between equally explicit page and file indications',()=>{const item=classify({name:'Sample.Story.S01E01.ENG.mp4',mediaContext:{pageText:'Áudio: PT-BR'}});expect(item.languages).toEqual([]);expect(item.classification?.audioConflict).toBe(true);expect(toStremioStream({...item,display:{release:'Sample Story'}}).title).toContain('conflitantes');});
 it('two agreeing indications can outweigh a lower-level incorrect metadata label',()=>{const item=classify({name:'Sample.Story.S01E01.PT-BR.mp4',languages:['English'],mediaContext:{pageText:'Áudio: PT-BR'}});expect(item.languages).toEqual(['Portuguese (Brazil)']);});
 it('does not label a series English Teacher as English audio',()=>{const item=classifyStream(s({name:'English.Teacher.S01E01.mp4'}),{...q,title:'English Teacher'});expect(item.languages).toEqual([]);});
 it('does not revive release-inferred English from an upstream work title',()=>{const item=fromUpstream({title:'English.Teacher.S01E01.mp4',url:'https://synthetic.test/video'},'test')!;expect(classifyStream(item,{...q,title:'English Teacher'}).languages).toEqual([]);});
 it('reads declared subtitle metadata separately from audio without fetching the subtitle',()=>{const item=fromUpstream({title:'Sample Story',url:'https://synthetic.test/video',audioLanguages:['ja'],subtitles:[{lang:'pob',url:'https://synthetic.test/subtitle'}]},'test')!;classifyStream(item,q);expect(item.languages).toEqual(['Japanese']);expect(item.subtitleLanguages).toEqual(['Portuguese (Brazil)']);});
 it.each(['Sample.S01E01.[DUAL].[MULTISUB].[PT-BR].[JPN]','Sample.S01E01.PT-BR.Subs','Sample.S01E01.PT-BR.Legendado','Sample.S01E01.PT-BR.Subbed','Sample.S01E01.[Subs PT-BR]'])('keeps subtitle tokens out of audio: %s',name=>expect(classify({name}).languages).not.toContain('Portuguese (Brazil)'));
 it('rejects negated language claims and conflicting repeated page fields',()=>{
  const item=classify({mediaContext:{pageText:'Áudio: não é português\nLegendas: sem português'}});expect(item.languages).toEqual([]);expect(item.subtitleLanguages).toEqual([]);
  const conflict=classify({mediaContext:{pageText:'Áudio: PT-BR\nÁudio: Japonês'}});expect(conflict.classification?.audioConflict).toBe(true);expect(conflict.languages).toEqual([]);
  expect(classify({name:'Sample.S01E01.Nao.Dublado.PT-BR.mp4'}).languages).toEqual([]);
  const list=classify({mediaContext:{pageText:'Áudio: Inglês, sem Português\nLegendas: Inglês, sem Português'}});expect(list.languages).toEqual(['English']);expect(list.subtitleLanguages).toEqual(['English']);
 });
 it('does not apply global original-language metadata to a separate dubbed section',()=>{const item=classify({mediaContext:{pageText:'Áudio original: Japonês',sectionText:'EPISÓDIOS DUBLADOS:',dubbedLanguage:'Portuguese (Brazil)'}});expect(item.languages).toEqual(['Portuguese (Brazil)']);});
 it('extracts resolution and subtitle mode only where described',()=>{const item=classify({name:'Sample.Story.S01E01.1080p.mp4',mediaContext:{pageText:'Legendado em PT-BR. Hardsub.'}});expect(item.resolution).toBe('1080p');expect(item.classification?.subtitleMode).toBe('burned-in');});
});
describe('metadata categories and user-selected content policy',()=>{
 it('classifies anime and dramas from metadata, not names or locale',()=>{expect(asian('JP','Animation').workMedia.category).toBe('anime');expect(asian('KR').workMedia.category).toBe('kdrama');expect(asian('CN').workMedia.category).toBe('cdrama');expect(asian('US','Animation').workMedia.category).toBe('general');expect(workMedia({source:'cinemeta',type:'series'}).category).toBe('unknown');expect(workMedia({source:'kitsu',type:'anime'}).category).toBe('anime');});
 it('hides English, unknown and subtitle-only general works, accepts indicated Portuguese',()=>{const input=[classify({languages:['English'],subtitleLanguages:['Portuguese']}),classify(),classify({languages:['Portuguese (Brazil)']}),classify({languages:['Portuguese']})];expect(applyFilters(input,policy,undefined,q)).toEqual(input.slice(2));});
 it.each(['KR','CN','JP'])('allows original + Portuguese subtitles for verified Asian category %s',country=>{const query=asian(country,country==='JP'?'Animation':'Drama');const item=classifyStream(s({languages:[query.workMedia.originalLanguages[0]!],subtitleLanguages:['Portuguese (Brazil)']}),query);expect(applyFilters([item],policy,undefined,query)).toHaveLength(1);});
 it('metadata failure grants no Asian exception; Western animation also gets none',()=>{const item=classify({languages:['Japanese'],subtitleLanguages:['Portuguese']});for(const query of [q,asian('US','Animation')])expect(applyFilters([item],policy,undefined,query)).toEqual([]);});
 it('anime route alone does not turn Western animation into anime, while Kitsu is specific evidence',()=>{expect(workMedia({source:'cinemeta',type:'anime',countries:['US'],genres:['Animation'],originalLanguages:['English']}).category).toBe('general');expect(workMedia({source:'kitsu',type:'series'}).category).toBe('anime');});
 it('known English is not relabeled original Korean just because Portuguese subtitles exist',()=>{const query=asian('KR');const item=classifyStream(s({languages:['English'],mediaContext:{pageText:'Legendas: PT-BR'}}),query);expect(item.classification?.edition).toBe('subtitled');expect(applyFilters([item],policy,undefined,query)).toEqual([]);});
 it('does not drop a known foreign dub and admit it as unknown original audio',()=>{const query=asian('KR');const item=fromUpstream({title:'Sample.Story.S01E01.RUS',url:'https://synthetic.test/video',subtitles:[{lang:'pob'}]},'test')!;classifyStream(item,query);expect(item.languages).toEqual(['Russian']);expect(applyFilters([item],policy,undefined,query)).toEqual([]);});
 it('auto policy replaces mandatory manual audio selection; manual mode remains strict',()=>{const query=asian('KR');const item=classify({languages:['Korean'],subtitleLanguages:['Portuguese']});expect(applyFilters([item],normalizeConfig({cp:'portuguese-with-asian-subtitles',al:['Portuguese (Brazil)']}),undefined,query)).toHaveLength(1);expect(applyFilters([item],normalizeConfig({al:['Portuguese (Brazil)']}),undefined,query)).toEqual([]);});
 it('Portuguese dubbing ranks first even with empty preference and lower resolution',()=>{const pt=classify({languages:['Portuguese'],resolution:'720p'}),sub=classify({languages:['Japanese'],subtitleLanguages:['Portuguese'],resolution:'4k'});expect(sortStreams([sub,pt],policy)[0]).toBe(pt);});
 it('round-trips the policy while preserving legacy defaults',()=>{expect(normalizeConfig().contentLanguagePolicy).toBe('all');expect(decodeConfig(encodeConfig(policy)).contentLanguagePolicy).toBe('portuguese-with-asian-subtitles');});
 it('classifies after preparation, including the exact TorBox filename and subtitle evidence',async()=>{const cfg=encodeConfig(policy);const result=await handleStream(cfg,'series',q.rawId,{providers:[{id:'test',search:async()=>[s()]}],resolve:async()=>q,prepareStreams:async streams=>streams.map(item=>({...item,display:{release:'Sample Story',filename:'Sample.Story.S01E01.PT-BR.mp4'}}))});expect(result.streams).toHaveLength(1);expect(result.streams[0]!.name).toContain('PT-BR indicado');});
});
