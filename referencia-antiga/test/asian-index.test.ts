import{readFileSync}from'node:fs';
import{describe,it,expect,vi}from'vitest';
import{asianIndexPage}from'../src/providers/asian-index.js';
import{indexedStream}from'../src/providers/international.js';
import{searchSite,SITES}from'../src/providers/sites.js';
import{createCustomProvider,mergeNative}from'../src/providers/custom.js';
import{newTrace,traces,mediaEvidence}from'../src/trace.js';
import{toStremioStream}from'../src/format.js';
import type{StreamQuery}from'../src/types.js';
const fixture=(source:string)=>readFileSync(new URL('./fixtures/asian-index/'+source+'.html',import.meta.url),'utf8');
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt43691353',rawId:'tt43691353:1:4',title:'Overgeared',titleOriginal:'Tempal: Item no Chikara',season:1,episode:4,year:2026};
const apo:StreamQuery={...q,id:'tt26743760',rawId:'tt26743760:2:1',title:'The Apothecary Diaries',titleOriginal:'Kusuriya no Hitorigoto',titlePt:'Diários de Uma Apotecária',season:2,episode:1,year:2023};
describe('índices asiáticos com idiomas e identidade separados',()=>{
 it.each(['animetosho','aniraws']as const)('lê linhas reais reduzidas de %s, sem navegar por links',source=>{
  const p=asianIndexPage(fixture(source),source);expect(p.issues).toEqual([]);expect(p.rows.length).toBeGreaterThan(0);expect(p.rows[0]?.hash).toBe('a'.repeat(40));
  expect(p.rows[0]?.seeders).toBeGreaterThanOrEqual(0);expect(p.rows.some(row=>!!indexedStream(row,source==='aniraws'?q:apo,source))).toBe(true);
 });
 it('S02E01 acompanhado de25 permanece ambíguo, sem conversão presumida',()=>{
  expect(indexedStream(asianIndexPage(fixture('animetosho'),'animetosho').rows[0]!,apo,'animetosho')).toBeUndefined();
 });
 it('campo de áudio separado do Aniraws indica português; categoria e multisub sozinhos não',()=>{
  const page=asianIndexPage(fixture('aniraws'),'aniraws');const row=page.rows[1]!;expect(row.pageAudio).toContain('Portuguese (Brazil)');expect(row.pageSubtitles).toContain('Portuguese');
  const trace=newTrace();let stream:ReturnType<typeof indexedStream>;traces.run(trace,()=>{stream=indexedStream(row,q,'aniraws');mediaEvidence(stream!);});
  expect(stream!.languages).toContain('Portuguese (Brazil)');expect(stream!.subtitleLanguages).toContain('Portuguese');expect(stream!.extra?.languages).toBeUndefined();
  expect(toStremioStream(stream!).title).toContain('Áudio indicado:');expect(toStremioStream(stream!).title).toContain('Legendas indicadas:');
  expect(trace.candidates.flatMap(c=>c.evidence||[])).toContainEqual(expect.objectContaining({kind:'audio',language:'Portuguese (Brazil)',source:'page-label',status:'indicated',provider:'Aniraws'}));
 });
 it('sem campo de língua não usa idioma do site nem título da obra como português',()=>{
  const html=fixture('aniraws').replaceAll('task-row-facet-audio','unknown-audio').replaceAll('task-row-facet-subs','unknown-subs');
  const stream=indexedStream(asianIndexPage(html,'aniraws').rows[1]!,q,'aniraws');expect(stream?.languages).toEqual([]);expect(stream?.subtitleLanguages||[]).toEqual([]);
 });
 it('facetas vazias não apagam pistas explícitas de áudio/legenda do release',()=>{
  const row={title:'Overgeared S01E04 [PT-BR Audio] [Subs PT-BR]',hash:'a'.repeat(40),magnet:'magnet:?xt=urn:btih:'+'a'.repeat(40),category:'Anime',pageAudio:[],pageSubtitles:[]};
  const s=indexedStream(row,q,'aniraws');expect(s?.languages).toContain('Portuguese (Brazil)');expect(s?.subtitleLanguages).toContain('PT-BR');
 });
 it('listas adjacentes marcadas DUAL e SUB são pistas separadas de release, sem confirmar faixas',()=>{
  const row={title:'Overgeared S01E04 [DUAL] [JPN PT-BR] [SUB PT-BR ENG]',hash:'a'.repeat(40),magnet:'magnet:?xt=urn:btih:'+'a'.repeat(40),category:'Anime'};
  const stream=indexedStream(row,q,'animetosho');expect(stream?.languages).toContain('Portuguese (Brazil)');expect(stream?.subtitleLanguages).toContain('PT-BR');
  expect(indexedStream({...row,title:'Overgeared S01E04 [DUAL] [MULTISUB] [JPN PT-BR]'},q,'animetosho')?.languages).toEqual([]);
 });
 it('nomes entre parênteses só são aliases quando todos já conhecidos',()=>{
  const row=asianIndexPage(fixture('aniraws'),'aniraws').rows[0]!;
  expect(indexedStream(row,q,'aniraws')).toBeDefined();
  expect(indexedStream({...row,title:row.title.replace('(Overgeared)','(Other Work)')},q,'aniraws')).toBeUndefined();
  expect(indexedStream({...row,title:row.title.replace('(Overgeared)','(Overgeared II)')},q,'aniraws')).toBeUndefined();
 });
 it.each(['Mushoku Tensei (Mushoku Tensei II) S01E06','Mushoku Tensei (Mushoku Tensei | Mushoku Tensei II) S01E06'])('alias conhecido de continuação não passa dentro de parênteses: %s',title=>{
  const row={title,hash:'a'.repeat(40),magnet:'magnet:?xt=urn:btih:'+'a'.repeat(40),category:'Anime'};
  expect(indexedStream(row,{...q,title:'Mushoku Tensei',titleOriginal:undefined,aka:['Mushoku Tensei II'],episode:6},'animetosho')).toBeUndefined();
 });
 it('hash visual contraditório recusa só sua linha e não apaga os demais',()=>{
  const p=asianIndexPage(fixture('aniraws').replace('a'.repeat(40),'c'.repeat(40)),'aniraws');expect(p.rows).toHaveLength(1);expect(p.issues).toContain('PARSE_ERROR');
 });
 it.each(['animetosho','aniraws']as const)('%s não transforma HTML desconhecido em ausência',source=>{
  expect(asianIndexPage('<main>maintenance</main>',source).issues).toEqual(['LAYOUT_UNRECOGNIZED']);
 });
 it('vazios específicos e paginação limitada preservam diagnóstico real',()=>{
  expect(asianIndexPage('<div id="content_c"><div>No items found!</div></div>','animetosho').issues).toEqual([]);
  expect(asianIndexPage('<main><section>No releases match this search</section></main>','aniraws').issues).toEqual([]);
  expect(asianIndexPage(fixture('animetosho').replace('</div>','</div><a href="https://outside.test">Older Entries</a>'),'animetosho').limited).toBe(true);
 });
 it.each(['animetosho','aniraws']as const)('%s só consulta busca fixa com orçamento e sem seguir magnets/hosts',async source=>{
  const f=vi.fn(async(input:string|URL|Request)=>{const u=new URL(String(input));expect(u.origin).toBe(SITES[source].baseUrl);expect(u.pathname).toBe(SITES[source].searchPath);return new Response(fixture(source));});
  const out=await searchSite(SITES[source],source==='aniraws'?q:apo,AbortSignal.timeout(2000),f);expect(out.length).toBeGreaterThan(0);expect(f.mock.calls.length).toBeLessThanOrEqual(5);
 });
 it.each([403,429])('proteção %s respeita recuperação sem rajadas',async status=>{
  for(const source of ['animetosho','aniraws']as const){const f=vi.fn(async()=>new Response('',{status,headers:{'Retry-After':'600'}}));await searchSite(SITES[source],q,AbortSignal.timeout(1000),f);const t=newTrace();await traces.run(t,()=>searchSite(SITES[source],q,AbortSignal.timeout(1000),f));expect(f).toHaveBeenCalledTimes(1);expect(t.sources[0]?.code).toBe('RECOVERING');}
 });
 it('deduplicação conserva contribuição de idiomas e origem da evidência do mesmo hash',()=>{
  const row=asianIndexPage(fixture('aniraws'),'aniraws').rows[1]!;
  const base=indexedStream({...row,pageAudio:undefined,pageSubtitles:undefined},q,'nyaa')!;
  const richer=indexedStream(row,q,'aniraws')!;const merged=mergeNative([base,richer]);expect(merged).toHaveLength(1);expect(merged[0]?.languages).toContain('Portuguese (Brazil)');expect(merged[0]?.provenance).toEqual(['Nyaa','Aniraws']);
  const t=newTrace();traces.run(t,()=>mediaEvidence(merged[0]!));expect(t.candidates[0]?.evidence).toContainEqual(expect.objectContaining({language:'Portuguese (Brazil)',provider:'Aniraws',source:'page-label',status:'indicated'}));
 });
 it('idioma incorporado de release mantém o provedor de origem após deduplicação',()=>{
  const row={title:'Overgeared S01E04',hash:'a'.repeat(40),magnet:'magnet:?xt=urn:btih:'+'a'.repeat(40),category:'Anime',pageAudio:['English']};
  const original=indexedStream(row,q,'aniraws')!;
  const other=indexedStream({...row,title:row.title+' [PT-BR Audio]',pageAudio:undefined},q,'animetosho')!;
  const merged=mergeNative([original,other])[0]!;const t=newTrace();traces.run(t,()=>mediaEvidence(merged));
  expect(t.candidates[0]?.evidence).toContainEqual(expect.objectContaining({language:'Portuguese (Brazil)',provider:'AnimeTosho',source:'release-label',status:'indicated'}));
  expect(t.candidates[0]?.evidence).not.toContainEqual(expect.objectContaining({language:'Portuguese (Brazil)',provider:'Aniraws'}));
 });
 it('seleção vazia não consulta fontes e caches continuam separados',async()=>{
  const f=vi.fn(async(input:string|URL|Request)=>new Response(fixture(new URL(String(input)).host.includes('animetosho')?'animetosho':'aniraws')));
  expect(await createCustomProvider([],f,true).search(q,AbortSignal.timeout(1000))).toEqual([]);expect(f).not.toHaveBeenCalled();
  await createCustomProvider(['aniraws'],f,true).search(q,AbortSignal.timeout(2000));const before=f.mock.calls.length;await createCustomProvider(['animetosho'],f,true).search(apo,AbortSignal.timeout(2000));expect(f.mock.calls.length).toBeGreaterThan(before);
 });
});
