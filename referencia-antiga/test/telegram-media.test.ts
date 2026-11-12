import {afterEach,describe,it,expect,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve,basename} from 'node:path';
import type {AddressInfo} from 'node:net';
import {createApp} from '../src/server.js';
import {ProfileStore} from '../src/profiles.js';
import {TelegramAccount} from '../src/telegram-account.js';
import type {TelegramAdapter,TelegramFile} from '../src/telegram-adapter.js';
import type {SecretStore} from '../src/telegram-vault.js';
import {normalizeConfig} from '../src/config.js';
import {byteRange} from '../src/telegram-media.js';
import type {StreamQuery} from '../src/types.js';

const closers:(()=>Promise<void>)[]=[];
afterEach(async()=>{await Promise.all(closers.splice(0).map(close=>close()));});
class Store implements SecretStore {
    values=new Map<string,unknown>();
    get<T>(id:string){return structuredClone(this.values.get(id)) as T|undefined;}
    async set(id:string,value:unknown){if(value===undefined)this.values.delete(id);else this.values.set(id,structuredClone(value));}
}
const q:StreamQuery={type:'series',rawId:'tt1234567:1:2',idKind:'imdb',id:'tt1234567',title:'Aurora de Vidro',season:1,episode:2};
async function fixture(){
    const dir=await mkdtemp(join(tmpdir(),'atlas-tg-media-'));
    const profiles=await ProfileStore.open(join(dir,'profiles.json'));
    const config=normalizeConfig({streamType:'http',contentLanguagePolicy:'portuguese-with-asian-subtitles'});
    const id=await profiles.save({config,torboxApiKey:''});
    const store=new Store();
    const channel={key:'private-channel-fixture',access:'private-access-fixture',token:'selected-channel-fixture',name:'Canal de teste'};
    await store.set(id,{credentials:{apiId:1234,apiHash:'a'.repeat(32),session:'synthetic-session'},channels:[channel],selected:[channel.token]});
    let file:TelegramFile={messageId:17,documentId:'document-fixture',filename:'Aurora.de.Vidro.S01E02.Dublado.PT-BR.mp4',text:'Áudio: Português brasileiro',size:10,height:1080};
    const data=Buffer.from('0123456789');let hold=false,aborted=false,short=false;
    const downloads:{start:number;end:number}[]=[];
    const adapter:TelegramAdapter={login:vi.fn(),channels:vi.fn(),search:vi.fn(async()=>[]),inspect:vi.fn(async()=>[{messageId:17,text:file.text,links:[],file:structuredClone(file)}]),message:vi.fn(async()=>({messageId:17,text:file.text,links:[],file:structuredClone(file)})),logout:vi.fn(),close:vi.fn(),
        download:async function*(_channel,_message,_expected,start,end,signal){
            downloads.push({start,end});
            try{
                signal.throwIfAborted();yield data.subarray(start,Math.min(end+1,start+4));
                if(hold)await new Promise<void>((resolve,reject)=>{if(signal.aborted)return reject(signal.reason);signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
                if(!short&&end>=start+4)yield data.subarray(start+4,end+1);
            }finally{aborted=signal.aborted;}
        }};
    const account=new TelegramAccount(store,()=>adapter);
    const app=createApp({providers:[],resolve:async()=>q},{profiles,telegramAccount:account});
    await new Promise<void>(resolve=>app.listen(0,'127.0.0.1',resolve));
    const base=`http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    closers.push(async()=>{app.closeAllConnections();await new Promise<void>(resolve=>app.close(()=>resolve()));await account.close();expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));expect(basename(dir)).toMatch(/^atlas-tg-media-/);await rm(dir,{recursive:true,force:true});});
    const response=await fetch(`${base}/${id}/stream/series/${q.rawId}.json`);
    const body=await response.json();expect(body.streams).toHaveLength(1);
    return{account,adapter,id,base,body,config,url:body.streams[0].url as string,downloads,change:(change:Partial<TelegramFile>)=>{file={...file,...change};},hold:()=>{hold=true;},short:()=>{short=true;},aborted:()=>aborted,channel};
}

describe('intervalos HTTP',()=>{
    it.each([['bytes=2-5',{start:2,end:5,partial:true}],['bytes=8-99',{start:8,end:9,partial:true}],['bytes=4-',{start:4,end:9,partial:true}],['bytes=-3',{start:7,end:9,partial:true}],['bytes=-100',{start:0,end:9,partial:true}]] as const)('interpreta %s', (header,expected)=>expect(byteRange(header,10)).toEqual(expected));
    it.each(['bytes=','bytes=-0','bytes=10-','bytes=5-2','bytes=0-1,3-4','items=1-2','bytes=-1-2','bytes=9007199254740993-','bytes=1.2-3'])('recusa intervalo inválido: %s',header=>expect(byteRange(header,10)).toBeUndefined());
});

describe('arquivo Telegram → addon → HTTP, sem conta real',()=>{
    it('HEAD e GET simultâneos compartilham revalidação e entregam o intervalo',async()=>{
        const f=await fixture(),post=await f.adapter.message!(f.channel,17);let release!:(value:typeof post)=>void;
        vi.mocked(f.adapter.message!).mockClear().mockImplementationOnce(()=>new Promise(resolve=>{release=resolve;}));
        const opening=vi.spyOn(f.account,'open');const head=fetch(f.url,{method:'HEAD'});await vi.waitFor(()=>expect(f.adapter.message).toHaveBeenCalledTimes(1));
        const get=fetch(f.url,{headers:{Range:'bytes=2-5'}});await vi.waitFor(()=>expect(opening).toHaveBeenCalledTimes(2));release(post);
        const [h,g]=await Promise.all([head,get]);expect(h.status).toBe(200);expect(await h.text()).toBe('');expect(g.status).toBe(206);expect(await g.text()).toBe('2345');expect(f.adapter.message).toHaveBeenCalledTimes(1);expect(f.downloads).toEqual([{start:2,end:5}]);
    });
    it('cancelar um consumidor preserva outro e não fecha a conexão compartilhada',async()=>{
        const f=await fixture(),selection=(await f.account.streams(f.id,q,f.config,new AbortController().signal))[0]!.telegramSource!;
        const post=await f.adapter.message!(f.channel,17);let release!:(value:typeof post)=>void;let bounded:AbortSignal|undefined;
        vi.mocked(f.adapter.message!).mockClear().mockImplementationOnce((_channel,_id,signal)=>{bounded=signal;return new Promise(resolve=>{release=resolve;});});
        const cancelled=new AbortController(),first=f.account.open(f.id,selection,cancelled.signal);const rejected=expect(first).rejects.toThrow();await vi.waitFor(()=>expect(bounded).toBeDefined());
        const second=f.account.open(f.id,selection,new AbortController().signal);cancelled.abort();await rejected;expect(bounded!.aborted).toBe(false);release(post);
        expect(await second).toMatchObject({size:10});expect(f.adapter.close).not.toHaveBeenCalled();expect(f.adapter.message).toHaveBeenCalledTimes(1);
    });
    it('cancelar todos interrompe a consulta e permite nova revalidação; perfil alterado revoga a pendente',async()=>{
        const f=await fixture(),selection=(await f.account.streams(f.id,q,f.config,new AbortController().signal))[0]!.telegramSource!;
        let bounded:AbortSignal|undefined;
        vi.mocked(f.adapter.message!).mockImplementationOnce((_channel,_id,signal)=>{bounded=signal;return new Promise(()=>{});});
        const cancel=new AbortController(),first=f.account.open(f.id,selection,cancel.signal);const rejected=expect(first).rejects.toThrow();await vi.waitFor(()=>expect(bounded).toBeDefined());cancel.abort();await rejected;await vi.waitFor(()=>expect(bounded!.aborted).toBe(true));
        expect(await f.account.open(f.id,selection,new AbortController().signal)).toMatchObject({size:10});expect(f.adapter.close).not.toHaveBeenCalled();
        bounded=undefined;vi.mocked(f.adapter.message!).mockImplementationOnce((_channel,_id,signal)=>{bounded=signal;return new Promise(()=>{});});
        const pending=f.account.open(f.id,selection,new AbortController().signal);const revoked=expect(pending).rejects.toMatchObject({reason:'expired'});await vi.waitFor(()=>expect(bounded).toBeDefined());f.account.profileUpdated(f.id);await revoked;expect(bounded!.aborted).toBe(true);
    });
    it('busca não lê mídia; HEAD revalida sem download; GET entrega somente os bytes pedidos',async()=>{
        const f=await fixture();
        expect(f.downloads).toEqual([]);
        expect(JSON.stringify(f.body)).not.toMatch(/document-fixture|private-channel|private-access|synthetic-session|telegramSource|messageId/);
        const head=await fetch(f.url,{method:'HEAD'});expect(head.status).toBe(200);expect(head.headers.get('content-length')).toBe('10');expect(head.headers.get('accept-ranges')).toBe('bytes');expect(await head.text()).toBe('');expect(f.downloads).toEqual([]);
        const headRange=await fetch(f.url,{method:'HEAD',headers:{Range:'bytes=2-5'}});expect(headRange.status).toBe(200);expect(headRange.headers.get('content-length')).toBe('10');expect(f.downloads).toEqual([]);
        const response=await fetch(f.url,{headers:{Range:'bytes=2-5'}});
        expect(response.status).toBe(206);expect(response.headers.get('content-range')).toBe('bytes 2-5/10');expect(response.headers.get('content-length')).toBe('4');expect(await response.text()).toBe('2345');expect(f.downloads).toEqual([{start:2,end:5}]);
        const suffix=await fetch(f.url,{headers:{Range:'bytes=-3'}});expect(suffix.status).toBe(206);expect(await suffix.text()).toBe('789');
    });
    it('416 não lê mídia; If-Range diferente solicita arquivo inteiro',async()=>{
        const f=await fixture();
        const invalid=await fetch(f.url,{headers:{Range:'bytes=99-100'}});expect(invalid.status).toBe(416);expect(invalid.headers.get('content-range')).toBe('bytes */10');expect(f.downloads).toEqual([]);
        const full=await fetch(f.url,{headers:{Range:'bytes=2-3','If-Range':'"different"'}});expect(full.status).toBe(200);expect(await full.text()).toBe('0123456789');
    });
    it.each([{documentId:'replacement-fixture'},{size:11},{filename:'Aurora.de.Vidro.S01E03.PT-BR.mp4'},{text:'Áudio: Inglês, sem áudio português'}])('revalidação rejeita arquivo alterado antes dos bytes: %j',async change=>{
        const f=await fixture();f.change(change);const response=await fetch(f.url);expect(response.status).toBe(410);expect(f.downloads).toEqual([]);expect(await response.text()).not.toMatch(/document-fixture|replacement|private-access/);
    });
    it('remover canal revoga ticket sem nova consulta de mensagem',async()=>{
        const f=await fixture();await f.account.select(f.id,[]);const before=vi.mocked(f.adapter.message!).mock.calls.length;
        expect((await fetch(f.url)).status).toBe(410);expect(vi.mocked(f.adapter.message!).mock.calls.length).toBe(before);expect(f.downloads).toEqual([]);
    });
    it('salvar perfil pela API revoga seleção e tickets existentes',async()=>{
        const f=await fixture();const html=await(await fetch(`${f.base}/${f.id}/configure`)).text();const csrf=html.match(/"csrf":"([a-f\d]+)"/)?.[1];expect(csrf).toBeTruthy();
        const saved=await fetch(f.base+'/api/profiles',{method:'POST',headers:{Origin:f.base,'Content-Type':'application/json','X-Config-Token':csrf!},body:JSON.stringify({profileId:f.id,config:{st:'http'},tmdbKey:'',torboxApiKey:''})});expect(saved.status).toBe(201);
        expect((await fetch(f.url)).status).toBe(410);expect(f.downloads).toEqual([]);
    });
    it('retirar canal interrompe transferência em andamento',async()=>{
        const f=await fixture();f.hold();const response=await fetch(f.url);expect(response.status).toBe(200);const reader=response.body!.getReader();expect((await reader.read()).value?.length).toBe(4);
        await f.account.select(f.id,[]);await expect(reader.read()).rejects.toThrow();await vi.waitFor(()=>expect(f.aborted()).toBe(true));
    });
    it('arquivo truncado encerra a resposta sem anunciar entrega completa',async()=>{
        const f=await fixture();f.short();const response=await fetch(f.url);await expect(response.text()).rejects.toThrow();
        const health=await(await fetch(`${f.base}/${f.id}/health`)).json();expect(health.lastPlayback.state).toBe('failed');
    });
    it('desconectar invalida referências sem novo download',async()=>{
        const f=await fixture();await f.account.disconnect(f.id);expect((await fetch(f.url)).status).toBe(410);expect(f.downloads).toEqual([]);
    });
});
