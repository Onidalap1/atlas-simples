import {describe,it,expect,vi} from 'vitest';
import {allowedBluDVRequest,createBluDVBrowserFetch,bluDVChallenge} from '../src/providers/bludv-browser.js';
import {SITES,searchSite} from '../src/providers/sites.js';
import {BLUDV_ORIGIN as origin} from '../src/providers/bludv-public-post.js';

describe('leitor opcional de navegador BluDV',()=>{
    it.each(['http://bludvfilmes2.xyz/','https://evil.test/','https://bludvfilmes2.xyz.evil.test/','https://user:pass@bludvfilmes2.xyz/','https://bludvfilmes2.xyz:7000/','file:///C:/private','https://bludvfilmes2.xyz/gate/go/123','https://bludvfilmes2.xyz/wp-admin/'])('recusa rede fora do contrato: %s',url=>{expect(allowedBluDVRequest(url)).toBe(false);});
    it('bloqueia mídia e envios; permite imagens e recursos de verificação normais',()=>{
        expect(allowedBluDVRequest(origin+'/media.mp4','media')).toBe(false);
        expect(allowedBluDVRequest(origin+'/submit','xhr','POST')).toBe(false);
        expect(allowedBluDVRequest(origin+'/image.png','image')).toBe(true);
        expect(allowedBluDVRequest(origin+'/cdn-cgi/challenge-platform/h/b/flow/fixture','fetch','POST')).toBe(true);
        expect(allowedBluDVRequest('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/flow/fixture','xhr','POST')).toBe(true);
        expect(allowedBluDVRequest(origin+'/cdn-cgi/challenge-platform/fixture','document','POST')).toBe(false);
        expect(allowedBluDVRequest(origin+'/wp-json/wp/v2/posts/123','fetch','POST')).toBe(false);
        expect(allowedBluDVRequest('https://challenges.cloudflare.com/turnstile/v0/api.js','script')).toBe(true);
    });
    it('isola fonte opcional e preserva HTTP das demais fontes',async()=>{
        const fallback=vi.fn(async()=>new Response('normal'));
        const read=vi.fn(async(url:string)=>({body:'<main>Fonte</main>',status:200,url}));
        const reader=createBluDVBrowserFetch({read},fallback);
        expect(await(await reader.fetch('https://redestorrents.com/')).text()).toBe('normal');
        expect(await(await reader.fetch(origin+'/?s=obra')).text()).toContain('Fonte');
        expect(read).toHaveBeenCalledTimes(1);expect(fallback).toHaveBeenCalledTimes(1);await reader.close();
    });
    it('revalida página após TTL e não compartilha cache entre leitores',async()=>{
        let now=1000;let version=0;
        const read=vi.fn(async(url:string)=>({body:'<main>'+ ++version+'</main>',status:200,url}));
        const a=createBluDVBrowserFetch({read,now:()=>now});
        const b=createBluDVBrowserFetch({read,now:()=>now});
        expect(await(await a.fetch(origin+'/obra/')).text()).toContain('1');
        expect(await(await a.fetch(origin+'/obra/')).text()).toContain('1');
        expect(await(await b.fetch(origin+'/obra/')).text()).toContain('2');
        now+=61000;expect(await(await a.fetch(origin+'/obra/')).text()).toContain('3');
        expect(read).toHaveBeenCalledTimes(3);
    });
    it('429 preserva pausa declarada sem reler ou transformar falha em vazio',async()=>{
        let now=1000;let calls=0;
        const reader=createBluDVBrowserFetch({now:()=>now,read:async url=>{calls++;return{url,body:'limited',status:429,retryAfter:'60'};}});
        await expect(reader.fetch(origin+'/')).rejects.toMatchObject({code:'RATE_LIMITED',retryAt:61000});
        now+=2000;await expect(reader.fetch(origin+'/')).rejects.toMatchObject({code:'RECOVERING',retryAt:61000});expect(calls).toBe(1);
    });
    it.each([
        {url:'https://evil.test/',body:'redirect',status:200,code:'REDIRECT_BLOCKED'},
        {url:'https://challenges.cloudflare.com/',body:'redirect',status:200,code:'REDIRECT_BLOCKED'},
        {url:origin+'/',body:'x'.repeat(2*1024*1024+1),status:200,code:'RESPONSE_TOO_LARGE'},
        {url:origin+'/',body:'<title>Just a moment</title>',status:200,code:'BLOCKED'},
        {url:origin+'/',body:'error',status:500,code:'HTTP_ERROR'},
    ])('falha de leitura $code é explícita',async({code,...document})=>{
        const reader=createBluDVBrowserFetch({read:async()=>document});
        await expect(reader.fetch(origin+'/')).rejects.toMatchObject({code});
    });
    it('cancelamento encerra consumidor mesmo se leitor não respeitar sinal',async()=>{
        const controller=new AbortController();
        const reader=createBluDVBrowserFetch({read:async()=>new Promise(()=>{})});
        const job=reader.fetch(origin+'/',{signal:controller.signal});controller.abort();
        await expect(job).rejects.toMatchObject({code:'CANCELLED'});
    });
    it('preserva interpretação de vazio saudável no fluxo nativo e scripts residuais',async()=>{
        const reader=createBluDVBrowserFetch({read:async url=>({url,status:200,body:'<main class="no-results">Nenhum resultado</main><script>const marker="cf-chl-";</script>'})});
        expect(bluDVChallenge('<article>Resultado</article><script>"challenge-form"</script>')).toBe(false);
        expect(await searchSite(SITES.bludv,{type:'movie',idKind:'imdb',id:'tt1234567',rawId:'tt1234567',title:'Obra'},AbortSignal.timeout(3000),reader.fetch)).toEqual([]);
    });
});
