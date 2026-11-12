import { it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
it('diagnóstico HTTP distingue dados entregues de reprodução e não consulta estado TorBox',async()=>{
 const html=await readFile(new URL('../src/configure.html',import.meta.url),'utf8');const source=html.slice(html.indexOf('async function diagnose('),html.indexOf("document.getElementById('diagnose').onclick"));
 const elements:any={'site-status':{textContent:''},'site-details':{textContent:''}};const requests:string[]=[];
 const ctx:any={document:{getElementById:(id:string)=>elements[id]},bootstrap:{csrf:'synthetic'},fetch:async(url:string)=>{requests.push(url);return{ok:true,json:async()=>({lastPlayback:{state:'delivered',source:'Telegram conectado',status:206}})};},savedPath:'/synthetic/manifest.json',signature:()=>'',savedSignature:''};
 runInNewContext(source,ctx);await ctx.diagnose(true);expect(requests).toEqual(['/synthetic/health']);expect(elements['site-status'].textContent).toContain('Dados de vídeo entregues');expect(elements['site-status'].textContent).toContain('reprodução ainda precisa ser confirmada');expect(elements['site-status'].textContent).not.toContain('Consultando o TorBox');
});
it('diagnóstico mostra prazo de pausa sem prometer retomada automática',async()=>{
 const html=await readFile(new URL('../src/configure.html',import.meta.url),'utf8');const source=html.slice(html.indexOf('async function diagnose('),html.indexOf("document.getElementById('diagnose').onclick"));const elements:any={'site-status':{textContent:''},'site-details':{textContent:''}};
 const ctx:any={document:{getElementById:(id:string)=>elements[id]},fetch:async()=>({ok:true,json:async()=>({lastPlayback:{state:'failed',reason:'rate-limited',retryAt:'2026-10-26T09:00:00Z'}})}),savedPath:'/synthetic/manifest.json',signature:()=>'',savedSignature:''};
 runInNewContext(source,ctx);await ctx.diagnose();expect(elements['site-status'].textContent).toContain('Nova consulta ao TorBox permitida após');expect(elements['site-status'].textContent).toContain('As outras fontes continuam disponíveis');
});
it('atualizar diagnóstico consulta o vídeo manualmente e mostra disponibilidade sem prometer reprodução', async () => {
 const html = await readFile(new URL('../src/configure.html', import.meta.url), 'utf8');
 const source = html.slice(html.indexOf('async function diagnose('), html.indexOf("document.getElementById('diagnose').onclick"));
 const elements:any = {'site-status':{textContent:''},'site-details':{textContent:''},diagnose:{disabled:false}};
 const requests:string[] = [];
 let fail = false;
 const ctx:any = {document:{getElementById:(id:string)=>elements[id]},bootstrap:{csrf:'synthetic-token'},fetch:async(url:string)=>{requests.push(url);return {ok:!fail||url.endsWith('health'),json:async()=>url.endsWith('health')?{lastPlayback:{state:'pending',status:503,reason:'preparing',preparation:{state:'preparing',progress:0.1}}}:fail?{reason:'rate-limited'}:{preparation:{state:'ready',progress:1,seeders:0,observedAt:'2026-10-23T09:00:00Z'}}};},savedPath:'/synthetic/manifest.json',signature:()=>'',savedSignature:''};
 runInNewContext(source, ctx);
 await ctx.diagnose(); expect(requests).toEqual(['/synthetic/health']);
 await ctx.diagnose(true);
 expect(requests.at(-1)).toBe('/synthetic/playback-status');
 expect(elements['site-status'].textContent).toContain('arquivo correspondente está disponível');
 expect(elements['site-status'].textContent).toContain('reprodução ainda precisa ser confirmada');
 expect(elements['site-status'].textContent).toContain('100,0%');
 expect(elements['site-status'].textContent).toContain('distribuidores conectados: 0');
 expect(elements['site-status'].textContent).toContain('podem ter atraso');
 fail = true; await ctx.diagnose(true);
 expect(elements['site-status'].textContent).toContain('limitou a quantidade');
 expect(elements['site-status'].textContent).not.toContain('10,0%');
 expect(elements.diagnose.disabled).toBe(false);
});
it.each([
 ['access-denied', 'Confira a chave e as permissões'],
 ['rate-limited', 'Aguarde antes de refazer a busca'],
 ['service-unavailable', 'falha no serviço. Aguarde'],
 ['communication-failed', 'Confira a conexão'],
 ['invalid-response', 'resposta que não pôde ser lida'],
 ['operation-rejected', 'sem confirmar o motivo'],
])('diagnóstico orienta %s sem atribuir preparação, quota ou áudio', async (reason, guidance) => {
 const html = await readFile(new URL('../src/configure.html', import.meta.url), 'utf8');
 const source = html.slice(html.indexOf('async function diagnose('), html.indexOf("document.getElementById('diagnose').onclick"));
 const elements:any = {'site-status':{textContent:''},'site-details':{textContent:''}};
 let requests = 0;
 const health = {lastPlayback:{state:'failed',status:502,reason,message:'private-upstream-detail'}};
 const ctx:any = {document:{getElementById:(id:string)=>elements[id]},fetch:async()=>{requests++;return {ok:true,json:async()=>health};},savedPath:'/synthetic/manifest.json',signature:()=>'',savedSignature:''};
 runInNewContext(source, ctx); await ctx.diagnose();
 const text = elements['site-status'].textContent;
 expect(text).toContain(guidance);
 expect(text).toContain('Falha ao obter o vídeo');
 expect(text).not.toMatch(/preparação|sem distribuidores|limites do plano|private-upstream-detail|áudio/);
 expect(requests).toBe(1);
});
it('diagnóstico explica preparação sem distribuidores e recolhe os detalhes técnicos',async()=>{
 const html=await readFile(new URL('../src/configure.html',import.meta.url),'utf8');
 const source=html.slice(html.indexOf('async function diagnose('),html.indexOf("document.getElementById('diagnose').onclick"));
 const elements:any={'site-status':{textContent:''},'site-details':{textContent:''}};
 const health={lastSearch:{titlePt:'Ogiva',state:'complete',found:1,returned:2,trace:{services:{tmdb:'ok'},rejected:{IMDB_CONFLICT:10},counts:{raw:4}},sourceStatuses:[{id:'bludv',message:'Bloqueado',code:'BLOCKED'}]},lastPlayback:{state:'pending',status:503,reason:'waiting-for-seeders'}};
 const ctx:any={document:{getElementById:(id:string)=>elements[id]},fetch:async()=>({ok:true,json:async()=>health}),savedPath:'/synthetic/manifest.json',signature:()=>'',savedSignature:''};
 runInNewContext(source,ctx);await ctx.diagnose();
 expect(elements['site-status'].textContent).toContain('sem distribuidores ativos');expect(elements['site-status'].textContent).toContain('HTTP e P2P');expect(elements['site-status'].textContent).not.toContain('IMDB_CONFLICT');expect(elements['site-details'].textContent).toContain('IMDB_CONFLICT');expect(elements['site-details'].textContent).toContain('[BLOCKED]');
});
it('troca de link com edição pendente adota novo perfil sem apagar a nova chave', async () => {
    const html = await readFile(new URL('../src/configure.html', import.meta.url), 'utf8');
    const source = html.slice(html.indexOf('async function saveProfile('), html.indexOf("document.getElementById('save').onclick"));
    let finish!: (value: unknown) => void;
    let requests = 0;
    const elements: Record<string, any> = Object.fromEntries(['save', 'tk', 'tb', 'key-status', 'errors'].map(id => [id, { value: '', textContent: '', disabled: false }]));
    const actions = [{ disabled: false }, { disabled: false }];
    const context: any = {
        profileBusy: false, profileId: 'old', savedPath: '/old/manifest.json', savedSignature: '',
        bootstrap: { csrf: 'test', tmdbConfigured: false, torboxConfigured: false },
        filters: { value: 1 }, history: { replaceState: (_a: unknown, _b: unknown, path: string) => context.address = path },
        document: { getElementById: (id: string) => elements[id], querySelectorAll: () => actions },
        fetch: () => { requests++; return new Promise(resolve => finish = resolve); },
        render: () => { }, diagnose: () => { }, location: { href: '' },
        Event, window: { dispatchEvent: (event: Event) => { context.lastEvent = event.type; } },
    };
    context.signature = () => JSON.stringify({ profileId: context.profileId, config: context.filters, tmdbKey: elements.tk.value.trim(), torboxApiKey: elements.tb.value.trim() });
    runInNewContext(source, context);
    const pending = context.saveProfile('rotate');
    expect(actions.every(x => x.disabled)).toBe(true);
    await context.saveProfile('rotate');
    expect(requests).toBe(1);
    context.filters = { value: 2 };
    elements.tb.value = 'new-key-during-request';
    finish({ ok: true, json: async () => ({ path: '/new/manifest.json' }) });
    await pending;
    expect(context.profileId).toBe('new');
    expect(context.lastEvent).toBe('atlas-profile-saved');
    expect(context.address).toBe('/new/configure');
    expect(context.savedSignature).toBe('');
    expect(elements.tb.value).toBe('new-key-during-request');
    expect(JSON.parse(context.signature()).profileId).toBe('new');
    expect(context.profileBusy).toBe(false);
    expect(actions.every(x => !x.disabled)).toBe(true);
});

it('resumo do diagnóstico distingue filtros, limites, reaproveitamento e espera',async()=>{
 const html=await readFile(new URL('../src/configure.html',import.meta.url),'utf8');const source=html.slice(html.indexOf('function diagnosticSummary('),html.indexOf("document.getElementById('test-search').onclick"));const ctx:any={};runInNewContext(source,ctx);
 const text=ctx.diagnosticSummary({requestId:'teste',id:'tt1234567:1:2',found:3,returned:1,removedByFilters:1,removedByLimits:1,trace:{truncated:true,searchPlans:[{site:'comando',terms:[{term:'Você 5 temporada',reason:'context-season'}],deferredNames:3}],sources:[{id:'bludv',message:'Fonte em recuperação',code:'RECOVERING',coverage:'partial',origin:'cache',observedAt:'2026-01-01',retryAt:'2026-01-02'}]}});
 expect(text).toContain('Removidos por filtros: 1. Removidos por limites: 1.');expect(text).toContain('observada em 2026-01-01');expect(text).toContain('Nova consulta permitida após 2026-01-02');expect(text).toContain('limite de tamanho');
 expect(text).toContain('3 nomes sem vaga');expect(text).toContain('Você 5 temporada — título com a temporada pedida');expect(text).toContain('pode parar antes');
});
it('autofill sem input sincroniza apenas enquanto a página está visível', async () => {
    const html = await readFile(new URL('../src/configure.html', import.meta.url), 'utf8');
    const source = html.slice(html.indexOf('function syncAutofill()'), html.indexOf('const target ='));
    let value = 'salvo';
    let renders = 0;
    const ctx: any = { document: { visibilityState: 'visible', addEventListener: () => { } }, window: { addEventListener: () => { } }, profileBusy: false, observedSignature: 'salvo', signature: () => value, render: () => { renders++; ctx.observedSignature = value; }, setInterval: () => { } };
    runInNewContext(source, ctx);
    value = 'autofill-sem-evento';
    ctx.syncAutofill();
    expect(renders).toBe(1);
    ctx.document.visibilityState = 'hidden';
    value = 'outro';
    ctx.syncAutofill();
    expect(renders).toBe(1);
    ctx.document.visibilityState = 'visible';
    ctx.profileBusy = true;
    ctx.syncAutofill();
    expect(renders).toBe(1);
    ctx.profileBusy = false;
    ctx.syncAutofill();
    expect(renders).toBe(2);
});
