import { afterEach, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { TorBox, TorBoxError } from '../src/torbox.js';
import { ProfileStore } from '../src/profiles.js';
import { encodeConfig, normalizeConfig } from '../src/config.js';

const hash = 'd'.repeat(40), secret = 'synthetic-account-secret';
const file = { id: 37, name: 'Example.S01E04.mkv', size: 2000 };
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.splice(0).map(close => close())); vi.useRealTimers(); });
const item = (extra: Record<string, unknown> = {}) => ({ id: 91, hash, name: 'private-account-title', progress: 0.247755, seeds: 0, download_finished: false, download_present: false, download_state: 'downloading', ...extra });

it.each([
    [item(), 'preparing'],
    [item({ download_state: 'stalled (no seeds)' }), 'waiting-for-seeders'],
    [item({ download_state: 'paused' }), 'paused'],
    [item({ download_state: 'completed', progress: 1 }), 'unknown'],
    [item({ download_state: 'private-state-' + secret }), 'unknown'],
    [item({ download_finished: 'true', download_present: 'true', progress: 1 }), 'preparing'],
    [item({ download_present: true, files: [file] }), 'ready'],
    [item({ download_finished: true, files: [{ ...file, name: 'Example.S01E05.mkv' }] }), 'file-unconfirmed'],
    [undefined, 'not-in-account'],
])('estado %j é avaliado sem criar torrent ou pedir link: %s', async (record, state) => {
    const api = vi.fn(async () => Response.json({ success: true, data: record ? [record] : [] }));
    const snapshot = await new TorBox(secret, api as typeof fetch).inspectPreparation(hash, 1, 4, 'Example S01E04', { workNames: ['Example'] });
    expect(snapshot.state).toBe(state);
    expect(Date.parse(snapshot.observedAt)).not.toBeNaN();
    expect(JSON.stringify(snapshot)).not.toMatch(/private|synthetic|Example/);
    expect(Object.keys(snapshot).every(key => ['state', 'observedAt', 'progress', 'seeders'].includes(key))).toBe(true);
    expect(api).toHaveBeenCalledTimes(1);
    expect(String(api.mock.calls[0])).not.toMatch(/requestdl|createtorrent|controltorrent/);
});

it.each([
    { progress: '0.5', seeds: '0' }, { progress: -1, seeds: -1 }, { progress: 1.01, seeds: 1.5 }, { progress: null, seeds: null },
])('não fabrica números a partir de %j', async fields => {
    const api: typeof fetch = async () => Response.json({ success: true, data: [item(fields)] });
    const snapshot = await new TorBox(secret, api).inspectPreparation(hash);
    expect(snapshot.progress).toBeUndefined(); expect(snapshot.seeders).toBeUndefined();
});

it('preserva zero confirmado, compartilha consultas e reutiliza observação por cinco segundos', async () => {
    vi.useFakeTimers();
    const api = vi.fn(async () => Response.json({ success: true, data: [item({ progress: 0 })] }));
    const client = new TorBox(secret, api as typeof fetch);
    const [a, b] = await Promise.all([client.inspectPreparation(hash), client.inspectPreparation(hash)]);
    expect(a).toEqual(b); expect(a).toMatchObject({ progress: 0, seeders: 0 }); expect(api).toHaveBeenCalledTimes(1);
    await client.inspectPreparation(hash); expect(api).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5001);
    await client.inspectPreparation(hash); expect(api).toHaveBeenCalledTimes(2);
});

it('contas distintas não compartilham observação e lista inválida não vira ausência', async () => {
    const api = vi.fn(async () => Response.json({ success: true, data: null }));
    for (const key of ['account-one', 'account-two']) await expect(new TorBox(key, api as typeof fetch).inspectPreparation(hash)).rejects.toMatchObject({ status: 502, reason: 'invalid-response' });
    expect(api).toHaveBeenCalledTimes(2);
});

async function fixture(withProfile = false) {
    let current = item();
    let deferred: Promise<Response> | undefined;
    const events: unknown[] = [];
    const api = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/checkcached')) return Response.json({ success: true, data: [{ hash, files: [file] }] });
        if (url.includes('/mylist')) return deferred ? (await deferred).clone() : Response.json({ success: true, data: [current] });
        if (url.includes('/requestdl')) return Response.json({ success: true, data: 'https://cdn.test/synthetic-video.mkv' });
        throw new Error('Criação e download proibidos neste teste');
    });
    let store: ProfileStore | undefined, config = encodeConfig(normalizeConfig({ st: 'http' }));
    if (withProfile) {
        const dir = await mkdtemp(join(tmpdir(), 'atlas-preparation-'));
        store = await ProfileStore.open(join(dir, 'profiles.json'));
        config = await store.save({ config: normalizeConfig({ st: 'http' }), torboxApiKey: secret });
        closers.push(() => rm(dir, { recursive: true, force: true }));
    }
    const client = new TorBox(secret, api as typeof fetch);
    const app = createApp({ providers: [{ id: 'fixture', search: async () => [{ provider: 'Fixture', name: 'Example S01E04', magnet: 'magnet:?xt=urn:btih:' + hash, extra: { infoHash: hash }, display: { release: 'Example S01E04' } }] }], resolve: async query => ({ ...query, title: 'Example' }) }, { torbox: client, ...(store ? { profiles: store, torboxFactory: () => new TorBox(secret, api as typeof fetch) } : {}), onPlayback: event => events.push(event) });
    await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
    closers.unshift(() => new Promise<void>(resolve => { app.closeAllConnections(); app.close(() => resolve()); }));
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const html = await (await fetch(base + '/configure')).text();
    const token = JSON.parse(html.match(/const bootstrap = (.+);/)![1]!).csrf;
    const statusUrl = `${base}/${config}/playback-status`;
    const { streams } = await (await fetch(`${base}/${config}/stream/series/tt1234567:1:4.json`)).json();
    const selected = await fetch(streams[0].url, { redirect: 'manual' }); expect(selected.status).toBe(503);
    const health = await (await fetch(`${base}/${config}/health`)).json();
    const headers = { 'X-Config-Token': token, 'X-Playback-Request': health.lastPlayback.requestId };
    return { base, config, statusUrl, token, headers, playUrl: streams[0].url, api, events, setItem: (value: typeof current) => { current = value; }, defer: (value: Promise<Response>) => { deferred = value; } };
}

it('atualização manual só lê a conta, reconhece arquivo pronto e mantém tentativa/reprodução separadas', async () => {
    const f = await fixture();
    let health = await (await fetch(`${f.base}/${f.config}/health`)).json();
    expect(health.lastPlayback.preparation).toMatchObject({ state: 'preparing', progress: 0.247755, seeders: 0 });
    f.setItem(item({ download_present: true, files: [file] }));
    const response = await fetch(f.statusUrl, { headers: f.headers }); expect(response.status).toBe(200);
    const text = await response.text(); expect(JSON.parse(text).preparation.state).toBe('ready');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(text).not.toMatch(/private|synthetic|Example|torrent_id|file_id/);
    health = await (await fetch(`${f.base}/${f.config}/health`)).json();
    expect(health.lastPlayback).toMatchObject({ state: 'pending', status: 503, preparation: { state: 'ready' } });
    expect(f.events).toHaveLength(2); // Atualização de estado não inventa nova reprodução.
    expect((await (await fetch(f.base + '/health')).json()).lastPlayback).toBeNull();
    const calls = f.api.mock.calls.length;
    const other = encodeConfig(normalizeConfig({ st: 'http', oc: true }));
    expect((await fetch(`${f.base}/${other}/playback-status`, { headers: f.headers })).status).toBe(409);
    expect(f.api).toHaveBeenCalledTimes(calls);
    expect(f.api.mock.calls.every(([url]) => /checkcached|mylist/.test(String(url)))).toBe(true);
});

it('sem token, origem diferente ou método HEAD não há consulta de conta', async () => {
    const f = await fixture(), calls = f.api.mock.calls.length;
    expect((await fetch(f.statusUrl)).status).toBe(403);
    expect((await fetch(f.statusUrl, { headers: { ...f.headers, Origin: 'https://foreign.test' } })).status).toBe(403);
    expect((await fetch(f.statusUrl, { method: 'HEAD', headers: f.headers })).status).toBe(405);
    expect(f.api).toHaveBeenCalledTimes(calls);
});

it('falha de atualização apaga observação anterior sem falsificar ausência ou preparação atual', async () => {
    const f = await fixture();
    f.defer(Promise.resolve(new Response('private-detail', { status: 429 })));
    const response = await fetch(f.statusUrl, { headers: f.headers });
    expect(response.status).toBe(502); expect(await response.json()).toEqual({ reason: 'rate-limited' });
    const health = await (await fetch(`${f.base}/${f.config}/health`)).json();
    expect(health.lastPlayback.preparation).toBeUndefined();
});

it('alteração de perfil durante consulta invalida o resultado e a seleção antiga', async () => {
    const f = await fixture(true);
    let finish!: (value: Response) => void;
    f.defer(new Promise(resolve => { finish = resolve; }));
    const before = f.api.mock.calls.length;
    const pending = fetch(f.statusUrl, { headers: f.headers });
    await vi.waitFor(() => expect(f.api.mock.calls.length).toBe(before + 1));
    const saved = await fetch(f.base + '/api/profiles', { method: 'POST', headers: { Origin: f.base, 'Content-Type': 'application/json', 'X-Config-Token': f.token }, body: JSON.stringify({ profileId: f.config, config: { st: 'http' }, torboxApiKey: '' }) });
    expect(saved.status).toBe(201);
    finish(Response.json({ success: true, data: [item({ download_present: true, files: [file] })] }));
    expect((await pending).status).toBe(409);
    expect((await fetch(f.statusUrl, { headers: f.headers })).status).toBe(409);
    expect((await (await fetch(`${f.base}/${f.config}/health`)).json()).lastPlayback).toBeNull();
});

it('seleção trocada entre health e status não mistura observações de duas tentativas', async () => {
    const f = await fixture();
    expect((await fetch(f.playUrl, { redirect: 'manual' })).status).toBe(503);
    const before = f.api.mock.calls.length;
    const response = await fetch(f.statusUrl, { headers: f.headers });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ reason: 'selection-changed' });
    expect(f.api).toHaveBeenCalledTimes(before);
});

it('tentativas no mesmo milissegundo mantêm a seleção mais nova quando a antiga termina depois', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let finish!: () => void;
    const slow = new Promise<void>(resolve => { finish = resolve; });
    let calls = 0;
    const client = {
        inspect: async () => new Map([[hash, { cached: true, files: [file] }]]),
        resolve: async () => { if (++calls === 1) await slow; throw new TorBoxError('Preparando', 503, 'preparing'); },
        inspectPreparation: async () => ({ state: 'ready' as const, observedAt: new Date().toISOString() }),
    };
    const app = createApp({ providers: [{ id: 'fixture', search: async () => [{ provider: 'Fixture', name: 'Example S01E04', magnet: 'magnet:?xt=urn:btih:' + hash, extra: { infoHash: hash }, display: { release: 'Example S01E04' } }] }], resolve: async query => ({ ...query, title: 'Example' }) }, { torbox: client });
    await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>(resolve => { app.closeAllConnections(); app.close(() => resolve()); }));
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`, config = encodeConfig(normalizeConfig({ st: 'http' }));
    const html = await (await fetch(base + '/configure')).text(), token = JSON.parse(html.match(/const bootstrap = (.+);/)![1]!).csrf;
    const { streams } = await (await fetch(`${base}/${config}/stream/series/tt1234567:1:4.json`)).json();
    const first = fetch(streams[0].url);
    await vi.waitFor(() => expect(calls).toBe(1));
    expect((await fetch(streams[0].url)).status).toBe(503);
    const latest = (await (await fetch(`${base}/${config}/health`)).json()).lastPlayback;
    finish(); expect((await first).status).toBe(503);
    expect((await (await fetch(`${base}/${config}/health`)).json()).lastPlayback.requestId).toBe(latest.requestId);
    expect((await fetch(`${base}/${config}/playback-status`, { headers: { 'X-Config-Token': token, 'X-Playback-Request': latest.requestId } })).status).toBe(200);
});

it('conclusão de reprodução revogada não substitui tentativa nova do perfil salvo', async () => {
    const f = await fixture(true);
    let finish!: (value: Response) => void;
    f.defer(new Promise(resolve => { finish = resolve; }));
    const count = f.api.mock.calls.length;
    const first = fetch(f.playUrl, { redirect: 'manual' });
    await vi.waitFor(() => expect(f.api.mock.calls.length).toBe(count + 1));
    expect((await fetch(f.base + '/api/profiles', { method: 'POST', headers: { Origin: f.base, 'Content-Type': 'application/json', 'X-Config-Token': f.token }, body: JSON.stringify({ profileId: f.config, config: { st: 'http' }, torboxApiKey: '' }) })).status).toBe(201);
    f.defer(Promise.resolve(Response.json({ success: true, data: [item()] })));
    const { streams } = await (await fetch(`${f.base}/${f.config}/stream/series/tt1234567:1:4.json`)).json();
    expect((await fetch(streams[0].url)).status).toBe(503);
    const latest = (await (await fetch(`${f.base}/${f.config}/health`)).json()).lastPlayback;
    finish(Response.json({ success: true, data: [item({ download_present: true, files: [file] })] }));
    expect((await first).status).toBe(410);
    expect((await (await fetch(`${f.base}/${f.config}/health`)).json()).lastPlayback.requestId).toBe(latest.requestId);
    expect((await fetch(f.statusUrl, { headers: { ...f.headers, 'X-Playback-Request': latest.requestId } })).status).toBe(200);
});
