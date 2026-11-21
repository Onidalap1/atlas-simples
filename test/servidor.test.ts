import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { serverConfig } from '../src/config.js';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import { fakeTorbox, newState } from './fake-torbox.js';

/** Frente AH: rodar num servidor (Oracle) sem quebrar o uso em casa. */
describe('serverConfig (variáveis de ambiente)', () => {
  it('com dados.nosync/ (👤 21/11): segredos lá, só no Mac', () => {
    const c = serverConfig({}, () => true);
    expect(c.secretFile).toBe('dados.nosync/atlas-secret.local.json');
    expect(c.accessFile).toBe('dados.nosync/atlas-acesso.local.json');
    expect(serverConfig({ ATLAS_DATA_DIR: '/x' }, () => true).accessFile).toBe('/x/atlas-acesso.local.json');
  });

  it('sem nada: igual a casa (7100, todas as interfaces, arquivos na pasta atual)', () => {
    const c = serverConfig({}, () => false);
    expect(c).toMatchObject({ port: 7100, publicUrl: undefined });
    expect(c.host).toBeUndefined(); // listen sem interface = IPv4 e IPv6 (::1), como sempre foi
    expect(c.secretFile).toBe('atlas-secret.local.json');
    expect(c.accessFile).toBe('atlas-acesso.local.json');
    expect(c.preparedFile).toBe('atlas-preparados.local.json');
  });
  it('ATLAS_PORT vence PORT; HOST e ATLAS_PUBLIC_URL sem barra no fim', () => {
    expect(serverConfig({ PORT: '8080' }).port).toBe(8080);
    expect(serverConfig({ PORT: '8080', ATLAS_PORT: '7200' }).port).toBe(7200);
    expect(serverConfig({ ATLAS_HOST: '127.0.0.1' }).host).toBe('127.0.0.1');
    expect(serverConfig({ ATLAS_PUBLIC_URL: 'https://x.duckdns.org//' }).publicUrl).toBe('https://x.duckdns.org');
  });
  it('porta inválida e URL pública sem http(s) são recusadas com mensagem clara', () => {
    expect(() => serverConfig({ PORT: 'abc' })).toThrow(/porta/i);
    expect(() => serverConfig({ ATLAS_PUBLIC_URL: 'x.duckdns.org' })).toThrow(/ATLAS_PUBLIC_URL/);
  });
  it('ATLAS_DATA_DIR põe os três arquivos na pasta; o caminho explícito de cada um vence', () => {
    const c = serverConfig({ ATLAS_DATA_DIR: '/var/lib/atlas', ATLAS_SECRET_FILE: '/outro/s.json' });
    expect(c.accessFile).toBe('/var/lib/atlas/atlas-acesso.local.json');
    expect(c.preparedFile).toBe('/var/lib/atlas/atlas-preparados.local.json');
    expect(c.secretFile).toBe('/outro/s.json');
  });
  it('segredos por variável (ATLAS_ACCESS_KEY, ATLAS_TOKEN_SECRET) com formato conferido', () => {
    const c = serverConfig({ ATLAS_ACCESS_KEY: 'A'.repeat(43), ATLAS_TOKEN_SECRET: 'b'.repeat(64) });
    expect(c.accessKey).toBe('A'.repeat(43));
    expect(c.tokenSecret).toBe('b'.repeat(64));
    expect(() => serverConfig({ ATLAS_ACCESS_KEY: 'curta' })).toThrow(/ATLAS_ACCESS_KEY/);
    expect(() => serverConfig({ ATLAS_TOKEN_SECRET: 'xyz' })).toThrow(/ATLAS_TOKEN_SECRET/);
  });
  it('mensagem de erro nunca repete o valor do segredo', () => {
    try { serverConfig({ ATLAS_ACCESS_KEY: 'segredo-errado' }); } catch (e) { expect(String(e)).not.toContain('segredo-errado'); }
  });
});

const HASH = 'a'.repeat(40);
const release = { title: 'Breaking Bad S02E03 Dublado 1080p', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 'm' };
let app: Server | undefined;
afterEach(() => { app?.closeAllConnections(); app?.close(); app = undefined; });

async function urlOf(opts: { publicUrl?: string; headers?: Record<string, string> }) {
  const state = newState();
  state.cached.set(HASH, [{ name: 'Breaking.Bad.S02E03.1080p.mkv', size: 1e9 }]);
  app = createApp({
    search: createSearch({ sources: [{ id: 'm', search: async () => [release] }] }),
    resolve: async () => ({ type: 'series', id: 'tt0903747', title: 'Breaking Bad', year: 2008, season: 2, episode: 3 }),
    torbox: { client: new TorBox('k', fakeTorbox(state).api), tokens: createTokens('c'.repeat(64)) },
    ...(opts.publicUrl ? { publicUrl: opts.publicUrl } : {}),
  });
  await new Promise<void>(r => app!.listen(0, '127.0.0.1', r));
  const port = (app.address() as AddressInfo).port;
  const res = await fetch(`http://127.0.0.1:${port}/stream/series/tt0903747:2:3.json`, { headers: opts.headers ?? {} });
  const body = await res.json() as { streams: { url?: string }[] };
  return body.streams[0]?.url ?? '';
}

describe('links do /play atrás de proxy', () => {
  it('ATLAS_PUBLIC_URL https dá url https do próprio addon (contrato)', async () => {
    expect(await urlOf({ publicUrl: 'https://atlas.duckdns.org' })).toMatch(/^https:\/\/atlas\.duckdns\.org\/play\//);
  });
  it('X-Forwarded-Proto: https vindo do proxy local (127.0.0.1) vira https', async () => {
    expect(await urlOf({ headers: { 'x-forwarded-proto': 'https' } })).toMatch(/^https:\/\/127\.0\.0\.1:\d+\/play\//);
  });
  it('sem o cabeçalho, segue http (uso em casa)', async () => {
    expect(await urlOf({})).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/play\//);
  });
  it('valor estranho no cabeçalho é ignorado', async () => {
    expect(await urlOf({ headers: { 'x-forwarded-proto': 'javascript' } })).toMatch(/^http:\/\//);
  });
});
