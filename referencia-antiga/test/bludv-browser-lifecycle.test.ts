import {afterEach,describe,it,expect,vi} from 'vitest';
import {createBluDVBrowserFetch,type BluDVBrowserOptions} from '../src/providers/bludv-browser.js';
const engine=vi.hoisted(()=>({launch:vi.fn(),launchPersistentContext:vi.fn()}));
vi.mock('patchright',()=>({chromium:engine}));
const readers:ReturnType<typeof createBluDVBrowserFetch>[]=[];
afterEach(async()=>{await Promise.all(readers.splice(0).map(reader=>reader.close()));vi.clearAllMocks();});
const origin='https://bludvfilmes2.xyz';
interface TestPage {goto(url:string,options?:unknown):Promise<{status():number;headers():Record<string,string>}>;url():string;content():Promise<string>;evaluate:ReturnType<typeof vi.fn>;close():Promise<void>;}
function fakeBrowser(){
    const navigations:string[]=[];
    const context={close:vi.fn(async()=>{}),route:vi.fn(async(_pattern:string,_handler:(route:{request():{url():string;resourceType():string;method():string};abort():Promise<void>;continue():Promise<void>})=>Promise<void>)=>{}),routeWebSocket:vi.fn(async()=>{}),on:vi.fn(),newPage:vi.fn(async():Promise<TestPage>=>{
        let url='about:blank';
        return{goto:vi.fn(async(target:string)=>{url=target;navigations.push(target);return{status:()=>200,headers:()=>({})};}),url:()=>url,content:async()=>'<main>Public page</main>',evaluate:vi.fn(async(_fn:unknown,target:string)=>{if(new URL(url).origin!==origin)throw new Error('Cross origin fixture');return{body:'{}',url:target,status:200};}),close:vi.fn(async()=>{})};
    })};
    const browser={newContext:vi.fn(async()=>context),close:vi.fn(async()=>{})};
    return{browser,context,navigations};
}
function reader(options:BluDVBrowserOptions={}){const result=createBluDVBrowserFetch(options);readers.push(result);return result;}

describe('ciclo do navegador com driver simulado',()=>{
    it('API executa na origem BluDV mesmo após fechar a página da busca',async()=>{
        const fake=fakeBrowser();engine.launch.mockResolvedValue(fake.browser);const client=reader();await client.fetch(origin+'/?s=fixture');
        const endpoint=origin+'/wp-json/wp/v2/posts/123';expect((await client.fetch(endpoint)).status).toBe(200);expect(fake.navigations).toEqual([origin,origin+'/?s=fixture',origin]);
    });
    it('anúncios bloqueados não esgotam as 80 requisições permitidas; teto total continua limitado',async()=>{
        const fake=fakeBrowser();engine.launch.mockResolvedValue(fake.browser);await reader().fetch(origin+'/');
        const handle=fake.context.route.mock.calls[0]![1];const blocked=vi.fn(async()=>{}),allowed=vi.fn(async()=>{});
        const request=(url:string)=>({request:()=>({url:()=>url,resourceType:()=> 'script',method:()=> 'GET'}),abort:blocked,continue:allowed});
        for(let i=0;i<100;i++)await handle(request('https://ads.example/script.js'));
        for(let i=0;i<81;i++)await handle(request(origin+'/public.js'));
        expect(allowed).toHaveBeenCalledTimes(80);expect(blocked).toHaveBeenCalledTimes(101);
        for(let i=0;i<100;i++)await handle(request('https://ads.example/script.js'));
        await handle(request(origin+'/public.js'));expect(allowed).toHaveBeenCalledTimes(80);
    });
    it('modo explícito usa Edge visível e somente o perfil dedicado fornecido pelo chamador local',async()=>{
        const fake=fakeBrowser();engine.launchPersistentContext.mockResolvedValue(fake.context);const client=reader({channel:'msedge',headless:false,profileDirectory:'dedicated-test-fixture'});
        expect((await client.fetch(origin+'/')).status).toBe(200);expect(engine.launch).not.toHaveBeenCalled();expect(engine.launchPersistentContext).toHaveBeenCalledWith('dedicated-test-fixture',expect.objectContaining({channel:'msedge',headless:false,acceptDownloads:false,serviceWorkers:'block'}));
        await client.close();expect(fake.context.close).toHaveBeenCalledTimes(1);
    });
    it('home é aguardada e o status final da navegação substitui o 403 inicial',async()=>{
        const fake=fakeBrowser(),frame={};let response:((value:{status():number;headers():Record<string,string>;request():{isNavigationRequest():boolean};frame():unknown})=>void)|undefined;let contents=0;
        const page={goto:vi.fn(async()=>({status:()=>403,headers:()=>({})})),url:()=>origin,mainFrame:()=>frame,on:(_event:string,callback:typeof response)=>{response=callback;},off:vi.fn(),close:vi.fn(async()=>{}),evaluate:vi.fn(),content:async()=>{if(!contents++)return'<title>Just a moment</title>';response?.({status:()=>200,headers:()=>({}),request:()=>({isNavigationRequest:()=>true}),frame:()=>frame});return'<main>Public page</main>';}};
        fake.context.newPage.mockResolvedValue(page);engine.launch.mockResolvedValue(fake.browser);
        expect((await reader().fetch(origin+'/')).status).toBe(200);expect(page.goto).toHaveBeenCalledTimes(1);expect(page.off).toHaveBeenCalledTimes(1);
    });
    it('transição de DOM por mais de dez segundos não encerra a espera de 65 segundos',async()=>{
        const fake=fakeBrowser(),frame={};let response:((value:{status():number;headers():Record<string,string>;request():{isNavigationRequest():boolean};frame():unknown})=>void)|undefined;let reads=0,now=1000;
        const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
        const page={goto:vi.fn(async()=>({status:()=>403,headers:()=>({})})),url:()=>origin,mainFrame:()=>frame,on:(_event:string,callback:typeof response)=>{response=callback;},off:vi.fn(),close:vi.fn(async()=>{}),evaluate:vi.fn(),content:async()=>{now+=12000;if(reads++<3)throw new Error('Unable to retrieve content because the page is navigating and changing the content.');response?.({status:()=>200,headers:()=>({}),request:()=>({isNavigationRequest:()=>true}),frame:()=>frame});return'<main>Public page</main>';}};
        try{fake.context.newPage.mockResolvedValue(page);engine.launch.mockResolvedValue(fake.browser);expect((await reader().fetch(origin+'/')).status).toBe(200);expect(reads).toBe(4);expect(now).toBeGreaterThan(11000);}
        finally{clock.mockRestore();}
    });
    it('cancelar durante a espera da página fecha somente a sessão própria',async()=>{
        const fake=fakeBrowser();let reads=0;fake.context.newPage.mockImplementation(async()=>({goto:async()=>({status:()=>403,headers:()=>({})}),url:()=>origin,content:async()=>{reads++;return'<title>Just a moment</title>';},evaluate:vi.fn(),close:async()=>{}}));
        engine.launch.mockResolvedValue(fake.browser);const controller=new AbortController(),client=reader();const pending=client.fetch(origin+'/',{signal:controller.signal});
        await vi.waitFor(()=>expect(reads).toBeGreaterThan(0));controller.abort();await expect(pending).rejects.toMatchObject({code:'CANCELLED'});await vi.waitFor(()=>expect(fake.browser.close).toHaveBeenCalled());
    });
    it('reutiliza contexto isolado, aquece só uma vez e bloqueia WebSocket antes de navegar',async()=>{
        const fake=fakeBrowser();engine.launch.mockResolvedValue(fake.browser);const client=reader();
        expect((await client.fetch(origin+'/search-one/')).status).toBe(200);
        expect((await client.fetch(origin+'/post-two/')).status).toBe(200);
        expect(engine.launch).toHaveBeenCalledTimes(1);expect(fake.browser.newContext).toHaveBeenCalledWith(expect.objectContaining({acceptDownloads:false,serviceWorkers:'block'}));
        expect(fake.context.routeWebSocket).toHaveBeenCalledTimes(1);
        expect(fake.navigations).toEqual([origin,origin+'/search-one/',origin+'/post-two/']);
        await client.close();expect(fake.browser.close).toHaveBeenCalledTimes(1);
    });
    it('cancelamento durante lançamento não fecha nem substitui a sessão seguinte',async()=>{
        const stale=fakeBrowser(),fresh=fakeBrowser();let finish!:(value:typeof stale.browser)=>void;
        engine.launch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(fresh.browser);
        const client=reader(),controller=new AbortController();const old=client.fetch(origin+'/old/',{signal:controller.signal});
        await vi.waitFor(()=>expect(engine.launch).toHaveBeenCalledTimes(1));controller.abort();await expect(old).rejects.toMatchObject({code:'CANCELLED'});
        expect((await client.fetch(origin+'/new/')).status).toBe(200);finish(stale.browser);
        await vi.waitFor(()=>expect(stale.browser.close).toHaveBeenCalledTimes(1));expect(fresh.browser.close).not.toHaveBeenCalled();
        expect((await client.fetch(origin+'/third/')).status).toBe(200);expect(engine.launch).toHaveBeenCalledTimes(2);
    });
    it('fechar durante lançamento cancela a sessão antiga sem publicação tardia',async()=>{
        const fake=fakeBrowser();let finish!:(value:typeof fake.browser)=>void;
        engine.launch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
        const client=reader(),pending=client.fetch(origin+'/pending/');await vi.waitFor(()=>expect(engine.launch).toHaveBeenCalledTimes(1));
        await client.close();finish(fake.browser);await expect(pending).rejects.toMatchObject({code:'CANCELLED'});expect(fake.browser.close).toHaveBeenCalledTimes(1);
    });
    it('falta do navegador produz mensagem local sem expor erro externo',async()=>{
        engine.launch.mockRejectedValueOnce(new Error('private external launch payload'));
        const client=reader();await expect(client.fetch(origin+'/')).rejects.toMatchObject({code:'BROWSER_UNAVAILABLE'});
    });
});
