import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import { lanAddresses, loadAccessKey, manifestLinks, stripAccessKey } from '../src/access.js';
import type { Release } from '../src/types.js';
import { FAKE_KEY, HASH, PACK, fakeTorbox, newState } from './fake-torbox.js';

const closers: (() => void)[] = [];
afterEach(() => { closers.splice(0).forEach(c => c()); });

const KEY = 'K'.repeat(20) + '_-' + 'a'.repeat(21); // 43 caracteres, formato de verdade
const release: Release = { title: 'Breaking Bad 2ª Temporada Dublado', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 't' };
const query = { type: 'series' as const, id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };

async function boot(opts: { torbox?: boolean } = {}) {
  const state = newState();
  state.cached.set(HASH, PACK);
  const fake = fakeTorbox(state);
  const lines: string[] = [];
  const app = createApp({
    search: createSearch({ sources: [{ id: 't', search: async () => [release] }] }), resolve: async () => query,
    accessKey: KEY, onLog: l => lines.push(l), noticeVideo: true,
    ...(opts.torbox ? { torbox: { client: new TorBox(FAKE_KEY, fake.api), tokens: createTokens('c'.repeat(64)) } } : {}),
  });
  await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
  closers.push(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  return { base, state, fake, lines };
}

const ROTAS = ['/manifest.json', '/stream/series/tt0903747:2:3.json', '/painel', '/painel/api/info', '/painel/api/stream/series/tt0903747:2:3', `/play/abc.def`];
const ERRADAS = ['', '/' + 'K'.repeat(43), '/' + KEY.slice(0, 42), '/' + KEY + 'x', '/' + KEY.toLowerCase(), '/x'];

describe('chave de acesso no caminho', () => {
  it('sem chave ou com chave errada: 404 genérico em tudo (sem dizer o motivo) e nada chega ao TorBox', async () => {
    const t = await boot({ torbox: true });
    const bodies = new Set<string>();
    for (const prefixo of ERRADAS) for (const rota of ROTAS) for (const method of ['GET', 'HEAD']) {
      const res = await fetch(t.base + prefixo + rota, { method, redirect: 'manual' });
      expect(res.status, `${method} ${prefixo ? 'errada' : 'sem'} ${rota}`).toBe(404);
      if (method === 'GET') bodies.add(await res.text());
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: 'não encontrado' })]);
    expect(t.fake.mock).not.toHaveBeenCalled();
    expect(t.state.account).toHaveLength(0);
  });

  it('a chave sozinha (sem rota) ou com rota desconhecida também dá 404', async () => {
    const t = await boot();
    expect((await fetch(`${t.base}/${KEY}`)).status).toBe(404);
    expect((await fetch(`${t.base}/${KEY}/`)).status).toBe(404);
    expect((await fetch(`${t.base}/${KEY}/nada`)).status).toBe(404);
  });

  it('👤 /health fica aberto (e também responde debaixo da chave)', async () => {
    const t = await boot();
    expect(await (await fetch(`${t.base}/health`)).json()).toMatchObject({ ok: true });
    expect((await fetch(`${t.base}/${KEY}/health`)).status).toBe(200);
  });

  it('com a chave certa, modo torrent: manifest e streams iguais a antes (infoHash puro)', async () => {
    const t = await boot();
    const manifest = await (await fetch(`${t.base}/${KEY}/manifest.json`)).json() as any;
    expect(manifest.id).toBe('org.atlas.simples');
    const { streams } = await (await fetch(`${t.base}/${KEY}/stream/series/tt0903747:2:3.json`)).json() as any;
    expect(streams).toHaveLength(1);
    expect(streams[0].infoHash).toBe(HASH);
    expect(streams[0].url).toBeUndefined();
  });

  it('com a chave certa, modo TorBox: o /play sai com o prefixo e o GET age; sem o prefixo o mesmo token não vale', async () => {
    const t = await boot({ torbox: true });
    const { streams } = await (await fetch(`${t.base}/${KEY}/stream/series/tt0903747:2:3.json`)).json() as any;
    const url: string = streams[0].url;
    expect(url).toMatch(new RegExp(`^${t.base}/${KEY}/play/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`));
    const semPrefixo = url.replace(`/${KEY}`, '');
    expect((await fetch(semPrefixo, { redirect: 'manual' })).status).toBe(404);
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
    const res = await fetch(url, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
  });

  it('HEAD do /play com a chave continua sem agir', async () => {
    const t = await boot({ torbox: true });
    const { streams } = await (await fetch(`${t.base}/${KEY}/stream/series/tt0903747:2:3.json`)).json() as any;
    t.fake.mock.mockClear();
    const head = await fetch(streams[0].url, { method: 'HEAD', redirect: 'manual' });
    expect(head.status).toBe(200);
    expect(head.headers.get('location')).toBeNull();
    expect(t.fake.mock).not.toHaveBeenCalled();
    expect(t.state.account).toHaveLength(0);
  });

  it('painel debaixo da chave: página e API funcionam; as chamadas da página são relativas', async () => {
    const t = await boot({ torbox: true });
    const page = await fetch(`${t.base}/${KEY}/painel`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).not.toContain(KEY);
    expect(html).not.toMatch(/fetch\(\s*[`'"]\//); // nenhum fetch absoluto: escaparia da chave
    expect(await (await fetch(`${t.base}/${KEY}/painel/api/info`)).json()).toMatchObject({ torbox: true });
    const r = await (await fetch(`${t.base}/${KEY}/painel/api/stream/series/tt0903747:2:3`)).json() as any;
    expect(r.streams[0].url).toContain(`/${KEY}/play/`);
  });

  it('o log nunca mostra a chave nem caminho com ela', async () => {
    const t = await boot({ torbox: true });
    const { streams } = await (await fetch(`${t.base}/${KEY}/stream/series/tt0903747:2:3.json`)).json() as any;
    await fetch(streams[0].url, { redirect: 'manual' });
    await fetch(`${t.base}/${KEY.slice(0, 40)}/manifest.json`);
    expect(t.lines.length).toBeGreaterThan(0);
    for (const l of t.lines) { expect(l).not.toContain(KEY); expect(l).not.toContain(KEY.slice(0, 40)); }
  });
});

describe('stripAccessKey', () => {
  it('só aceita o primeiro segmento exato', () => {
    expect(stripAccessKey(`/${KEY}/manifest.json`, KEY)).toBe('/manifest.json');
    expect(stripAccessKey(`/${KEY}`, KEY)).toBe('');
    expect(stripAccessKey('/manifest.json', KEY)).toBeUndefined();
    expect(stripAccessKey(`/x/${KEY}/manifest.json`, KEY)).toBeUndefined();
    expect(stripAccessKey(`//${KEY}/manifest.json`, KEY)).toBeUndefined();
    expect(stripAccessKey(`${KEY}/manifest.json`, KEY)).toBeUndefined();
  });
});

describe('loadAccessKey', () => {
  it('gera na 1ª vez (43 caracteres base64url, só o dono lê) e repete depois', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acesso-')), 'sub', 'atlas-acesso.local.json');
    const k = loadAccessKey(file);
    expect(k).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(loadAccessKey(file)).toBe(k);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ key: k });
  });

  it('arquivo estragado: erro claro sem mostrar o conteúdo', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acesso-')), 'a.json');
    writeFileSync(file, JSON.stringify({ key: 'curta-demais' }));
    expect(() => loadAccessKey(file)).toThrow(/estragado/);
    try { loadAccessKey(file); } catch (e) { expect(String(e)).not.toContain('curta-demais'); }
  });
});

describe('links para o Nuvio', () => {
  it('127.0.0.1 primeiro e depois cada IPv4 da rede', () => {
    const lan = lanAddresses({
      lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true } as any],
      en0: [{ address: 'fe80::1', family: 'IPv6', internal: false } as any, { address: '192.168.0.10', family: 'IPv4', internal: false } as any],
    });
    expect(manifestLinks(KEY, 7100, lan)).toEqual([
      `http://127.0.0.1:7100/${KEY}/manifest.json`, `http://192.168.0.10:7100/${KEY}/manifest.json`,
    ]);
  });
});

describe('aviso em vídeo no lugar do 503 (frente Y; opcional, desligado por padrão)', () => {
  it('fora do cache: /play manda 302 relativo para o vídeo, que fica debaixo da chave e aceita Range', async () => {
    const t = await boot({ torbox: true });
    t.state.cached.clear();
    const { streams } = await (await fetch(`${t.base}/${KEY}/stream/series/tt0903747:2:3.json`)).json() as any;
    const res = await fetch(streams[0].url, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('../aviso/fora-do-cache.mp4');
    expect(res.headers.get('x-atlas-status')).toBe('503');
    const video = new URL(res.headers.get('location')!, streams[0].url).toString();
    expect(video).toBe(`${t.base}/${KEY}/aviso/fora-do-cache.mp4`);
    const full = await fetch(video);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    const size = Number(full.headers.get('content-length'));
    expect(size).toBeGreaterThan(10_000);
    const part = await fetch(video, { headers: { Range: 'bytes=0-99' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-99/${size}`);
    expect((await part.arrayBuffer()).byteLength).toBe(100);
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
  });

  it('sem a chave, ou com nome fora da lista, o vídeo não existe', async () => {
    const t = await boot({ torbox: true });
    expect((await fetch(`${t.base}/aviso/baixando.mp4`)).status).toBe(404);
    expect((await fetch(`${t.base}/${KEY}/aviso/qualquer.mp4`)).status).toBe(404);
    expect((await fetch(`${t.base}/${KEY}/aviso/baixando.mp4`)).status).toBe(200);
  });
});

describe('instância de teste com nome próprio (ATLAS_LABEL)', () => {
  it('sem label: manifest igual; com label: id e nome próprios', async () => {
    const t = await boot();
    expect((await (await fetch(`${t.base}/${KEY}/manifest.json`)).json() as any).id).toBe('org.atlas.simples');
    const app = createApp({ search: createSearch({ sources: [] }), resolve: async () => query, accessKey: KEY, label: 'Teste 7122' });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const m = await (await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/${KEY}/manifest.json`)).json() as any;
    expect([m.id, m.name]).toEqual(['org.atlas.simples.teste7122', 'Atlas Simples (Teste 7122)']);
  });
});

describe('aviso em vídeo desligado por padrão (marcou episódio como assistido no Nuvio, 14/11)', () => {
  it('sem noticeVideo, fora do cache continua 503 com texto', async () => {
    const state = newState();
    const fake = fakeTorbox(state);
    const app = createApp({ search: createSearch({ sources: [{ id: 't', search: async () => [release] }] }), resolve: async () => query, accessKey: KEY,
      torbox: { client: new TorBox(FAKE_KEY, fake.api), tokens: createTokens('c'.repeat(64)) } });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const { streams } = await (await fetch(`${base}/${KEY}/stream/series/tt0903747:2:3.json`)).json() as any;
    const res = await fetch(streams[0].url, { redirect: 'manual' });
    expect(res.status).toBe(503);
    expect(await res.text()).toMatch(/cache/i);
  });
});
