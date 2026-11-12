import {setTimeout as delay} from 'node:timers/promises';
import {SourceFailure, SourcePolicy, sourceFailure, retryAfter} from '../source-policy.js';
import {sourceFetch} from '../source-network.js';
import {BLUDV_ORIGIN} from './bludv-public-post.js';

const maxBytes = 2 * 1024 * 1024;
const browserFetches = new WeakSet<typeof fetch>();
export const isBluDVBrowserFetch = (fetcher:typeof fetch):boolean => browserFetches.has(fetcher);
const publicBrowserFetches = new WeakSet<typeof fetch>();
export const isPublicBluDVBrowserFetch = (fetcher:typeof fetch):boolean => publicBrowserFetches.has(fetcher);
export interface BrowserDocument {body:string; url:string; status:number; retryAfter?:string;}
export interface BluDVBrowserOptions {
    channel?:'chrome'|'msedge';
    headless?:boolean;
    /** Dedicated Atlas profile only; never a personal browser profile. */
    profileDirectory?:string;
    warmupWaitMs?:number;
    pageWaitMs?:number;
    onDiagnostic?:(event:{stage:'launch'|'read'|'navigation';status?:number;networkCode?:string;detail?:string})=>void;
    read?:(url:string, signal:AbortSignal)=>Promise<BrowserDocument>;
    now?:()=>number;
}
interface Route {
    request():{url():string; method():string; resourceType():string; isNavigationRequest():boolean};
    abort():Promise<void>; continue():Promise<void>;
}
interface Page {
    goto(url:string, options:{waitUntil:'domcontentloaded';timeout:number}):Promise<{status():number;headers():Record<string,string>}|null>;
    content():Promise<string>; url():string; close():Promise<void>;
    evaluate<R,A>(fn:(arg:A)=>Promise<R>, arg:A):Promise<R>;
    mainFrame?():unknown;
    on?(event:'response',handler:(response:NavigationResponse)=>void):void;
    off?(event:'response',handler:(response:NavigationResponse)=>void):void;
}
interface NavigationResponse {status():number;headers():Record<string,string>;request():{isNavigationRequest():boolean};frame():unknown;}
interface Context {
    newPage():Promise<Page>; close():Promise<void>;
    route(pattern:string, handler:(route:Route)=>Promise<void>):Promise<void>;
    on(event:'page', handler:(page:Page)=>void):void;
    routeWebSocket(pattern:string,handler:(socket:{close():Promise<void>})=>Promise<void>):Promise<void>;
}
interface Browser {newContext(options:Record<string,unknown>):Promise<Context>;close():Promise<void>;}
interface Session {browser:Browser;context:Context;until:number;requests:number;attempts:number;page?:Page;warmed:boolean;}

export function allowedBluDVRequest(raw:string, type='document', method='GET'):boolean {
    try {
        const u = new URL(raw);
        if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
        // Normal browser verification may POST its own challenge result. Never allow forms or app writes.
        const verification=(u.origin===BLUDV_ORIGIN||u.hostname==='challenges.cloudflare.com')&&u.pathname.startsWith('/cdn-cgi/challenge-platform/')&&['fetch','xhr'].includes(type);
        if(!['GET','HEAD'].includes(method)&&!(method==='POST'&&verification))return false;
        if (['media','font','websocket'].includes(type)) return false;
        if (u.origin === BLUDV_ORIGIN) return !/^\/(?:gate|wp-admin|wp-login\.php)(?:\/|$)/i.test(u.pathname);
        return u.hostname === 'challenges.cloudflare.com' && ['script','document','fetch','xhr','stylesheet','image','other'].includes(type);
    } catch { return false; }
}
export function bluDVChallenge(body:string):boolean {
    const visible = body.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'');
    return /<title>\s*(?:Just a moment|Attention Required|Um momento)|id=["'](?:challenge-(?:form|running|stage)|cf-error-details)["']/i.test(visible);
}

/** Optional isolated browser. Persistence is explicit and restricted to a dedicated Atlas profile by the CLI. */
export function createBluDVBrowserFetch(options:BluDVBrowserOptions={}, fallback:typeof fetch=sourceFetch) {
    const now = options.now ?? Date.now;
    const waitBudget=(value:number|undefined,fallback:number,maximum:number)=>value===undefined?fallback:Number.isFinite(value)?Math.max(0,Math.min(maximum,value)):fallback;
    const diagnostic=(event:Parameters<NonNullable<BluDVBrowserOptions['onDiagnostic']>>[0])=>{try{options.onDiagnostic?.(event);}catch{/* Observation cannot change source behavior. */}};
    const errorDetail=(error:unknown)=>String((error as Error)?.message??'').split('\n')[0]!.replace(/(?:https?|wss?|file):\/\/\S+|magnet:\S+/gi,'[address]').replace(/\b[a-f\d]{24,}\b/gi,'[identifier]').slice(0,180);
    const policy = new SourcePolicy({concurrency:1,maxQueue:8,intervalMs:250,now});
    const cache = new Map<string,{until:number;document:BrowserDocument}>();
    let session:Session|undefined, generation=0;
    let idle:ReturnType<typeof setTimeout>|undefined;
    const dispose=async(previous:Session)=>{
        if(session===previous)session=undefined;
        await previous.browser.close().catch(()=>{});
    };
    const close = async () => {
        generation++;
        if (idle) clearTimeout(idle);
        if(session)await dispose(session);
    };
    const connect=async(signal:AbortSignal):Promise<Session>=>{
        if(session&&session.until<=now())await dispose(session);
        if(session)return session;
        const openingGeneration=generation;
        let opened:Browser|undefined;
        try {
            const name='patchright';
            const engine=await import(name) as {chromium:{launch(options:Record<string,unknown>):Promise<Browser>;launchPersistentContext(directory:string,options:Record<string,unknown>):Promise<Context>}};
            signal.throwIfAborted();
            const launchOptions={headless:options.headless??true,timeout:20000,...(options.channel?{channel:options.channel}:{})};
            const contextOptions={acceptDownloads:false,serviceWorkers:'block',viewport:{width:1280,height:800}};
            let context:Context;
            if(options.profileDirectory){
                context=await engine.chromium.launchPersistentContext(options.profileDirectory,{...launchOptions,...contextOptions});
                opened={newContext:async()=>context,close:()=>context.close()};
            }else{
                opened=await engine.chromium.launch(launchOptions);
                context=await opened.newContext(contextOptions);
            }
            signal.throwIfAborted();
            const created:Session={browser:opened,context,until:now()+10*60000,requests:0,attempts:0,warmed:false};
            await context.route('**/*',async route=>{
                const request=route.request();
                // Bound all attempts separately; blocked ads cannot consume the public-page budget.
                if(++created.attempts>240||!allowedBluDVRequest(request.url(),request.resourceType(),request.method()))return route.abort();
                if(++created.requests>80)return route.abort();
                return route.continue();
            });
            await context.routeWebSocket('**/*',socket=>socket.close());
            context.on('page',page=>{if(created.page&&created.page!==page)void page.close().catch(()=>{});});
            signal.throwIfAborted();
            if(generation!==openingGeneration)throw new SourceFailure('CANCELLED');
            session=created;
            return created;
        }catch(error){
            diagnostic({stage:'launch',detail:errorDetail(error)});
            await opened?.close().catch(()=>{});
            if(signal.aborted)throw sourceFailure(error,signal);
            if(error instanceof SourceFailure)throw error;
            throw new SourceFailure('BROWSER_UNAVAILABLE');
        }
    };
    const read = options.read ?? (async (url:string, signal:AbortSignal):Promise<BrowserDocument> => {
        if(idle)clearTimeout(idle);
        const current=await connect(signal);
        current.requests=0;current.attempts=0;
        const abort=()=>{void dispose(current);};
        signal.addEventListener('abort',abort,{once:true});
        let page:Page|undefined;
        try {
            signal.throwIfAborted();
            page=await current.context.newPage();current.page=page;
            signal.throwIfAborted();
            const navigate=async(target:string):Promise<BrowserDocument>=>{
                let latest:{status():number;headers():Record<string,string>}|null=null;
                const response=(item:NavigationResponse)=>{if(item.request().isNavigationRequest()&&(!page!.mainFrame||item.frame()===page!.mainFrame()))latest=item;};
                page!.on?.('response',response);
                try{
                    try{const initial=await page!.goto(target,{waitUntil:'domcontentloaded',timeout:20000});latest??=initial;}
                    catch(error){
                        const networkCode=/\bnet::(ERR_[A-Z_]{1,60})\b/.exec((error as Error)?.message??'')?.[1];
                        diagnostic({stage:'navigation',...(networkCode?{networkCode}:{})});signal.throwIfAborted();
                        if(networkCode==='ERR_NAME_NOT_RESOLVED')throw new SourceFailure('DNS_ERROR');
                        if(networkCode?.startsWith('ERR_CERT_'))throw new SourceFailure('TLS_ERROR');
                        if((error as Error)?.name!=='TimeoutError'&&networkCode!=='ERR_ABORTED')throw error;
                    }
                    let body='';const home=target===BLUDV_ORIGIN||target===BLUDV_ORIGIN+'/';
                    const until=Date.now()+(home?waitBudget(options.warmupWaitMs,65000,90000):waitBudget(options.pageWaitMs,30000,45000));
                    for(;;){
                        signal.throwIfAborted();
                        try{body=await page!.content();}
                        catch(error){
                            if(!/navigating and changing|Execution context was destroyed/i.test((error as Error)?.message??''))throw error;
                            body='';
                        }
                        if(Buffer.byteLength(body)>maxBytes)throw new SourceFailure('RESPONSE_TOO_LARGE');
                        if(body&&!bluDVChallenge(body)&&latest?.status()!==403)break;
                        if(Date.now()>=until)break;
                        await delay(250,undefined,{signal});
                    }
                    signal.throwIfAborted();
                    if(!body)throw new SourceFailure('TIMEOUT');
                    diagnostic({stage:'navigation',status:latest?.status()??0});
                    return{body,url:page!.url(),status:latest?.status()??0,retryAfter:latest?.headers()['retry-after']};
                }finally{page!.off?.('response',response);}
            };
            const apiPage=new URL(url).pathname.startsWith('/wp-json/');
            // Every new page begins at about:blank. API fetch must run in the source origin,
            // even when the browser session was warmed by a previous, now closed page.
            if(!current.warmed||apiPage&&new URL(page.url()).origin!==BLUDV_ORIGIN){
                const home=await navigate(BLUDV_ORIGIN);
                if(home.status===429)throw new SourceFailure('RATE_LIMITED',429,retryAfter(home.retryAfter??null,now()));
                if(home.status===403||bluDVChallenge(home.body))throw new SourceFailure('BLOCKED',home.status);
                if(home.status<200||home.status>=300)throw new SourceFailure('HTTP_ERROR',home.status);
                if(new URL(home.url).origin!==BLUDV_ORIGIN)throw new SourceFailure('REDIRECT_BLOCKED');
                signal.throwIfAborted();current.warmed=true;
                if(url===BLUDV_ORIGIN||url===BLUDV_ORIGIN+'/')return home;
            }
            let result:BrowserDocument;
            if (apiPage) {
                // The same-origin fetch follows no redirect and reads at most two MiB.
                result = await page.evaluate(async target => {
                    const response=await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(10000)});
                    const reader=response.body?.getReader();const parts:Uint8Array[]=[];let bytes=0;
                    try {while(reader){const part=await reader.read();if(part.done)break;bytes+=part.value.length;if(bytes>2*1024*1024)throw new Error('Too large');parts.push(part.value);}}finally{await reader?.cancel();}
                    const all=new Uint8Array(bytes);let offset=0;for(const part of parts){all.set(part,offset);offset+=part.length;}
                    return{body:new TextDecoder().decode(all),url:response.url||target,status:response.status,retryAfter:response.headers.get('retry-after')??undefined};
                },url);
            } else {
                result=await navigate(url);
            }
            signal.throwIfAborted();
            return result;
        }catch(error){
            diagnostic({stage:'read',detail:errorDetail(error)});
            await dispose(current);
            throw error;
        }finally{
            signal.removeEventListener('abort',abort);
            await page?.close().catch(()=>{});
            if(current.page===page)current.page=undefined;
            if(session===current){if(idle)clearTimeout(idle);idle=setTimeout(()=>{void dispose(current);},30000);idle.unref();}
        }
    });
    const fetcher:typeof fetch=async(input,init)=>{
        const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
        if(new URL(url).origin!==BLUDV_ORIGIN)return fallback(input,init);
        const signal=AbortSignal.any([init?.signal??(input instanceof Request?input.signal:undefined)??new AbortController().signal,AbortSignal.timeout(120000)]);
        signal.throwIfAborted();
        const method=init?.method??(input instanceof Request?input.method:'GET');
        if(!allowedBluDVRequest(url,'document',method))throw new SourceFailure('REDIRECT_BLOCKED');
        const hit=cache.get(url);
        const document=hit&&hit.until>now()?hit.document:await policy.run('bludv-browser',signal,async()=>{
            const result=await new Promise<BrowserDocument>((resolve,reject)=>{
                const abort=()=>reject(sourceFailure(signal.reason,signal));
                signal.addEventListener('abort',abort,{once:true});
                Promise.resolve().then(()=>{signal.throwIfAborted();return read(url,signal);}).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
            });
            signal.throwIfAborted();
            if(!allowedBluDVRequest(result.url)||new URL(result.url).origin!==BLUDV_ORIGIN)throw new SourceFailure('REDIRECT_BLOCKED');
            if(Buffer.byteLength(result.body)>maxBytes)throw new SourceFailure('RESPONSE_TOO_LARGE');
            if(result.status===429)throw new SourceFailure('RATE_LIMITED',429,retryAfter(result.retryAfter??null,now()));
            if(result.status===403||bluDVChallenge(result.body))throw new SourceFailure('BLOCKED',result.status);
            if(result.status<200||result.status>=300)throw new SourceFailure('HTTP_ERROR',result.status);
            if(cache.size>=100)cache.delete(cache.keys().next().value!);
            cache.set(url,{until:now()+60000,document:result});
            return result;
        });
        return new Response(document.body,{status:document.status,headers:{'content-type':new URL(url).pathname.startsWith('/wp-json/')?'application/json':'text/html','cache-control':'no-store',...(document.retryAfter?{'retry-after':document.retryAfter}:{})}});
    };
    browserFetches.add(fetcher);
    if(!options.read&&fallback===sourceFetch)publicBrowserFetches.add(fetcher);
    return {fetch:fetcher,close};
}
