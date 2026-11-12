import {describe,it,expect,vi} from 'vitest';
import {TorBox} from '../src/torbox.js';
const hash='a'.repeat(40);
describe('pausa TorBox compartilhada por conta',()=>{
    it('429 pausa todos os caminhos/instâncias equivalentes, sem repetir ou criar torrents',async()=>{
        let now=Date.parse('2026-10-26T06:00:00Z');
        const api=vi.fn(async()=>new Response('private upstream data',{status:429,headers:{'retry-after':'60'}}));
        const a=new TorBox('same-key',api,()=>now),b=new TorBox('same-key',api,()=>now);
        expect((await a.inspect([hash])).size).toBe(0);
        await expect(b.resolve('magnet:?xt=urn:btih:'+hash,hash)).rejects.toMatchObject({reason:'rate-limited',retryAt:now+60000});
        await expect(b.inspectPreparation(hash)).rejects.toMatchObject({reason:'rate-limited'});
        expect(api).toHaveBeenCalledTimes(1);
        now+=61000;await a.inspect([hash]);expect(api).toHaveBeenCalledTimes(2);
    });
    it('outra conta continua funcionando no mesmo transporte',async()=>{
        const api=vi.fn(async(_input:unknown,init?:RequestInit)=>new Headers(init?.headers).get('authorization')==='Bearer a'?new Response('',{status:429}):Response.json({success:true,data:[]}));
        await new TorBox('a',api).inspect([hash]);
        const result=await new TorBox('b',api).inspect([hash]);
        expect(result.get(hash)).toMatchObject({cached:false});expect(api).toHaveBeenCalledTimes(2);
    });
    it.each([null,'invalid','-1','0','999999999999999999999999999999'])('usa pausa local quando Retry-After é inválido/ausente: %s',async value=>{
        let now=1000;
        const api=vi.fn(async()=>new Response('',{status:429,headers:value?{'retry-after':value}:{}}));
        const client=new TorBox('key',api,()=>now);
        await client.inspect([hash]);
        const expected=value==='0'?1000:31000;
        if(value==='0'){now+=1;await client.inspect([hash]);expect(api).toHaveBeenCalledTimes(2);return;}
        await expect(client.resolve('magnet:?xt=urn:btih:'+hash,hash)).rejects.toMatchObject({reason:'rate-limited',retryAt:expected});
        expect(api).toHaveBeenCalledTimes(1);
    });
    it('aceita data HTTP e preserva cache positivo já observado durante pausa',async()=>{
        const now=Date.parse('2026-10-26T06:00:00Z');let calls=0;
        const api=vi.fn(async()=>++calls===1?Response.json({success:true,data:[{hash,files:[]}]}):new Response('',{status:429,headers:{'retry-after':'Mon, 26 Oct 2026 06:02:00 GMT'}}));
        const client=new TorBox('key',api,()=>now);
        await client.inspect([hash]);await client.inspect(['b'.repeat(40)]);
        expect((await client.inspect([hash])).get(hash)?.cached).toBe(true);
        await expect(client.resolve('magnet:?xt=urn:btih:'+hash,hash)).rejects.toMatchObject({reason:'rate-limited',retryAt:now+120000});
        expect(api).toHaveBeenCalledTimes(2);
    });
});
