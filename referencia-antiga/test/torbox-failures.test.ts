import { afterEach, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp, type PlaybackDiagnostic } from '../src/server.js';
import { TorBox, type TorBoxReason } from '../src/torbox.js';
import { encodeConfig, normalizeConfig } from '../src/config.js';

const hash = 'c'.repeat(40);
const secret = 'synthetic-account-secret';
const privateUrl = 'https://private.test/video?token=' + secret;
const file = { id: 19, name: 'Example.S01E04.mkv', size: 12345 };
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.splice(0).map(close => close())); });

interface FailureCase {
    name: string;
    reason: TorBoxReason;
    reply: () => Response;
}
const failures: FailureCase[] = [
    ...[401, 403].map(status => ({ name: `HTTP ${status}`, reason: 'access-denied' as const, reply: () => new Response(privateUrl, { status }) })),
    { name: 'HTTP 429', reason: 'rate-limited', reply: () => new Response(privateUrl, { status: 429, headers: { 'Retry-After': '60' } }) },
    ...[500, 502, 503].map(status => ({ name: `HTTP ${status}`, reason: 'service-unavailable' as const, reply: () => new Response(privateUrl, { status }) })),
    { name: 'HTTP 400 sem causa confirmada', reason: 'operation-rejected', reply: () => new Response(privateUrl, { status: 400 }) },
    { name: 'recusa JSON sem causa confirmada', reason: 'operation-rejected', reply: () => Response.json({ success: false, error: 'PRIVATE_ACCOUNT_LIMIT', detail: privateUrl }) },
    { name: 'erro JSON não vazio', reason: 'operation-rejected', reply: () => Response.json({ error: privateUrl }) },
    { name: 'corpo não JSON', reason: 'invalid-response', reply: () => new Response(privateUrl) },
    { name: 'JSON em formato inválido', reason: 'invalid-response', reply: () => Response.json([privateUrl]) },
    { name: 'JSON nulo', reason: 'invalid-response', reply: () => Response.json(null) },
    { name: 'conexão interrompida durante o corpo', reason: 'communication-failed', reply: () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError(privateUrl)); } })) },
    { name: 'corpo abortado após os cabeçalhos', reason: 'communication-failed', reply: () => new Response(new ReadableStream({ start(controller) { controller.error(new DOMException(privateUrl, 'AbortError')); } })) },
    { name: 'falha de rede', reason: 'communication-failed', reply: () => { throw new TypeError(privateUrl); } },
    { name: 'tempo de comunicação esgotado', reason: 'communication-failed', reply: () => { throw new DOMException(privateUrl, 'TimeoutError'); } },
];

async function fixture(reply: () => Response, atDownload = false) {
    const events: PlaybackDiagnostic[] = [];
    const api = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/checkcached')) return Response.json({ success: true, data: [{ hash, files: [file] }] });
        if (url.includes('/mylist')) return atDownload ? Response.json({ success: true, data: [{ hash, id: 71, download_present: true, files: [file] }] }) : reply();
        if (atDownload && url.includes('/requestdl')) return reply();
        throw new Error('Operação de conta inesperada no teste');
    });
    const app = createApp({
        providers: [{ id: 'fixture', search: async () => [{ provider: 'Fixture', name: 'Example S01E04', magnet: 'magnet:?xt=urn:btih:' + hash, extra: { infoHash: hash }, display: { release: 'Example S01E04' } }] }],
        resolve: async query => ({ ...query, title: 'Example' }),
    }, { torbox: new TorBox(secret, api as typeof fetch), onPlayback: event => events.push(event) });
    await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>(resolve => { app.closeAllConnections(); app.close(() => resolve()); }));
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const config = encodeConfig(normalizeConfig({ st: 'http' }));
    const { streams } = await (await fetch(`${base}/${config}/stream/series/tt1234567:1:4.json`)).json();
    expect(streams).toHaveLength(1);
    // Busca só consulta disponibilidade. A falha será exercitada na seleção.
    expect(api.mock.calls.every(([url]) => String(url).includes('/checkcached'))).toBe(true);
    return { base, config, url: streams[0].url as string, api, events };
}

it.each(failures)('$name chega ao HTTP e diagnóstico como $reason, sem preparação ou segredo', async ({ reply, reason }) => {
    const f = await fixture(reply);
    const selected = await fetch(f.url, { redirect: 'manual' });
    expect(selected.status).toBe(502);
    expect(selected.headers.get('location')).toBeNull();
    expect(selected.headers.get('retry-after')).toBeNull();
    const body = await selected.text();
    expect(body).not.toContain('preparação');
    expect(f.events.map(event => event.state)).toEqual(['resolving', 'failed']);
    expect(f.events.at(-1)).toMatchObject({ status: 502, reason });
    const health = await (await fetch(`${f.base}/${f.config}/health`)).json();
    expect(health.lastPlayback).toMatchObject({ state: 'failed', reason });
    expect((await (await fetch(f.base + '/health')).json()).lastPlayback).toBeNull();
    expect(f.api).toHaveBeenCalledTimes(2); // Cache da busca + seleção, sem repetição automática.
    expect(f.api.mock.calls.some(([url]) => /createtorrent|requestdl/.test(String(url)))).toBe(false);
    const exposed = body + JSON.stringify(health) + JSON.stringify(f.events);
    for (const value of [secret, 'private.test', 'PRIVATE_ACCOUNT_LIMIT', new URL(f.url).pathname]) expect(exposed).not.toContain(value);
});

it('falha ao obter link mantém motivo seguro mesmo quando a requisição contém a chave', async () => {
    const f = await fixture(() => { throw new TypeError(privateUrl); }, true);
    const response = await fetch(f.url, { redirect: 'manual' });
    expect(response.status).toBe(502);
    expect(response.headers.get('location')).toBeNull();
    expect(f.events.at(-1)).toMatchObject({ state: 'failed', reason: 'communication-failed' });
    const requests = f.api.mock.calls.map(([url]) => String(url));
    expect(requests).toHaveLength(3);
    expect(requests.some(url => url.includes('/createtorrent'))).toBe(false);
    const download = new URL(requests.at(-1)!);
    expect(download.searchParams.get('file_id')).toBe('19');
    expect(download.searchParams.get('torrent_id')).toBe('71');
    const exposed = await response.text() + JSON.stringify(f.events);
    expect(exposed).not.toContain(secret);
    expect(exposed).not.toContain('private.test');
});

it.each(failures)('$name na consulta de cache continua desconhecido e não cria torrents', async ({ reply }) => {
    const api = vi.fn(async () => reply());
    const client = new TorBox(secret, api as typeof fetch);
    expect((await client.inspect([hash])).has(hash)).toBe(false);
    expect(api).toHaveBeenCalledTimes(1);
});
