import {describe,it,expect,vi} from 'vitest';
import {getEventListeners} from 'node:events';
import {PublicReader} from '../src/providers/public-http.js';
import {TelegramPublicClient,publicReferences} from '../src/providers/telegram-public.js';
import {PUBLIC_CHANNELS} from '../src/providers/public-channels.js';
import {normalizeConfig,encodeConfig} from '../src/config.js';
import {createApp} from '../src/server.js';
import {newTrace,traces} from '../src/trace.js';
import type {StreamQuery,Stream} from '../src/types.js';
const WEI_CONTROL={id:'tt1234567',title:'Sample Show',page:'https://weifansub.com.br/2026/10/24/sample-show/'};
const q:StreamQuery={type:'series',idKind:'imdb',id:WEI_CONTROL.id,rawId:WEI_CONTROL.id+':1:1',season:1,episode:1,title:WEI_CONTROL.title,year:2026};
const id='Abcd1234',filename='WEI FANSUB - SAMPLE_SHOW_EP01.mp4';
const selection={source:'wei' as const,fileId:id,filename,size:123456,episode:1,season:1,page:WEI_CONTROL.page,workTitle:WEI_CONTROL.title,workNames:[WEI_CONTROL.title],workId:WEI_CONTROL.id};
const preview=(body='',extra='')=>'<form class="tgme_header_search_form"></form><div class="tgme_channel_history"><div class="tgme_widget_message"><div class="tgme_widget_message_text">'+body+'</div>'+extra+'</div></div>';
const signal=()=>new AbortController().signal;
describe('Shared public discovery',()=>{
 it('cancela todos os canais sem acumular listeners no chamador nem cancelar outro consumidor',async()=>{
  let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve;});const f=vi.fn(async()=>{await wait;return new Response(preview(q.title));});
  const client=new TelegramPublicClient(new PublicReader(f as typeof fetch),{search:vi.fn(async()=>[]),resolve:vi.fn()});const controller=new AbortController();
  const first=client.search(q,controller.signal,PUBLIC_CHANNELS),second=client.search(q,signal(),PUBLIC_CHANNELS);
  expect(getEventListeners(controller.signal,'abort').length).toBeLessThanOrEqual(1);controller.abort();expect(await first).toEqual([]);expect(getEventListeners(controller.signal,'abort')).toHaveLength(0);
  release();expect(await second).toEqual([]);expect(f).toHaveBeenCalledTimes(PUBLIC_CHANNELS.length);
 });
 it('keeps invitations and Telegram file notices out of playable output',async()=>{const f=vi.fn(async()=>new Response(preview(`${q.title} Dublado <a href="https://t.me/+PRIVATE">Acessar</a>`,'<span class="tgme_widget_message_document_title">Episode.mp4</span>')));const wei={search:vi.fn(async()=>[]),resolve:vi.fn()};const client=new TelegramPublicClient(new PublicReader(f as typeof fetch),wei);expect(await client.search(q,signal(),['cafedoramas'])).toEqual([]);expect(f.mock.calls).toHaveLength(1);expect(wei.search).not.toHaveBeenCalled();});
 it('recognizes negation and never converts Portuguese subtitle wording into audio',()=>{expect(publicReferences(preview(q.title+' apenas legendados, não temos dublados'),'elitefansuboficial',q)[0]?.dubbed).toBe('denied');expect(publicReferences(preview(q.title+' legendado em PT-BR'),'weifansub',q)[0]?.dubbed).toBe('unknown');expect(publicReferences(preview('Another Work Dublado'),'weifansub',q)).toEqual([]);});
 it('reports unavailable preview as a failure, not proof of absence',()=>{expect(()=>publicReferences('<h1>Join Telegram</h1>','weifansub',q)).toThrow();});
 it('searches Portuguese before catalog aliases within the shared 24-page budget',async()=>{const f=vi.fn(async(_url:string)=>new Response(preview()));const client=new TelegramPublicClient(new PublicReader(f as typeof fetch),{search:vi.fn(async()=>[]),resolve:vi.fn()});await client.search({...q,titlePt:'Quatro Corações'},signal(),PUBLIC_CHANNELS);expect(f.mock.calls).toHaveLength(24);expect(new URL(f.mock.calls[0]![0]).searchParams.get('q')).toBe('Quatro Corações');expect(f.mock.calls.every(([u])=>new URL(u).hostname==='t.me')).toBe(true);});
 it('shares and reuses public page reads, but validates media separately',async()=>{const f=vi.fn(async()=>new Response(preview(q.title)));const wei={search:vi.fn(async()=>[]),resolve:vi.fn()};const client=new TelegramPublicClient(new PublicReader(f as typeof fetch),wei);await Promise.all([client.search(q,signal(),['weifansub']),client.search(q,signal(),['weifansub'])]);await client.search(q,signal(),['weifansub']);expect(f.mock.calls).toHaveLength(1);expect(wei.search).toHaveBeenCalledTimes(3);});
 it('keeps a valid route when another preview fails and records partial coverage',async()=>{const f=vi.fn(async(url:string)=>new Response(url.includes('cafedoramas')?'blocked':preview(q.title),{status:url.includes('cafedoramas')?403:200}));const stream:Stream={provider:'Wei',name:filename,httpSource:selection};const client=new TelegramPublicClient(new PublicReader(f as typeof fetch),{search:vi.fn(async()=>[stream,stream]),resolve:vi.fn()});const trace=newTrace();await traces.run(trace,async()=>expect(await client.search(q,signal(),['weifansub','cafedoramas'])).toHaveLength(1));expect(trace.services['telegram-public']).toBe('partial');expect(trace.counts.telegramPublicFailures).toBe(1);expect(JSON.stringify(trace)).not.toContain('pixeldrain.com');});
 it('one caller abort does not cancel another shared preview',async()=>{let release!:()=>void;const wait=new Promise<void>(r=>release=r);const f=vi.fn(async()=>{await wait;return new Response(preview(q.title));});const client=new TelegramPublicClient(new PublicReader(f as typeof fetch),{search:vi.fn(async()=>[]),resolve:vi.fn()});const c=new AbortController();const a=client.search(q,c.signal,['cafedoramas']);const b=client.search(q,signal(),['cafedoramas']);c.abort();release();expect(await a).toEqual([]);expect(await b).toEqual([]);expect(f.mock.calls).toHaveLength(1);});
});
describe('Wei HTTP delivery through Atlas',()=>{
 async function run(work:(base:string,client:any)=>Promise<void>){
  const client={search:vi.fn(async()=>[{provider:'Wei / Pixeldrain',name:filename,httpSource:selection,sizeBytes:selection.size,display:{release:WEI_CONTROL.title,filename,delivery:'http'}} as Stream]),resolve:vi.fn(async()=>`https://pixeldrain.com/api/file/${id}`)};
  const app=createApp({providers:[],telegramPublic:client,wei:client,resolve:async()=>q});await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${(app.address()as any).port}`;
  try{await work(base,client);}finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}
 }
 const segment=(patch={})=>encodeConfig(normalizeConfig({hs:['telegram-public'],tc:['weifansub'],...patch}));
 it('returns opaque HTTP tickets, resolves GET/HEAD, hides host identifier in search',()=>run(async(base,client)=>{const j=await(await fetch(`${base}/${segment()}/stream/series/${q.rawId}.json`)).json();expect(j.streams).toHaveLength(1);const s=j.streams[0];expect(s.name).toContain('HTTP');expect(JSON.stringify(s)).not.toContain(id);expect(s.httpSource).toBeUndefined();expect(client.resolve).not.toHaveBeenCalled();for(const method of ['GET','HEAD'])expect((await fetch(s.url,{method,redirect:'manual'})).status).toBe(302);expect((await fetch(s.url,{method:'POST'})).status).toBe(405);}));
 it('respects audio and P2P filters, source off and channel off',()=>run(async(base)=>{for(const patch of [{al:['Portuguese']},{st:'p2p'},{hs:[]},{tc:[]}])expect((await(await fetch(`${base}/${segment(patch)}/stream/series/${q.rawId}.json`)).json()).streams).toEqual([]);}));
 it('hides upstream error details',()=>run(async(base,client)=>{const s=(await(await fetch(`${base}/${segment()}/stream/series/${q.rawId}.json`)).json()).streams[0];client.resolve.mockRejectedValue(new Error('PRIVATE_LINK'));const r=await fetch(s.url,{redirect:'manual'});expect(r.status).toBe(502);expect(await r.text()).not.toContain('PRIVATE');}));
});
