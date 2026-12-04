import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import type { Query, Release, Source } from '../src/types.js';
import { FAKE_KEY, HASH, PACK, fakeTorbox, newState } from './fake-torbox.js';

/** Painel de teste (/painel): só leitura. Nada de chave, segredo nem link do TorBox nas respostas. */
const closers: (() => void)[] = [];
afterEach(() => { closers.splice(0).forEach(c => c()); });

const SECRET = 'c'.repeat(64);
const release: Release = { title: 'Breaking Bad 2ª Temporada Dublado 720p', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 't', seeders: 7, sizeBytes: 4 * 1024 ** 3 };
const query: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', year: 2008, season: 2, episode: 3 };

async function boot(opts: { withKey?: boolean; sources?: Source[]; resolve?: () => Promise<Query | undefined>; deadlineMs?: number } = {}) {
  const state = newState();
  const fake = fakeTorbox(state);
  const tokens = createTokens(SECRET);
  const lines: string[] = [];
  const search = createSearch({ sources: opts.sources ?? [{ id: 't', search: async () => [release] }], ...(opts.deadlineMs ? { deadlineMs: opts.deadlineMs } : {}) });
  const app = createApp({
    search, resolve: opts.resolve ?? (async () => query), onLog: l => lines.push(l),
    ...(opts.withKey ? { torbox: { client: new TorBox(FAKE_KEY, fake.api), tokens } } : {}),
  });
  await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
  closers.push(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  const json = async (path: string) => { const res = await fetch(base + path); return { status: res.status, body: await res.json() as any, text: '' }; };
  return { base, state, fake, tokens, lines, json };
}

const noSecrets = (text: string) => {
  expect(text).not.toContain(FAKE_KEY);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain('store.fake.test');
  expect(text).not.toMatch(/Bearer|token=/);
};

describe('GET /painel', () => {
  it('responde uma página HTML só, sem CDN e com URLs relativas', async () => {
    const t = await boot();
    const res = await fetch(`${t.base}/painel`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self'");
    const html = await res.text();
    expect(html).toMatch(/<form/);
    expect(html).toContain('painel/api/stream/'); // relativo: vale debaixo de /<chave>/
    expect(html).not.toMatch(/(?:src|href)=["']https?:/i); // nada de fora
    expect(html).not.toMatch(/127\.0\.0\.1|192\.168\./); // funciona por qualquer endereço
    for (const id of ['tt0903747:2:3', 'tt0944947:1:2', 'tt9243946', 'kitsu:50021:1', 'tt26743760:3:1']) expect(html).toContain(id);
    noSecrets(html);
  });

  it('só GET', async () => {
    const t = await boot();
    expect((await fetch(`${t.base}/painel`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${t.base}/painel/api/stream/series/tt0903747:2:3`, { method: 'POST' })).status).toBe(405);
  });

  it('diz o modo: torrent sem chave, TorBox com chave (sem nada da chave)', async () => {
    expect((await (await boot()).json('/painel/api/info')).body).toMatchObject({ torbox: false });
    const t = await boot({ withKey: true });
    const info = await fetch(`${t.base}/painel/api/info`);
    const text = await info.text();
    expect(JSON.parse(text)).toMatchObject({ torbox: true });
    noSecrets(text);
  });
});

describe('GET /painel/api/stream/<tipo>/<id>', () => {
  it('devolve os mesmos streams do /stream e o relatório da busca', async () => {
    const t = await boot();
    const nuvio = await (await fetch(`${t.base}/stream/series/tt0903747:2:3.json`)).json() as any;
    const { status, body } = await t.json('/painel/api/stream/series/tt0903747:2:3');
    expect(status).toBe(200);
    expect(body.streams).toEqual(nuvio.streams);
    expect(body.streams).toHaveLength(1);
    const r = body.report;
    expect(r.query).toMatchObject({ title: 'Breaking Bad', year: 2008, season: 2, episode: 3 });
    expect(r.sources).toEqual([expect.objectContaining({ id: 't', ok: true, count: 1 })]);
    expect(r).toMatchObject({ releases: 1, candidates: 1, complete: true, fromCache: true });
    expect(r.torbox).toBeUndefined();
    expect(typeof r.totalMs).toBe('number');
    expect(r.items[0]).toMatchObject({ source: 't', audioPt: true, pack: true, resolution: '720p', seeders: 7, hash: HASH });
    expect(r.log).toBe(t.lines.at(-1)); // a mesma linha do log do servidor
  });

  it('o primeiro pedido (sem cache) traz o tempo de cada fonte e o motivo da falha', async () => {
    const boom: Source = { id: 'quebrada', search: async () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); } };
    const t = await boot({ sources: [boom] });
    const r = (await t.json('/painel/api/stream/series/tt0903747:2:3')).body.report;
    expect(r.fromCache).toBe(false);
    expect(r.sources).toEqual([expect.objectContaining({ id: 'quebrada', ok: false, error: 'ECONNREFUSED' })]);
    expect(r.empty).toMatch(/todas as fontes falharam/);
  });

  it('parcial: diz qual fonte ainda não respondeu no prazo', async () => {
    const lenta: Source = { id: 'lenta', search: () => new Promise(r => setTimeout(() => r([]), 300)) };
    const rapida: Source = { id: 'rapida', search: async () => [release] };
    const t = await boot({ sources: [rapida, lenta], deadlineMs: 60 });
    const r = (await t.json('/painel/api/stream/series/tt0903747:2:3')).body.report;
    expect(r.complete).toBe(false);
    expect(r.pending).toEqual(['lenta']);
    expect(r.sources.map((s: { id: string }) => s.id)).toEqual(['rapida']);
  });

  it('vazio sempre diz por quê: metadados, sem título, id inválido, nada em português', async () => {
    const meta = await boot({ resolve: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); } });
    const m = (await meta.json('/painel/api/stream/series/tt0903747:2:3')).body.report;
    expect(m.meta.error).toBe('TIMEOUT');
    expect(m.empty).toMatch(/metadados/);
    expect((await (await boot({ resolve: async () => undefined })).json('/painel/api/stream/series/tt1234567:1:1')).body.report.empty).toMatch(/título/);
    expect((await (await boot()).json('/painel/api/stream/series/lixo')).body.report.empty).toMatch(/id/);
    // 480p: abaixo do recuo "sem PT" (frente AV, só 720p+), então a lista fica vazia.
    const eng: Source = { id: 'eng', search: async () => [{ ...release, title: 'Breaking Bad S02E03 480p' }] };
    const e = (await (await boot({ sources: [eng] })).json('/painel/api/stream/series/tt0903747:2:3')).body.report;
    expect(e).toMatchObject({ releases: 1, candidates: 0 });
    expect(e.empty).toMatch(/português/);
  });

  it('com TorBox: marca ⚡ no relatório e não escreve nada na conta', async () => {
    const t = await boot({ withKey: true });
    t.state.cached.set(HASH, PACK);
    const res = await fetch(`${t.base}/painel/api/stream/series/tt0903747:2:3`);
    const text = await res.text();
    const body = JSON.parse(text);
    expect(body.streams[0].url).toMatch(new RegExp(`^${t.base}/play/`));
    expect(body.report.torbox).toMatchObject({ cached: 1 });
    expect(body.report.items[0].cache).toBe('cached');
    expect(t.fake.calls().map(c => c.path)).toEqual(['/torrents/checkcached']);
    noSecrets(text);
  });
});

describe('GET /painel/api/play/<token> — checagem só leitura', () => {
  const tokenOf = async (t: Awaited<ReturnType<typeof boot>>) =>
    String((await t.json('/painel/api/stream/series/tt0903747:2:3')).body.streams[0].url).split('/play/')[1]!;
  const check = async (t: Awaited<ReturnType<typeof boot>>, token: string) => {
    t.fake.mock.mockClear();
    const res = await fetch(`${t.base}/painel/api/play/${token}`);
    const text = await res.text();
    noSecrets(text);
    return { status: res.status, body: JSON.parse(text) };
  };
  const writes = (t: Awaited<ReturnType<typeof boot>>) =>
    [...t.fake.callsTo('/torrents/createtorrent'), ...t.fake.callsTo('/torrents/requestdl')];

  it('em cache e fora da conta: diz o arquivo que seria escolhido, sem adicionar', async () => {
    const t = await boot({ withKey: true });
    t.state.cached.set(HASH, PACK);
    const { status, body } = await check(t, await tokenOf(t));
    expect(status).toBe(200);
    expect(body).toMatchObject({ token: 'ok', account: 'absent', cached: true, file: { name: 'Breaking.Bad.S02E03.Dublado.mkv' }, wouldStatus: 302 });
    expect(body.file.size).toBe(PACK[2]!.size);
    expect(writes(t)).toHaveLength(0);
    expect(t.state.account).toHaveLength(0);
  });

  it('já na conta e pronto: arquivo da conta, sem pedir link', async () => {
    const t = await boot({ withKey: true });
    t.state.account.push({ id: 7, hash: HASH, download_present: true, download_finished: true, download_state: 'cached',
      files: PACK.map((f, i) => ({ id: i, name: `Pack/${f.name}`, size: f.size })) });
    const { body } = await check(t, await tokenOf(t));
    expect(body).toMatchObject({ token: 'ok', account: 'ready', file: { name: 'Pack/Breaking.Bad.S02E03.Dublado.mkv' }, wouldStatus: 302 });
    expect(writes(t)).toHaveLength(0);
  });

  it('fora do cache, sem o episódio, preparando: o que o GET responderia, sem agir', async () => {
    const t = await boot({ withKey: true });
    const token = await tokenOf(t);
    expect((await check(t, token)).body).toMatchObject({ account: 'absent', cached: false, wouldStatus: 503 });
    t.state.cached.set(HASH, PACK.filter(f => !f.name.includes('E03')));
    const missing = (await check(t, token)).body;
    expect(missing).toMatchObject({ cached: true, wouldStatus: 404 });
    expect(missing.file).toBeUndefined();
    // Diagnóstico (frente P): o 404 mostra os arquivos do torrent, só nome e tamanho.
    expect(missing.files.map((f: { name: string }) => f.name)).toEqual(PACK.filter(f => !f.name.includes('E03')).map(f => f.name));
    t.state.account.push({ id: 8, hash: HASH, download_present: false, download_finished: false, download_state: 'downloading', files: [] });
    expect((await check(t, token)).body).toMatchObject({ account: 'preparing', wouldStatus: 503 });
    expect(writes(t)).toHaveLength(0);
  });

  it('token inválido ou expirado: responde sem falar com o TorBox', async () => {
    const t = await boot({ withKey: true });
    expect((await check(t, 'abc.def')).body).toMatchObject({ token: 'invalid', wouldStatus: 403 });
    const vencido = createTokens(SECRET, { ttlMs: -1 }).sign({ h: HASH, k: 'series', s: 2, e: 3 });
    expect((await check(t, vencido)).body).toMatchObject({ token: 'expired', wouldStatus: 410 });
    expect(t.fake.mock).not.toHaveBeenCalled();
  });

  it('erro do TorBox vira rótulo, nunca mensagem', async () => {
    const t = await boot({ withKey: true });
    const token = await tokenOf(t);
    t.state.fail = () => new Response('', { status: 429, headers: { 'retry-after': '45' } });
    expect((await check(t, token)).body).toMatchObject({ token: 'ok', error: 'rate-limited' });
  });

  it('a checagem nunca chama createtorrent nem requestdl, em nenhum caso', async () => {
    const t = await boot({ withKey: true });
    const token = await tokenOf(t);
    t.state.cached.set(HASH, PACK);
    for (let i = 0; i < 3; i++) await check(t, token);
    t.state.account.push({ id: 9, hash: HASH, download_present: true, download_finished: true, files: PACK.map((f, i) => ({ id: i, name: f.name, size: f.size })) });
    await check(t, token);
    const paths = t.fake.calls().map(c => c.path);
    expect(paths.every(p => p === '/torrents/mylist' || p === '/torrents/checkcached')).toBe(true);
  });

  it('sem chave do TorBox a rota não existe', async () => {
    const t = await boot();
    expect((await fetch(`${t.base}/painel/api/play/abc.def`)).status).toBe(404);
  });
});
