import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { normalizeConfig, encodeConfig, decodeConfig } from '../src/config.js';
import { applyFilters, sortStreams } from '../src/filter.js';
import { handleStream } from '../src/handler.js';
import type { Stream } from '../src/types.js';

const stream=(name:string,languages?:string[],subtitles?:string[]):Stream=>({provider:'fixture',name,url:'https://synthetic.test/'+name,languages,subtitleLanguages:subtitles});

describe('áudios obrigatórios separados da preferência',()=>{
 it('mantém perfis antigos sem filtro e conserva a ordem ao salvar/reabrir',()=>{
  expect(decodeConfig('').requiredAudioLanguages).toEqual([]);
  expect(applyFilters([stream('unknown')],normalizeConfig())).toHaveLength(1);
  const cfg=normalizeConfig({al:['Portuguese (Brazil)','Japanese'],l:['Japanese','Portuguese (Brazil)']});
  expect(decodeConfig(encodeConfig(cfg))).toEqual(cfg);
  expect(JSON.parse(Buffer.from(encodeConfig(cfg),'base64url').toString())).toMatchObject({al:['Portuguese (Brazil)','Japanese'],l:['Japanese','Portuguese (Brazil)']});
 });
 it('usa OR entre os áudios permitidos, incluindo Dual que contenha um deles',()=>{
  const cfg=normalizeConfig({al:['Portuguese (Brazil)','Japanese','Chinese']});
  const items=[stream('dual',['Portuguese (Brazil)','English']),stream('ja',['Japanese']),stream('zh',['Chinese']),stream('en',['English']),stream('unknown')];
  expect(applyFilters(items,cfg).map(s=>s.name)).toEqual(['dual','ja','zh']);
 });
 it('PT-BR não é comprovado por português genérico, PT-PT nem legenda brasileira',()=>{
  const rejected:string[]=[];
  const items=[stream('generic',['Portuguese']),stream('pt',['Portuguese (Portugal)']),stream('sub',['English'],['PT-BR']),stream('unknown'),stream('br',['Portuguese (Brazil)'])];
  expect(applyFilters(items,normalizeConfig({al:['Portuguese (Brazil)']}),(_s,code)=>rejected.push(code)).map(s=>s.name)).toEqual(['br']);
  expect(rejected).toEqual(Array(4).fill('AUDIO_LANGUAGE_REQUIRED'));
 });
 it('Português genérico solicitado aceita as variantes indicadas sem fabricar PT-BR',()=>{
  const items=[stream('generic',['Portuguese']),stream('br',['Portuguese (Brazil)']),stream('pt',['Portuguese (Portugal)']),stream('en',['English'])];
  expect(applyFilters(items,normalizeConfig({al:['Portuguese']})).map(s=>s.name)).toEqual(['generic','br','pt']);
 });
 it('prioridade não permite burlar o filtro obrigatório',()=>{
  const cfg=normalizeConfig({al:['Japanese'],l:['English','Japanese']});
  expect(sortStreams(applyFilters([stream('en',['English']),stream('ja',['Japanese'])],cfg),cfg).map(s=>s.name)).toEqual(['ja']);
 });
 it('normaliza códigos explícitos recebidos de provedores no filtro de áudio',()=>{
  expect(applyFilters([stream('br',['pt_BR']),stream('ja',['jpn']),stream('en',['eng'])],normalizeConfig({al:['Portuguese (Brazil)','Japanese']})).map(s=>s.name)).toEqual(['br','ja']);
 });
 it('o caminho de entrega aplica o filtro antes da preferência e publica o motivo de rejeição',async()=>{
  const result=await handleStream(encodeConfig(normalizeConfig({al:['Portuguese (Brazil)'],l:['English'],lh:1})),'series','tt1196946:5:5',{
   resolve:async q=>q,providers:[{id:'fixture',search:async()=>[stream('en',['English']),stream('sub',['English'],['PT-BR']),stream('br',['Portuguese (Brazil)'])]}],
  });
  expect(result.streams).toHaveLength(1);expect(result.streams[0]!.url).toBe('https://synthetic.test/br');
 });
});

it('a função real da página numera, reordena por setas e renumera após remoção',async()=>{
 const html=await readFile(new URL('../src/configure.html',import.meta.url),'utf8');
 const source=html.slice(html.indexOf('function refreshAudioOrder('),html.indexOf('const languagePolicy='));
 class Node {
  children:Node[]=[];textContent='';className='';disabled=false;type='';onclick?:()=>void;attrs:Record<string,string>={};
  appendChild(node:Node){this.children.push(node);return node;}
  replaceChildren(){this.children=[];}
  setAttribute(key:string,value:string){this.attrs[key]=value;}
 }
 const field=new Node();
 const labels=['Portuguese (Brazil)','Japanese'].map(language=>({input:{dataset:{language}},lastChild:{textContent:''},querySelector(){return this.input;}}));
 Object.assign(field,{querySelector:()=>field.children.find(n=>n.className==='audio-order'),querySelectorAll:()=>labels});
 const state={l:['Portuguese (Brazil)','Japanese']};let renders=0;
 const ctx:any={state,render:()=>{renders++;},document:{querySelector:()=>field,createElement:()=>new Node()}};
 runInNewContext(source,ctx);ctx.refreshAudioOrder();
 const list=field.children[0]!;
 expect(list.children.map(n=>n.children[0]!.textContent)).toEqual(['1 PT-BR','2 Japonês']);
 expect(list.children[0]!.children[1]!.disabled).toBe(true);
 list.children[1]!.children[1]!.onclick!();
 expect(state.l).toEqual(['Japanese','Portuguese (Brazil)']);
 expect(list.children.map(n=>n.children[0]!.textContent)).toEqual(['1 Japonês','2 PT-BR']);
 expect(renders).toBe(1);
 state.l.splice(0,1);ctx.refreshAudioOrder();
 expect(list.children.map(n=>n.children[0]!.textContent)).toEqual(['1 PT-BR']);
 expect(labels[0]!.lastChild.textContent).toBe(' 1 PT-BR');
 expect(labels[1]!.lastChild.textContent).toBe(' Japonês');
});
