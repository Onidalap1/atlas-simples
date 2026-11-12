import { afterEach, describe, it, expect, vi } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { episodeMatches } from '../src/torrents.js';
import { pageMatches, pageStreams, SITES } from '../src/providers/sites.js';
import { cachedVideo, selectVideoFile, TorBox } from '../src/torbox.js';
import { clearMetaCache, resolveMeta } from '../src/meta.js';
import { streamLanguages } from '../src/languages.js';
import { createApp } from '../src/server.js';
import { ProfileStore } from '../src/profiles.js';
import { normalizeConfig } from '../src/config.js';
import type { StreamQuery, Stream } from '../src/types.js';
import { handleStream } from '../src/handler.js';
import { traces } from '../src/trace.js';
const hash = 'a'.repeat(40);
const series: StreamQuery = { type: 'series', idKind: 'imdb', id: 'tt1196946', rawId: 'tt1196946:5:5', season: 5, episode: 5, titlePt: 'O Mentalista', title: 'The Mentalist', year: 2008 };
const movie: StreamQuery = { type: 'movie', idKind: 'imdb', id: 'tt1234567', rawId: 'tt1234567', title: 'Demo', year: 2020 };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { vi.restoreAllMocks(); clearMetaCache(); for (const job of cleanup.splice(0))
    await job(); });
async function running(app: ReturnType<typeof createApp>) { await new Promise<void>(r => app.listen(0, '127.0.0.1', r)); cleanup.push(() => new Promise<void>(r => { app.closeAllConnections(); app.close(() => r()); })); return `http://127.0.0.1:${(app.address() as AddressInfo).port}`; }
function deferred<T = void>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => resolve = r); return { promise, resolve }; }
describe('correspondencia consolidada', () => {
    it.each([['Show.S01E03.mkv', 1, 3, true], ['Show.1x03.mkv', 1, 3, true], ['Show.Ep03.mkv', 1, 3, true], ['Show.Ep03.mkv', undefined, 3, false], ['Show.S02E03.mkv', 1, 3, false], ['Show.S01E03-E04.mkv', 1, 4, true], ['Show.S01E03-E04.mkv', 1, 5, false]] as const)('%s / T%sE%s', (name, season, episode, yes) => expect(episodeMatches(name, season, episode)).toBe(yes));
    it('IMDb geral nao ignora sequencia Mushoku Tensei 2/II', () => {
        const q = { ...series, id: 'tt13293588', season: 1, episode: 6, title: 'Mushoku Tensei: Jobless Reincarnation', titlePt: 'Mushoku Tensei', year: 2021 };
        for (const sequel of ['2', 'II'])
            expect(pageMatches(`<h1>Mushoku Tensei ${sequel} (2024) Legendado</h1><script type="application/ld+json">{"@type":"TVSeries","sameAs":"https://imdb.com/title/tt13293588"}</script>`, q)).toBe(false);
    });
    it('pagina geral do Mentalista oferece pacote como candidato que exige selecao', () => {
        const html = `<h1>O Mentalista Torrent</h1><a href="magnet:?xt=urn:btih:${hash}&dn=O%20Mentalista%205%C2%AA%20Temporada%20(2012)%20Dublado%20720p">Download</a>`;
        expect(pageStreams(html, series, SITES.redetorrents)).toMatchObject([{ seasonPack: true, extra: { infoHash: hash } }]);
    });
    it('Starck data-u extrai apenas hash valido, nunca executa intermediario', () => {
        const q = { ...series, title: 'Neagley', titlePt: 'Neagley', season: 1, episode: 3 };
        const encoded = [...`magnet:?xt=urn:btih:${hash}&dn=nao-confiar`].map(c => c + 'xx').join('');
        const html = `<h1>Neagley - 1ª Temporada</h1><a data-u="${encoded}" href="https://ad.invalid">Abrir</a>`;
        expect(pageStreams(html, q, SITES.starck)).toMatchObject([{ seasonPack: true, extra: { infoHash: hash } }]);
        expect(pageStreams(html.replace(encoded, 'codigo-invalido'), q, SITES.starck)).toEqual([]);
    });
    it('arquivo unico sem numero exige release correto e nao sobrepoe conflito', () => {
        const files = [{ id: 7, name: 'video.mkv', size: 100 }];
        expect(selectVideoFile(files, 5, 5, 'The.Mentalist.S05E05')).toBe(7);
        expect(() => selectVideoFile(files, 5, 5, 'The.Mentalist.S05E06')).toThrow();
        expect(() => selectVideoFile([{ id: 7, name: 'S04.video.mkv', size: 100 }], 5, 5, 'The.Mentalist.S05E05')).toThrow();
        expect(cachedVideo({ cached: true, files: [{ name: 'The.Mentalist.S05E05.mkv', size: 595000000 }] }, 5, 5)?.sizeBytes).toBe(595000000);
    });
    it('legendas listadas nao viram audio e campos declarados preservam evidencia', () => {
        expect(streamLanguages(undefined, '[Multiple Subtitle][ENG][POR-BR][SPA]', 'RedeTorrents')).toEqual([]);
        expect(streamLanguages(['pt-br'], '[Multiple Subtitle][ENG]', 'Demo')).toEqual(['Portuguese (Brazil)']);
    });
    it('TMDB parcial permite nova tentativa apos 31s', async () => {
        let now = Date.now();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        let calls = 0;
        const f: typeof fetch = async (input) => { if (String(input).includes('themoviedb')) {
            calls++;
            return new Response('{}', { status: 401 });
        } return Response.json({ meta: { name: 'The Mentalist', year: 2008 } }); };
        await resolveMeta(series, { fetch: f, tmdbKey: 'ficticia-sem-segredos' });
        now += 31000;
        await resolveMeta(series, { fetch: f, tmdbKey: 'ficticia-sem-segredos' });
        expect(calls).toBe(2);
    });
});
describe('perfis, privacidade e revogacao concorrente', () => {
    async function fixture(provider?: () => Promise<Stream[]>, resolve?: () => Promise<string>) {
        const dir = await mkdtemp(join(tmpdir(), 'atlas-private-'));
        cleanup.push(() => rm(dir, { recursive: true, force: true }));
        const store = await ProfileStore.open(join(dir, 'profiles.json'));
        const id = await store.save({ config: normalizeConfig({ st: 'http' }), torboxApiKey: 'chave-ficticia' });
        const native: Stream = { provider: 'demo', name: 'Demo', magnet: `magnet:?xt=urn:btih:${hash}`, extra: { infoHash: hash } };
        const app = createApp({ providers: [{ id: 'demo', search: provider || (async () => [native]) }], resolve: async () => movie }, { profiles: store, torboxFactory: () => ({ resolve: resolve || (async () => 'https://cdn.test/video.mkv') }) });
        const base = await running(app);
        const html = await (await fetch(base + '/configure')).text();
        const csrf = JSON.parse(html.match(/const bootstrap = (.+);/)![1]!).csrf;
        const post = async (action: string) => fetch(base + '/api/profiles', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', 'X-Config-Token': csrf }, body: JSON.stringify({ profileId: id, action, config: { st: 'http' }, tmdbKey: '', torboxApiKey: '' }) });
        return { dir, store, id, base, post, native };
    }
    it('salva mantendo link, salva novo, backup e exclui explicitamente', async () => { const f = await fixture(); const saved = await (await f.post('save')).json(); expect(saved.path).toBe('/' + f.id + '/manifest.json'); expect(await readFile(join(f.dir, 'profiles.json.backup'), 'utf8')).toContain('chave-ficticia'); const created = await (await f.post('new')).json(); expect(created.path).not.toBe(saved.path); expect(f.store.get(f.id)).toBeDefined(); await f.post('delete'); expect(f.store.get(f.id)).toBeUndefined(); expect((await fetch(f.base + '/' + f.id + '/manifest.json')).status).toBe(404); });
    it.each(['delete', 'rotate', 'save'])('busca pendente nao emite ticket apos %s', async (action) => {
        const started = deferred();
        const gate = deferred<Stream[]>();
        const f = await fixture(async () => { started.resolve(); return gate.promise; });
        const pending = fetch(f.base + '/' + f.id + '/stream/movie/tt1234567.json');
        await started.promise;
        await f.post(action);
        gate.resolve([f.native]);
        const response = await pending;
        expect(response.status).toBe(410);
        expect(await response.text()).not.toContain('/play/');
    });
    it('reproducao em andamento nao entrega CDN depois de revogacao', async () => { const gate = deferred<string>(); const started = deferred(); const f = await fixture(undefined, async () => { started.resolve(); return gate.promise; }); const body = await (await fetch(f.base + '/' + f.id + '/stream/movie/tt1234567.json')).json(); const pending = fetch(body.streams[0].url, { redirect: 'manual' }); await started.promise; await f.post('rotate'); gate.resolve('https://cdn.test/video.mkv'); const response = await pending; expect(response.status).toBe(410); expect(response.headers.get('location')).toBeNull(); });
});
describe('diagnostico e politica de disponibilidade', () => {
    it('somente cache sem TorBox nunca entrega nativo P2P', async () => {
        const native: Stream = { provider: 'Demo', name: 'Demo', magnet: 'magnet:?xt=urn:btih:' + hash, display: { release: 'Demo' }, extra: { infoHash: hash } };
        const base = await running(createApp({ providers: [{ id: 'demo', search: async () => [native] }], resolve: async () => movie }));
        const cfg = Buffer.from(JSON.stringify({ oc: true })).toString('base64url');
        expect((await (await fetch(base + '/' + cfg + '/stream/movie/tt1234567.json')).json()).streams).toEqual([]);
        expect((await (await fetch(base + '/' + cfg + '/diagnose/movie/tt1234567.json')).json()).report.trace.rejected.TORBOX_NOT_CONFIGURED).toBe(1);
    });
    it('ausencia confirmada sem preparacao nao vira cartao HTTP desconhecido', async () => {
        const native: Stream = { provider: 'Demo', name: 'Demo', magnet: 'magnet:?xt=urn:btih:' + hash, display: { release: 'Demo' }, extra: { infoHash: hash } };
        const base = await running(createApp({ providers: [{ id: 'demo', search: async () => [native] }], resolve: async () => movie }, { torbox: { resolve: async () => { throw new Error('Nunca selecionar'); }, inspect: async () => new Map([[hash, { cached: false, files: [] }]]) } }));
        const cfg = Buffer.from(JSON.stringify({ st: 'http' })).toString('base64url');
        expect((await (await fetch(base + '/' + cfg + '/stream/movie/tt1234567.json')).json()).streams).toEqual([]);
        expect((await (await fetch(base + '/' + cfg + '/diagnose/movie/tt1234567.json')).json()).report.trace.rejected.PREPARATION_DISABLED).toBe(1);
    });
    it('diagnosticos simultaneos devolvem seu proprio ID e nao alteram historico app', async () => {
        const app = createApp({ providers: [], resolve: async (q) => { await new Promise(r => setTimeout(r, q.id.endsWith('1') ? 25 : 1)); traces.getStore()!.services.demo = q.id; return q; } });
        const base = await running(app);
        const [a, b] = await Promise.all(['tt1234561', 'tt1234562'].map(id => fetch(base + '/diagnose/movie/' + id + '.json').then(r => r.json())));
        expect(a.report.id).toBe('tt1234561');
        expect(a.report.trace.services.demo).toBe('tt1234561');
        expect(b.report.id).toBe('tt1234562');
        expect(a.report.requestId).not.toBe(b.report.requestId);
        expect((await (await fetch(base + '/health')).json()).lastSearch).toBeNull();
    });
    it('sem permissao nao cria torrent fora do cache', async () => { const calls: string[] = []; const f: typeof fetch = async (input) => { calls.push(String(input)); return Response.json({ success: true, data: [] }); }; const tb = new TorBox('ficticia', f); await expect(tb.resolve('magnet:?xt=urn:btih:' + hash, hash, 1, 1, 'Demo.S01E01', false)).rejects.toThrow(); expect(calls.some(u => u.includes('createtorrent'))).toBe(false); });
    it('somente cache oculta desconhecido e diagnostica sem falso inexistente', async () => {
        const native: Stream = { provider: 'Demo', name: 'Demo', magnet: 'magnet:?xt=urn:btih:' + hash, display: { release: 'Demo' }, extra: { infoHash: hash } };
        const app = createApp({ providers: [{ id: 'demo', search: async () => [native] }], resolve: async () => movie }, { torbox: { resolve: async () => 'https://cdn.test/video', inspect: async () => new Map() } });
        const base = await running(app);
        const cfg = Buffer.from(JSON.stringify({ oc: true, st: 'http' })).toString('base64url');
        const result = await (await fetch(base + '/' + cfg + '/diagnose/movie/tt1234567.json')).json();
        expect(result.report.found).toBe(1);
        expect(result.report.returned).toBe(0);
        expect(result.report.trace.rejected.CACHE_NOT_CONFIRMED).toBe(1);
    });
});
it('intervalo nao fica disponivel em P2P sem indice de arquivo', async () => {
    const q = { ...series, season: 1, episode: 4, title: 'Demo Show', titlePt: 'Demo Show', year: 2020 };
    const html = '<h1>Demo Show - 1ª Temporada Torrent (2020)</h1><a href="magnet:?xt=urn:btih:' + hash + '&dn=Demo.Show.S01E03-E04.1080p">Download</a>';
    const streams = pageStreams(html, q, SITES.redetorrents);
    expect(streams[0]?.requiresFileSelection).toBe(true);
    expect((await handleStream('', 'series', 'tt1196946:1:4.json', { providers: [{ id: 'demo', search: async () => streams }], resolve: async () => q })).streams).toEqual([]);
});
it.each(['Demo.Show.S02/Ep03.mkv', 'Demo.Show.S01E02/Ep03.mkv', 'Demo.Show.S01E02/video.mkv'])('caminho completo nao perde conflito: %s', name => {
    const files = [{ id: 7, name, short_name: name.split('/').pop(), size: 100 }];
    expect(() => selectVideoFile(files, 1, 3, 'Demo.Show.S01E03')).toThrow();
    expect(cachedVideo({ cached: true, files }, 1, 3, 'Demo.Show.S01E03')).toBeUndefined();
});
it('temporada sem ordinal nao vira sequencia', () => expect(pageMatches('<h1>Magnatas do Crime 2 Temporada Torrent (2026)</h1><script type="application/ld+json">{"@type":"TVSeries","sameAs":"https://imdb.com/title/tt13210838"}</script>', { ...series, id: 'tt13210838', title: 'The Gentlemen', titlePt: 'Magnatas do Crime', season: 2, episode: 1 })).toBe(true));
it('duas selecoes de episodios compartilham uma unica criacao por conta e hash', async () => {
    let created = false;
    let creations = 0;
    const f: typeof fetch = async (input) => { const url = String(input); if (url.includes('createtorrent')) {
        creations++;
        await new Promise(r => setTimeout(r, 10));
        created = true;
        return Response.json({ success: true, data: { torrent_id: 1 } });
    } if (url.includes('mylist'))
        return Response.json({ success: true, data: created ? [{ id: 1, hash, download_present: true, files: [{ id: 1, name: 'Demo.S01E01.mkv', size: 10 }, { id: 2, name: 'Demo.S01E02.mkv', size: 10 }] }] : [] }); return Response.json({ success: true, data: 'https://cdn.test/video.mkv' }); };
    const a = new TorBox('same-test-account', f), b = new TorBox('same-test-account', f);
    await Promise.all([a.resolve('magnet:?xt=urn:btih:' + hash, hash, 1, 1, 'Demo.S01', true), b.resolve('magnet:?xt=urn:btih:' + hash, hash, 1, 2, 'Demo.S01', true)]);
    expect(creations).toBe(1);
});
it('1x03 identifica temporada em pagina geral', () => {
    const q = { ...series, title: 'Demo Show', titlePt: 'Demo Show', season: 1, episode: 3, year: 2020 };
    expect(pageStreams('<h1>Demo Show Torrent</h1><a href="magnet:?xt=urn:btih:' + hash + '&dn=Demo.Show.1x03.1080p">Download</a>', q, SITES.redetorrents)).toMatchObject([{ extra: { infoHash: hash } }]);
});
it('fallback conta todos os videos principais, antes de excluir conflitos', () => {
    const files = [{ id: 7, name: 'video.mkv', size: 12345 }, { id: 8, name: 'Demo.Show.S01E02.mkv', size: 20000 }];
    expect(() => selectVideoFile(files, 1, 3, 'Demo.Show.S01E03')).toThrow();
    expect(cachedVideo({ cached: true, files }, 1, 3, 'Demo.Show.S01E03')).toBeUndefined();
    expect(selectVideoFile([...files, { id: 9, name: 'Demo.Show.S01E03.mkv', size: 10000 }], 1, 3, 'Demo.Show.S01E03')).toBe(9);
});
