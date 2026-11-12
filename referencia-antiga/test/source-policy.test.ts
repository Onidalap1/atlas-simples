import { describe, it, expect, vi } from 'vitest';
import { SourcePolicy, SourceFailure, sourceFailure, retryAfter } from '../src/source-policy.js';
import { searchSite, SITES } from '../src/providers/sites.js';
import { traces, newTrace } from '../src/trace.js';
import type { StreamQuery } from '../src/types.js';
const q: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt1234567', rawId: 'tt1234567', title: 'Demo', titlePt: 'Demo BR', titleOriginal: 'Demo Original', year: 2020 };
function gate() { let release!: () => void; const promise = new Promise<void>(r => release = r); return { promise, release }; }
const tick = () => new Promise(r => setTimeout(r, 0));
describe('controle compartilhado de acessos', () => {
    it.each([['TimeoutError','TIMEOUT'],['AbortError','CANCELLED']])('DOMException %s com código numérico mantém o motivo', (name,code)=>{
        const error=new DOMException('synthetic detail',name);expect(typeof error.code).toBe('number');expect(sourceFailure(error).code).toBe(code);
    });
    it('códigos desconhecidos não causam outra exceção no diagnóstico',()=>{
        for(const code of [23,{},Symbol('synthetic')])expect(sourceFailure({code}).code).toBe('NETWORK_ERROR');
        expect(sourceFailure({code:'ENOTFOUND',cause:{code:23}}).code).toBe('DNS_ERROR');
    });
    it('prazo interno ao buscar cabeçalhos classifica erro genérico sem cancelar o chamador',async()=>{
        const inner=new AbortController(),outer=new AbortController();const timeout=vi.spyOn(AbortSignal,'timeout').mockReturnValueOnce(inner.signal);let started=false;
        try{
            const trace=newTrace(),pending=traces.run(trace,()=>searchSite(SITES.nyaa,{...q,titlePt:undefined,titleOriginal:undefined},outer.signal,async()=>{started=true;return new Promise<Response>((_resolve,reject)=>inner.signal.addEventListener('abort',()=>reject(new Error('synthetic generic fetch error')),{once:true}));}));
            await vi.waitFor(()=>expect(started).toBe(true));inner.abort(new DOMException('synthetic deadline','TimeoutError'));await pending;
            expect(trace.sources[0]).toMatchObject({code:'TIMEOUT',ok:false});expect(outer.signal.aborted).toBe(false);expect(timeout).toHaveBeenCalledWith(10000);
        }finally{timeout.mockRestore();}
    });
    it('prazo interno do corpo interrompe leitor e não converte conteúdo parcial em vazio saudável',async()=>{
        const inner=new AbortController(),outer=new AbortController();const timeout=vi.spyOn(AbortSignal,'timeout').mockReturnValueOnce(inner.signal);let cancelled=false;
        const body=new ReadableStream<Uint8Array>({start(controller){controller.enqueue(Buffer.from('<main class="no-results">Nenhum resultado'));},cancel(){cancelled=true;}});
        try{
            const trace=newTrace(),pending=traces.run(trace,()=>searchSite(SITES.comando,{...q,titlePt:undefined,titleOriginal:undefined},outer.signal,async()=>new Response(body)));
            await vi.waitFor(()=>expect(body.locked).toBe(true));inner.abort(new DOMException('synthetic deadline','TimeoutError'));await pending;
            expect(cancelled).toBe(true);expect(trace.sources[0]).toMatchObject({code:'TIMEOUT',ok:false});expect(outer.signal.aborted).toBe(false);
        }finally{timeout.mockRestore();}
    });
    it.each(['ETIMEDOUT','ESOCKETTIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'])('prazo de transporte %s não aparece como falha genérica',code=>{
        expect(sourceFailure(new TypeError('private upstream detail',{cause:{code}})).code).toBe('TIMEOUT');
        expect(sourceFailure({code}).code).toBe('TIMEOUT');
    });
    it('cancelamento do usuário prevalece sobre timeout e queda comum continua rede',()=>{
        const controller=new AbortController();controller.abort();expect(sourceFailure({cause:{code:'UND_ERR_CONNECT_TIMEOUT'}},controller.signal).code).toBe('CANCELLED');
        expect(sourceFailure({cause:{code:'ECONNRESET'}}).code).toBe('NETWORK_ERROR');
    });
    it('cancelamento entre admissão e início não executa trabalho nem prende slot', async () => {
        const p = new SourcePolicy({ intervalMs: 0 });
        const c = new AbortController();
        let started = 0;
        const result = p.run('rede', c.signal, async () => { started++; });
        c.abort();
        await expect(result).rejects.toMatchObject({ code: 'CANCELLED' });
        expect(started).toBe(0);
        await p.run('rede', new AbortController().signal, async () => { started++; });
        expect(started).toBe(1);
    });
    it('limita concorrencia/fila por fonte sem bloquear outra fonte', async () => {
        const p = new SourcePolicy({ concurrency: 2, maxQueue: 1, intervalMs: 0 });
        const g = gate();
        let active = 0, peak = 0, starts = 0;
        const work = async () => { starts++; active++; peak = Math.max(peak, active); await g.promise; active--; };
        const a = p.run('rede', new AbortController().signal, work);
        const b = p.run('rede', new AbortController().signal, work);
        await tick();
        const c = p.run('rede', new AbortController().signal, work);
        await expect(p.run('rede', new AbortController().signal, work)).rejects.toMatchObject({ code: 'QUEUE_FULL' });
        let other = false;
        await p.run('comando', new AbortController().signal, async () => { other = true; });
        expect(other).toBe(true);
        expect(starts).toBe(2);
        g.release();
        await Promise.all([a, b, c]);
        expect(starts).toBe(3);
        expect(peak).toBe(2);
    });
    it.each([['AbortError', 'CANCELLED'], ['TimeoutError', 'QUEUE_TIMEOUT']])('remove espera %s sem iniciar acesso', async (name, code) => {
        const p = new SourcePolicy({ concurrency: 1, maxQueue: 1, intervalMs: 0 });
        const g = gate();
        const a = p.run('rede', new AbortController().signal, () => g.promise);
        await tick();
        const cancel = new AbortController();
        let started = false;
        const waiting = p.run('rede', cancel.signal, async () => { started = true; });
        cancel.abort(new DOMException('teste', name));
        await expect(waiting).rejects.toMatchObject({ code });
        g.release();
        await a;
        expect(started).toBe(false);
    });
    it('Retry-After segundos/data prevalece e novas consultas recuperam sem tarefa em segundo plano', async () => {
        let now = Date.now();
        const p = new SourcePolicy({ now: () => now, intervalMs: 0 });
        const retry = retryAfter('60', now)!;
        let calls = 0;
        await expect(p.run('rede', new AbortController().signal, async () => { calls++; throw new SourceFailure('RATE_LIMITED', 429, retry); })).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAt: retry });
        await expect(p.run('rede', new AbortController().signal, async () => { calls++; })).rejects.toMatchObject({ code: 'RECOVERING' });
        expect(calls).toBe(1);
        now = retry;
        await p.run('rede', new AbortController().signal, async () => { calls++; });
        expect(calls).toBe(2);
        expect(retryAfter(new Date(now + 60000).toUTCString(), now)).toBeGreaterThan(now);
        expect(retryAfter('invalid', now)).toBeUndefined();
        expect(retryAfter('-2', now)).toBeUndefined();
        expect(retryAfter('999999999999999999999', now)).toBeUndefined();
    });
    it('aumenta espera em falhas transitorias e nao libera slot antes do corpo', async () => {
        let now = 10000;
        const p = new SourcePolicy({ now: () => now, intervalMs: 0, backoffMs: 100 });
        for (const ms of [100, 200, 400]) {
            await expect(p.run('rede', new AbortController().signal, async () => { throw new SourceFailure('NETWORK_ERROR'); })).rejects.toMatchObject({ retryAt: now + ms });
            now += ms;
        }
    });
    it('limite da fila vale tambem durante intervalo entre acessos', async () => {
        const p = new SourcePolicy({ concurrency: 2, maxQueue: 1, intervalMs: 100 });
        await p.run('rede', new AbortController().signal, async () => { });
        const cancel = new AbortController();
        const waiting = p.run('rede', cancel.signal, async () => { });
        await expect(p.run('rede', new AbortController().signal, async () => { })).rejects.toMatchObject({ code: 'QUEUE_FULL' });
        cancel.abort();
        await expect(waiting).rejects.toMatchObject({ code: 'CANCELLED' });
    });
});
describe('integração entre política e páginas das fontes', () => {
    it('prazo relatado é o efetivo quando 403 e 429 chegam em paralelo',async()=>{
        const f:typeof fetch=async input=>String(input).includes('index.php')?new Response('<a class="cover-link" href="https://redestorrents.com/a/">Demo</a><a class="cover-link" href="https://redestorrents.com/b/">Demo</a>'):String(input).endsWith('/a/')?new Response('',{status:403,headers:{'Retry-After':'60'}}):new Response('',{status:429,headers:{'Retry-After':'3600'}});
        const trace=newTrace();await traces.run(trace,()=>searchSite(SITES.redetorrents,q,AbortSignal.timeout(2000),f));expect(trace.sources[0]?.code).toBe('RATE_LIMITED');expect(Date.parse(trace.sources[0]!.retryAt!)-Date.now()).toBeGreaterThan(3590000);
    });
    it('texto de rodapé não comprova página vazia',async()=>{
        const t=newTrace();await traces.run(t,()=>searchSite(SITES.redetorrents,{...q,titlePt:undefined,titleOriginal:undefined},AbortSignal.timeout(2000),async()=>new Response('<html><h1>Manutenção</h1><footer>Nenhum dado compartilhado</footer></html>')));expect(t.sources[0]?.code).toBe('LAYOUT_UNRECOGNIZED');expect(t.sources[0]?.ok).toBe(false);
    });
    it.each([403, 429])('HTTP %s interrompe aliases e compartilha recuperação entre buscas', async (status) => {
        let calls = 0;
        const f: typeof fetch = async () => { calls++; return new Response('', { status, headers: { 'Retry-After': '3600' } }); };
        const first = newTrace();
        await traces.run(first, () => searchSite(SITES.redetorrents, q, AbortSignal.timeout(2000), f));
        expect(calls).toBe(1);
        expect(first.sources[0]?.code).toBe(status === 429 ? 'RATE_LIMITED' : 'BLOCKED');
        expect(first.sources[0]?.retryAt).toBeDefined();
        const second = newTrace();
        await traces.run(second, () => searchSite(SITES.redetorrents, { ...q, id: 'tt1234568' }, AbortSignal.timeout(2000), f));
        expect(calls).toBe(1);
        expect(second.sources[0]?.code).toBe('RECOVERING');
    });
    it('mantém slots até terminar leitura de corpo, mesmo entre títulos diferentes', async () => {
        const bodies: ReadableStreamDefaultController<Uint8Array>[] = [];
        let calls = 0;
        const f: typeof fetch = async () => { calls++; return new Response(new ReadableStream<Uint8Array>({ start(controller) { bodies.push(controller); controller.enqueue(new TextEncoder().encode('<p>Nenhum resultado</p>')); } })); };
        const only = { ...q, title: 'Demo', titlePt: undefined, titleOriginal: undefined };
        const a = searchSite(SITES.redetorrents, only, AbortSignal.timeout(2000), f);
        const b = searchSite(SITES.redetorrents, { ...only, id: 'tt1234568' }, AbortSignal.timeout(2000), f);
        await tick();
        const cancel = new AbortController();
        const c = searchSite(SITES.redetorrents, { ...only, id: 'tt1234569' }, cancel.signal, f);
        await tick();
        expect(calls).toBe(2);
        cancel.abort();
        await c;
        expect(calls).toBe(2);
        bodies.forEach(controller => controller.close());
        await Promise.all([a, b]);
        expect(calls).toBe(2);
    });
    it.each([['<p>Nenhum resultado encontrado</p>', 'EMPTY'], ['<html><h1>Manutenção desconhecida</h1></html>', 'LAYOUT_UNRECOGNIZED']])('não confunde página %s com vazio comprovado', async (html, code) => {
        const trace = newTrace();
        await traces.run(trace, () => searchSite(SITES.redetorrents, { ...q, titlePt: undefined, titleOriginal: undefined }, AbortSignal.timeout(1000), async () => new Response(html)));
        expect(trace.sources[0]?.code).toBe(code);
        expect(trace.sources[0]?.ok).toBe(code === 'EMPTY');
    });
});
