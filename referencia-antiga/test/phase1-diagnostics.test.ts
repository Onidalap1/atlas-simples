import { afterEach, describe, it, expect, vi } from 'vitest';
import { newTrace, traces, event, streamDecision } from '../src/trace.js';
import { resolveMeta, clearMetaCache } from '../src/meta.js';
import { handleStream } from '../src/handler.js';
import { createCustomProvider } from '../src/providers/custom.js';
import { pageStreams, SITES } from '../src/providers/sites.js';
import type { Stream, StreamQuery } from '../src/types.js';
import { fromUpstream } from '../src/providers/upstream.js';
const hash = 'b'.repeat(40);
const q: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt1234567', rawId: 'tt1234567', title: 'Demo', year: 2020 };
const post = '<h1>Demo Torrent (2020)</h1><a href="magnet:?xt=urn:btih:' + hash + '&dn=Demo.2020.1080p">Download</a>';
afterEach(() => { clearMetaCache(); vi.restoreAllMocks(); });
describe('observações sem modificar metadados ou chave de busca', () => {
    it('conserva eventos find/aliases e nomes com língua solicitada, não confirmada', async () => {
        const key = 'chave-ficticia-privada';
        const f: typeof fetch = async (input) => String(input).includes('alternative_titles') ? new Response('', { status: 403 }) : String(input).includes('themoviedb') ? Response.json({ movie_results: [{ id: 1, title: '名前', original_title: '名前', release_date: '2020-01-01' }] }) : Response.json({ meta: { name: 'Demo', year: 2020 } });
        const a = newTrace();
        const result = await traces.run(a, () => resolveMeta(q, { tmdbKey: key, fetch: f, onStatus: () => { throw new Error('observador falhou'); } }));
        expect(result.title).toBe('Demo');
        expect(result.titlePt).toBe('名前');
        expect(a.serviceEvents).toEqual(expect.arrayContaining([expect.objectContaining({ service: 'tmdb', operation: 'find_ptBR', state: 'ok' }), expect.objectContaining({ service: 'tmdb', operation: 'alternative_titles', state: 'http_error', httpStatus: 403 })]));
        expect(a.names).toEqual(expect.arrayContaining([expect.objectContaining({ name: '名前', localeRequested: 'pt-BR' })]));
        expect(a.names.some(x => x.localeConfirmed)).toBe(false);
        expect(JSON.stringify(a)).not.toContain(key);
        expect(Object.keys(result)).not.toContain('requestId');
        const b = newTrace();
        expect(await traces.run(b, () => resolveMeta(q, { tmdbKey: key, fetch: f }))).toEqual(result);
        expect(b.serviceEvents).toEqual([{ service: 'metadata', operation: 'reuse', state: 'cached' }]);
        expect(b.names.every(n => n.origin === 'cache')).toBe(true);
    });
    it('falha Kitsu é atribuída ao Kitsu, com erros sanitizados', async () => {
        const t = newTrace();
        await traces.run(t, () => resolveMeta({ ...q, type: 'anime', idKind: 'kitsu', id: '1', rawId: 'kitsu:1:2' }, { fetch: async () => { throw new Error('https://private.test/token=private-secret'); } }));
        expect(t.serviceEvents).toContainEqual({ service: 'kitsu', operation: 'base', state: 'network_error' });
        expect(JSON.stringify(t)).not.toMatch(/private-secret|private.test/);
    });
    it('JSON inválido não se torna metadado confirmado só por responder HTTP200', async () => {
        const t = newTrace();
        await traces.run(t, () => resolveMeta(q, { fetch: async () => new Response('not json') }));
        expect(t.serviceEvents[0]?.state).toBe('parse_error');
        expect(t.names).toEqual([]);
    });
    it('timeout e HTTP401 do TMDB nunca são apresentados como ausência de obra', async () => {
        for (const failure of ['timeout', 'auth']) {
            clearMetaCache();
            const t = newTrace();
            await traces.run(t, () => resolveMeta(q, { tmdbKey: 'ficticia', fetch: async (input) => { if (!String(input).includes('themoviedb'))
                    return Response.json({ meta: { name: 'Demo' } }); if (failure === 'auth')
                    return new Response('', { status: 401 }); throw new DOMException('secret-token', 'TimeoutError'); } }));
            expect(t.serviceEvents.some(e => e.state === 'no_match')).toBe(false);
            expect(t.serviceEvents).toContainEqual(expect.objectContaining({ service: 'tmdb', state: failure === 'auth' ? 'http_error' : 'timeout' }));
            expect(JSON.stringify(t)).not.toContain('secret-token');
        }
    });
});
describe('decisões por candidato, modos e origem de evidências', () => {
    it('saturação de coleta, união ou disponibilidade preserva etapas finais prioritárias',()=>{
        for(const stage of ['source','discovery','deduplication','availability']){const t=newTrace();traces.run(t,()=>{for(let i=0;i<600;i++)event(stage,'CANDIDATE','accepted');event('availability','PREPARATION_DISABLED','rejected');event('delivery','DELIVERED','accepted');});expect(t.decisions).toContainEqual(expect.objectContaining({stage:'delivery',code:'DELIVERED'}));if(stage!=='availability')expect(t.decisions).toContainEqual(expect.objectContaining({stage:'availability',code:'PREPARATION_DISABLED'}));expect(t.decisions.length).toBeLessThanOrEqual(500);}
    });
    it('eventos de rede não escondem a decisão final quando o relatório é resumido',()=>{
        const t=newTrace();traces.run(t,()=>{for(let i=0;i<600;i++)event('request','PAGE_READ','accepted');for(let i=0;i<500;i++)event('identity','TITLE_OR_YEAR_MISMATCH','rejected');streamDecision({provider:'Starck',name:'Demo',extra:{infoHash:hash}},'availability','PREPARATION_DISABLED','rejected');});
        expect(t.decisions).toContainEqual(expect.objectContaining({stage:'availability',code:'PREPARATION_DISABLED'}));expect(t.decisions.length).toBeLessThanOrEqual(500);expect(t.counts['request:PAGE_READ']).toBe(600);expect(t.truncated).toBe(true);
    });
    it('nome privado de provedor nunca aparece nos eventos do diagnóstico', async () => {
        let report: any;
        await handleStream('', 'movie', 'tt1234567.json', { providers: [{ id: 'fake', search: async () => [{ provider: 'https://private.example/personal-token', name: 'Demo', url: 'https://private.example/play-token' }] }], resolve: async () => q, onSearch: r => report = r });
        expect(JSON.stringify(report)).not.toMatch(/personal-token|play-token|private.example/);
    });
    it('duas fontes do mesmo hash conservam evidências e campos vazios não viram declaração de áudio', async () => {
        const a = fromUpstream({ infoHash: hash, name: 'External', title: 'Demo.S02E01.ENG', languages: [] }, 'A')!;
        const b = fromUpstream({ infoHash: hash, name: 'External', title: 'Demo.S02E01', languages: ['Portuguese'] }, 'B')!;
        let report: any;
        await handleStream('', 'movie', 'tt1234567.json', { providers: [{ id: 'a', search: async () => [a] }, { id: 'b', search: async () => [b] }], resolve: async () => q, onSearch: r => report = r });
        const c = report.trace.candidates.find((c: any) => c.kind === 'release');
        expect(c.evidence).toEqual(expect.arrayContaining([expect.objectContaining({ provider: 'A', kind: 'audio', language: 'English', source: 'release-label', status: 'indicated' }), expect.objectContaining({ provider: 'B', kind: 'audio', language: 'Portuguese', source: 'provider-field', status: 'declared' })]));
        expect(c.numberingEvidence).toContainEqual({ literal: 'S02E01', source: 'provider-title' });
    });
    it('separa perdas por filtro e limite, sem expor chaves privadas ou hashes', async () => {
        const streams: Stream[] = [0, 1, 2].map(i => ({ provider: 'Demo', name: 'Demo ' + i, url: 'https://private.test/token-secret/' + i, resolution: i === 0 ? '720p' : '1080p', languages: [], extra: { infoHash: String(i).repeat(40) } }));
        const reports: any[] = [];
        const cfg = Buffer.from(JSON.stringify({ r: ['720p'], lh: 1 })).toString('base64url');
        const result = await handleStream(cfg, 'movie', 'tt1234567.json', { providers: [{ id: 'demo', search: async () => streams }], resolve: async () => q, onSearch: r => reports.push(r) });
        const report = reports.at(-1);
        expect(result.streams).toHaveLength(1);
        expect(report.removedByFilters).toBe(1);
        expect(report.removedByLimits).toBe(1);
        expect(report.trace.decisions).toEqual(expect.arrayContaining([expect.objectContaining({ stage: 'filter', code: 'RESOLUTION_EXCLUDED', candidateId: expect.any(String) }), expect.objectContaining({ stage: 'limit', code: 'HTTP_LIMIT' }), expect.objectContaining({ stage: 'delivery', code: 'DELIVERED' })]));
        expect(JSON.stringify(report)).not.toMatch(/token-secret|private.test|0{40}|1{40}|2{40}/);
    });
    it('legendas listadas não confirmam áudio nem o tipo da legenda', () => {
        const t = newTrace();
        const html = '<h1>Demo Torrent (2020)</h1><a href="magnet:?xt=urn:btih:' + hash + '&dn=' + encodeURIComponent('Demo.S02E01.[Multiple Subtitle][ENG][POR-BR]') + '">Download</a>';
        traces.run(t, () => pageStreams(html, q, SITES.redetorrents));
        const c = t.candidates.find(c => c.kind === 'release')!;
        expect(c.evidence).toContainEqual(expect.objectContaining({ kind: 'audio', status: 'unknown' }));
        expect(c.evidence).toContainEqual(expect.objectContaining({ kind: 'subtitle', language: 'POR-BR', source: 'release-label', provider: 'RedeTorrents', status: 'indicated', subtitleType: 'unknown' }));
        expect(c.observedNumbering).toContain('S02E01');
        expect(t.numbering.mapping).toBe('not_evaluated');
        expect(JSON.stringify(t)).not.toContain(hash);
    });
    it.each(['Agente Kim', 'My Royal Nemesis', '玉簟秋', 'Kusuriya no Hitorigoto'])('%s não ganha categoria editorial por suposição', async (title) => {
        let final: any;
        await handleStream('', 'series', 'tt1234567:1:2.json', { providers: [], resolve: async (parsed) => ({ ...parsed, title }), onSearch: r => final = r });
        expect(final.trace.category).toEqual({ value: 'unknown', status: 'unknown' });
    });
    it('limita candidatos/eventos e assinala truncamento', () => {
        const t = newTrace();
        traces.run(t, () => { for (let i = 0; i < 250; i++)
            pageStreams(post.replaceAll(hash, i.toString(16).padStart(40, '0')), q, SITES.redetorrents); });
        expect(t.candidates.length).toBeLessThanOrEqual(200);
        expect(t.decisions.length).toBeLessThanOrEqual(500);
        expect(t.truncated).toBe(true);
    });
});
describe('compartilhamento, datas e resultados parciais', () => {
    it('pedido já cancelado não cria trabalho de rede', async () => {
        const f = vi.fn(async () => new Response(''));
        const c = new AbortController();
        c.abort();
        await createCustomProvider(['redetorrents'], f, true).search(q, c.signal);
        await new Promise(r => setTimeout(r, 0));
        expect(f).not.toHaveBeenCalled();
    });
    it('cancelar todos os consumidores remove job da fila antes do acesso', async () => {
        const bodies: ReadableStreamDefaultController<Uint8Array>[] = [];
        let calls = 0;
        const f: typeof fetch = async () => { calls++; return new Response(new ReadableStream<Uint8Array>({ start(controller) { bodies.push(controller); controller.enqueue(new TextEncoder().encode('<p>Nenhum resultado</p>')); } })); };
        const provider = createCustomProvider(['redetorrents'], f, true);
        const singleName = { ...q, title: 'Cancellation fixture' };
        const a = provider.search(singleName, AbortSignal.timeout(2000));
        const b = provider.search({ ...singleName, id: 'tt1234568' }, AbortSignal.timeout(2000));
        await new Promise(r => setTimeout(r, 0));
        const c = new AbortController();
        const orphan = provider.search({ ...singleName, id: 'tt1234569' }, c.signal);
        await new Promise(r => setTimeout(r, 0));
        expect(calls).toBe(2);
        c.abort();
        await orphan;
        bodies.forEach(c => c.close());
        await Promise.all([a, b]);
        await new Promise(r => setTimeout(r, 0));
        expect(calls).toBe(2);
    });
    it('reaproveita observação antiga sem fingir nova consulta', async () => {
        const f = vi.fn(async (input: string | URL | Request) => new Response(String(input).includes('index.php') ? '<a class="cover-link" href="https://redestorrents.com/demo/">Demo</a>' : post));
        const provider = createCustomProvider(['redetorrents'], f as typeof fetch, true);
        const a = newTrace();
        await traces.run(a, () => provider.search(q, AbortSignal.timeout(2000)));
        const b = newTrace();
        await traces.run(b, () => provider.search(q, AbortSignal.timeout(2000)));
        expect(b.sources[0]?.origin).toBe('cache');
        expect(b.sources[0]?.observedAt).toBe(a.sources[0]?.observedAt);
        expect(b.sources[0]?.checkedAt).toBe(a.sources[0]?.checkedAt);
        expect(f).toHaveBeenCalledTimes(2);
        expect(b.candidates.find(c => c.kind === 'release')?.id).toBeDefined();
        expect(JSON.stringify(b)).not.toContain(hash);
    });
    it('um consumidor expira após resultado parcial sem abortar o consumidor compartilhado', async () => {
        let release!: (r: Response) => void;
        const slow = new Promise<Response>(r => release = r);
        const f: typeof fetch = async (input) => String(input).includes('index.php') ? new Response('<a class="cover-link" href="https://redestorrents.com/demo/">Demo</a><a class="cover-link" href="https://redestorrents.com/slow/">Demo</a>') : String(input).includes('/slow/') ? slow : new Response(post);
        const provider = createCustomProvider(['redetorrents'], f, true);
        const a = newTrace(), b = newTrace();
        const first = traces.run(a, () => provider.search(q, AbortSignal.timeout(60)));
        const second = traces.run(b, () => provider.search(q, AbortSignal.timeout(2000)));
        expect(await first).toHaveLength(1);
        expect(a.sources[0]?.code).toBe('TIMEOUT');
        const snapshot = JSON.stringify(a);
        release(new Response('<h1>Outro Filme (2020)</h1>'));
        expect(await second).toHaveLength(1);
        expect(JSON.stringify(a)).toBe(snapshot);
        expect(b.sources[0]?.origin).toBe('shared');
    });
});
