import {describe, it, expect, vi} from 'vitest';
import {searchSite, SITES} from '../src/providers/sites.js';
import {declaredPublicPostUrl, publicPostHtml} from '../src/providers/bludv-public-post.js';
import {traces, newTrace} from '../src/trace.js';
import type {StreamQuery} from '../src/types.js';

const origin = SITES.bludv.baseUrl;
const page = origin + '/obra-temporada-2/';
const endpoint = origin + '/wp-json/wp/v2/posts/123';
const hash = 'a'.repeat(40);
const query: StreamQuery = {type:'series', idKind:'imdb', id:'tt1234567', rawId:'tt1234567:2:1', title:'Obra', season:2, episode:1};
const html = `<link rel="alternate" type="application/json" href="${endpoint}"><h1>Obra 2 Temporada</h1><main><p>Áudio: Português</p></main>`;
const content = (name = 'Obra.S02E01.1080p.DUAL') => `<a href="magnet:?xt=urn:btih:${hash}&dn=${name}">Download</a>`;
const payload = (rendered = content()) => ({id:123, link:page, status:'publish', content:{protected:false, rendered}});

describe('BluDV integrado ao leitor nativo', () => {
    it('recupera conteúdo público declarado e preserva contexto de áudio e episódio', async () => {
        const f = vi.fn(async (input: string | URL | Request) => {
            const url = new URL(String(input));
            if (url.search) return new Response('<main><div class="post"><div class="title"><a href="/obra-temporada-2/">Obra 2 Temporada</a></div></div></main>');
            return url.pathname.includes('/wp-json/') ? Response.json(payload()) : new Response(html);
        });
        const out = await searchSite(SITES.bludv, query, AbortSignal.timeout(3000), f as typeof fetch);
        expect(out).toHaveLength(1);
        expect(out[0]?.extra?.infoHash).toBe(hash);
        expect(out[0]?.languages).toContain('Portuguese');
        expect(out[0]?.mediaHints?.some(h => h.source === 'page-label')).toBe(true);
        expect(f).toHaveBeenCalledTimes(3);
    });
    it.each([payload(content('Obra.S02E02.1080p')), {...payload(), id:456}, {...payload(), link:origin+'/outra/'}, {...payload(), status:'private'}, {...payload(), content:{protected:true, rendered:content()}}])('não libera episódio ou representação incompatível', async data => {
        const f: typeof fetch = async input => new Response(new URL(String(input)).search ? '<h2 class="entry-title"><a href="/obra-temporada-2/">Obra 2 Temporada</a></h2>' : String(input).includes('/wp-json/') ? JSON.stringify(data) : html);
        expect(await searchSite(SITES.bludv, query, AbortSignal.timeout(3000), f)).toEqual([]);
    });
    it('mantém magnet direto sem consultar REST ou seguir gate', async () => {
        const f = vi.fn(async input => new Response(new URL(String(input)).search ? '<h2 class="entry-title"><a href="/obra-temporada-2/">Obra 2 Temporada</a></h2>' : html+content()));
        expect(await searchSite(SITES.bludv, query, AbortSignal.timeout(3000), f)).toHaveLength(1);
        expect(f).toHaveBeenCalledTimes(2);
    });
    it('403 e REST inválido são falhas explícitas, sem vazio saudável', async () => {
        for (const status of [403, 429]) {
            const trace = newTrace();
            const f: typeof fetch = async () => new Response('', {status});
            expect(await traces.run(trace, () => searchSite(SITES.bludv, query, AbortSignal.timeout(3000), f))).toEqual([]);
            expect(trace.sources[0]?.ok).toBe(false);
            expect(trace.sources[0]?.code).toBe(status === 403 ? 'BLOCKED' : 'RATE_LIMITED');
        }
    });
    it('não confunde script residual com desafio nem aceita endpoints ambíguos', async () => {
        expect(declaredPublicPostUrl(html+`<link rel="alternate" type="application/json" href="${origin}/wp-json/wp/v2/posts/456">`,page)).toBeUndefined();
        expect(publicPostHtml(payload(), html, page+'?private=1', endpoint)).toBeUndefined();
        const f: typeof fetch = async () => new Response('<main class="no-results">Nenhum resultado</main><script>const text="cf-chl-";</script>');
        const trace = newTrace();
        await traces.run(trace, () => searchSite(SITES.bludv, query, AbortSignal.timeout(3000), f));
        expect(trace.sources[0]).toMatchObject({ok:true, code:'EMPTY'});
    });
});
