import {afterEach,describe,it,expect,vi} from 'vitest';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,dirname,basename,join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {openTelegramStore,TelegramVault,type SecretCodec} from '../src/telegram-vault.js';
import {TelegramAccount} from '../src/telegram-account.js';
import {ProfileStore} from '../src/profiles.js';
import {normalizeConfig} from '../src/config.js';
import {createApp} from '../src/server.js';

const closers:(()=>Promise<void>)[]=[];
afterEach(async()=>{await Promise.all(closers.splice(0).map(close=>close()));});
async function directory(){const dir=await mkdtemp(join(tmpdir(),'atlas-tg-availability-'));closers.push(async()=>{expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));expect(basename(dir)).toMatch(/^atlas-tg-availability-/);await rm(dir,{recursive:true,force:true});});return dir;}
const identityCodec:SecretCodec={protect:async b=>b,unprotect:async b=>b};

describe('integração opcional indisponível não impede o addon',()=>{
    it('plataforma simulada sem codec não lê/grava nem tenta login',async()=>{
        const file=join(await directory(),'vault');const original=Buffer.from('opaque-old-vault-fixture');await writeFile(file,original);
        const codec={available:false,protect:vi.fn(),unprotect:vi.fn()};
        const store=await openTelegramStore(file,codec);expect(store.available).toBe(false);expect(store.unavailableReason).toBe('platform');
        const factory=vi.fn();const account=new TelegramAccount(store,factory);
        expect(account.status('profile')).toMatchObject({available:false,connected:false,step:'unavailable'});
        await expect(account.begin('profile',{apiId:1234,apiHash:'a'.repeat(32),phone:'+5511999999999'})).rejects.toThrow('preservado');
        await expect(store.set('profile',{})).rejects.toThrow('Nenhum arquivo');expect(factory).not.toHaveBeenCalled();expect(codec.protect).not.toHaveBeenCalled();expect(codec.unprotect).not.toHaveBeenCalled();expect(await readFile(file)).toEqual(original);await account.close();
    });
    it('cofre corrompido permanece byte a byte e não vira armazenamento vazio gravável',async()=>{
        const file=join(await directory(),'vault');const original=Buffer.from('corrupted-fixture');await writeFile(file,original);
        await expect(TelegramVault.open(file,identityCodec)).rejects.toThrow('Nenhum dado foi sobrescrito');
        const store=await openTelegramStore(file,identityCodec);expect(store.available).toBe(false);expect(store.unavailableReason).toBe('vault');await expect(store.set('profile',{})).rejects.toThrow('preservado');expect(await readFile(file)).toEqual(original);
    });
    it('codec suportado conserva persistência e backup normais',async()=>{
        const file=join(await directory(),'vault');const first=await openTelegramStore(file,identityCodec);expect(first.available).toBe(true);await first.set('profile',{value:'synthetic'});const old=await readFile(file);await first.set('profile',{value:'updated'});expect(await readFile(file+'.backup')).toEqual(old);const reopened=await openTelegramStore(file,identityCodec);expect(reopened.get('profile')).toEqual({value:'updated'});
    });
    it('manifest, configuração e outra fonte HTTP continuam com cofre indisponível',async()=>{
        const dir=await directory();const profiles=await ProfileStore.open(join(dir,'profiles.json'));const id=await profiles.save({config:normalizeConfig({st:'http'}),torboxApiKey:''});
        const store=await openTelegramStore(join(dir,'vault'),{...identityCodec,available:false});const account=new TelegramAccount(store,vi.fn());
        const app=createApp({providers:[{id:'fixture',search:async()=>[{provider:'Fixture',name:'Obra',url:'https://media.example/video.mp4',languages:['Portuguese']}]}],resolve:async q=>({...q,title:'Obra'})},{profiles,telegramAccount:account});
        await new Promise<void>(resolve=>app.listen(0,'127.0.0.1',resolve));closers.push(async()=>{app.closeAllConnections();await new Promise<void>(resolve=>app.close(()=>resolve()));await account.close();});
        const base=`http://127.0.0.1:${(app.address() as AddressInfo).port}`;expect((await fetch(`${base}/${id}/manifest.json`)).status).toBe(200);const html=await(await fetch(`${base}/${id}/configure`)).text();expect(html).toContain('"telegramConfigured":false');
        const result=await(await fetch(`${base}/${id}/stream/movie/tt1234567.json`)).json();expect(result.streams).toHaveLength(1);expect(result.streams[0].url).toBe('https://media.example/video.mp4');
        const health=await(await fetch(`${base}/${id}/health`)).json();expect(health.status).toBe('ok');expect(health.lastSearch.providerFailures).toBe(0);
    });
});
