import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens, loadSecret } from '../src/tokens.js';
import type { Release } from '../src/types.js';
import { FAKE_KEY, HASH, PACK, fakeTorbox, newState } from './fake-torbox.js';

const closers: (() => void)[] = [];
afterEach(() => { closers.splice(0).forEach(c => c()); });

const release: Release = { title: 'Breaking Bad 2ª Temporada Dublado', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 't' };
const query = { type: 'series' as const, id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };

async function boot(opts: { withKey?: boolean; prepare?: boolean } = { withKey: true }) {
  const state = newState();
  const fake = fakeTorbox(state);
  const tokens = createTokens('c'.repeat(64));
  const search = createSearch({ sources: [{ id: 't', search: async () => [release] }] });
  const app = createApp({
    search, resolve: async () => query,
    ...(opts.withKey ? { torbox: { client: new TorBox(FAKE_KEY, fake.api), tokens, ...(opts.prepare ? { prepare: true } : {}) } } : {}),
  });
  await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
  closers.push(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const streams = async () => (await (await fetch(`${base}/stream/series/tt0903747:2:3.json`)).json()).streams as Record<string, any>[];
  return { base, state, fake, tokens, streams };
}

describe('/stream com TORBOX_API_KEY', () => {
  it('cada stream vira uma url do próprio addon (/play/<token>), sem infoHash', async () => {
    const t = await boot();
    const [s] = await t.streams();
    expect(s!.url).toMatch(new RegExp(`^${t.base}/play/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`));
    expect(s!.infoHash).toBeUndefined();
    expect(s!.fileIdx).toBeUndefined();
    expect(JSON.stringify(s)).not.toContain(FAKE_KEY);
    const claim = t.tokens.verify(String(s!.url).split('/play/')[1]!);
    expect(claim).toEqual({ ok: true, claim: { h: HASH, k: 'series', s: 2, e: 3 } }); // pacote: sem a marca "release exato"
  });

  it('a busca só lê: usa checkcached e marca ⚡ quando o episódio está no cache', async () => {
    const t = await boot();
    t.state.cached.set(HASH, PACK);
    const [s] = await t.streams();
    expect(s!.title).toContain('⚡');
    expect(t.fake.calls().map(c => c.path)).toEqual(['/torrents/checkcached']);
  });

  it('em cache mas sem o episódio avisa; fora do cache avisa; nenhum dos dois cria algo', async () => {
    const t = await boot();
    t.state.cached.set(HASH, PACK.filter(f => !f.name.includes('E03')));
    expect((await t.streams())[0]!.title).toContain('sem o episódio');
    const u = await boot();
    expect((await u.streams())[0]!.title).toContain('fora do cache');
    expect(u.fake.calls().every(c => c.path === '/torrents/checkcached')).toBe(true);
  });

  it('falha no TorBox durante a busca não derruba a lista (só some a marca)', async () => {
    const t = await boot();
    t.state.fail = () => new Response('', { status: 500 });
    const out = await t.streams();
    expect(out).toHaveLength(1);
    expect(out[0]!.url).toContain('/play/');
    expect(out[0]!.title).not.toContain('⚡');
  });
});

describe('/stream sem TORBOX_API_KEY', () => {
  it('continua como hoje: infoHash puro, sem url e sem rota /play', async () => {
    const t = await boot({ withKey: false });
    const [s] = await t.streams();
    expect(s).toMatchObject({ infoHash: HASH });
    expect(s!.url).toBeUndefined();
    expect((await fetch(`${t.base}/play/qualquer.coisa`)).status).toBe(404);
  });
});

describe('GET /play/<token>', () => {
  const playUrl = async (t: Awaited<ReturnType<typeof boot>>) => String((await t.streams())[0]!.url);

  it('em cache: responde 302 para o link do TorBox, sem cache de navegador', async () => {
    const t = await boot();
    t.state.cached.set(HASH, PACK);
    const res = await fetch(await playUrl(t), { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toMatch(/^https:\/\/store\.fake\.test\/dl\/\d+\/2$/);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('HEAD não age: nada é consultado, adicionado nem pedido ao TorBox (só o GET age)', async () => {
    const t = await boot();
    t.state.cached.set(HASH, PACK);
    const url = await playUrl(t);
    t.fake.mock.mockClear(); // o /stream acima fez só o checkcached da busca
    const head = await fetch(url, { method: 'HEAD', redirect: 'manual' });
    expect(head.status).toBe(200);
    expect(head.headers.get('location')).toBeNull();
    expect(head.headers.get('cache-control')).toBe('no-store');
    expect(await head.text()).toBe('');
    expect(t.fake.mock).not.toHaveBeenCalled();
    expect(t.state.account).toHaveLength(0);
    // o GET logo depois continua agindo normalmente
    expect((await fetch(url, { redirect: 'manual' })).status).toBe(302);
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
  });

  it('HEAD com token inválido ou expirado também responde sem agir', async () => {
    const t = await boot();
    expect((await fetch(`${t.base}/play/abc.def`, { method: 'HEAD' })).status).toBe(403);
    const vencido = createTokens('c'.repeat(64), { ttlMs: -1 }).sign({ h: HASH, k: 'series', s: 2, e: 3 });
    expect((await fetch(`${t.base}/play/${vencido}`, { method: 'HEAD' })).status).toBe(410);
    expect(t.fake.mock).not.toHaveBeenCalled();
  });

  it('fora do cache: vídeo de aviso (o Nuvio não mostra texto de 503) e nada baixado', async () => {
    const t = await boot();
    const res = await fetch(await playUrl(t), { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('../aviso/fora-do-cache.mp4');
    expect(res.headers.get('x-atlas-status')).toBe('503');
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
  });

  it('429 do TorBox vira 503 com Retry-After', async () => {
    const t = await boot();
    const url = await playUrl(t);
    t.state.fail = () => new Response('', { status: 429, headers: { 'retry-after': '45' } });
    const res = await fetch(url, { redirect: 'manual' });
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('45');
  });

  it('token inválido: 403; só GET e HEAD', async () => {
    const t = await boot();
    expect((await fetch(`${t.base}/play/abc.def`)).status).toBe(403);
    expect((await fetch(`${t.base}/play/abc.def`, { method: 'POST' })).status).toBe(405);
    expect(t.fake.mock).not.toHaveBeenCalled();
  });
});

describe('segredo local do token', () => {
  it('é gerado na primeira execução e reaproveitado depois', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'atlas-')), 'atlas-secret.local.json');
    expect(existsSync(file)).toBe(false);
    const first = loadSecret(file);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(loadSecret(file)).toBe(first);
    expect(first).not.toBe(loadSecret(join(mkdtempSync(join(tmpdir(), 'atlas-')), 'outro.local.json')));
  });

  // O Windows não tem permissões POSIX (0600): lá o teste não se aplica.
  it.skipIf(process.platform === 'win32')('fica legível só para o dono (0600)', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'atlas-')), 'atlas-secret.local.json');
    loadSecret(file);
    expect(statSync(file).mode & 0o077).toBe(0);
  });

  it('arquivo estragado não é sobrescrito: erro claro', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'atlas-')), 'atlas-secret.local.json');
    writeFileSync(file, '{"secret":"curto"}');
    expect(() => loadSecret(file)).toThrow(/segredo/i);
    expect(readFileSync(file, 'utf8')).toContain('curto');
  });

  it('o nome do arquivo padrão é ignorado pelo Git', () => {
    expect(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')).toMatch(/^\*\.local\.json$/m);
  });
});
