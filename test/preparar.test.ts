import { describe, expect, it } from 'vitest';
import { TorBox } from '../src/torbox.js';
import { createPlay, preparingMessage } from '../src/play.js';
import { createTokens } from '../src/tokens.js';
import { FAKE_KEY, HASH, fakeTorbox, newState } from './fake-torbox.js';

/** Frente Y: ATLAS_PREPARE eficiente — um add por hash, limite de ativos, aviso com progresso, registro do que foi pedido. */
const claim = { h: HASH, k: 'series' as const, s: 2, e: 3, x: false };
function setup(o: { limit?: number; now?: () => number } = {}) {
  const state = newState();
  const fake = fakeTorbox(state);
  const torbox = new TorBox(FAKE_KEY, fake.api, o.now);
  const tokens = createTokens('b'.repeat(64));
  const prepared: { hash: string; torrentId?: number }[] = [];
  const play = createPlay({ torbox, tokens, prepare: true, ...(o.limit ? { prepareLimit: o.limit } : {}), ...(o.now ? { now: o.now } : {}), onPrepared: e => prepared.push(e) });
  return { state, fake, play, prepared, token: (h = HASH) => tokens.sign({ ...claim, h }) };
}
const busy = (id: number) => ({ id, hash: String(id).padStart(40, 'c'), download_present: false, download_finished: false, download_state: 'downloading', files: [] });

describe('ATLAS_PREPARE (frente Y)', () => {
  it('fora do cache: adiciona uma vez, anota hash e id, e não repete o add em cliques seguidos', async () => {
    let now = 1_000_000;
    const t = setup({ now: () => now });
    expect(await t.play(t.token())).toMatchObject({ status: 503, message: expect.stringMatching(/Baixando/) });
    expect(t.prepared).toEqual([expect.objectContaining({ hash: HASH, torrentId: expect.any(Number) })]);
    // o item já está na conta (baixando): o segundo clique só lê
    now += 60_000;
    await t.play(t.token());
    t.state.account.length = 0; // mesmo com a lista vindo sem o item, não adiciona de novo
    now += 60_000;
    await t.play(t.token());
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
  });

  it('com a conta no limite de ativos não adiciona nada e diz por quê', async () => {
    const t = setup({ limit: 2 });
    t.state.account.push(busy(1), busy(2));
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 503, message: expect.stringMatching(/Já há 2 downloads/), retryAfterS: 300 });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
    expect(t.prepared).toHaveLength(0);
  });

  it('item pronto ou expirado não conta como ativo', async () => {
    const t = setup({ limit: 1 });
    t.state.account.push({ ...busy(1), download_present: false, download_finished: true, download_state: 'expired' });
    await t.play(t.token());
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
  });

  it('itens incomplete (parados, invisíveis no site) não contam como ativos (👤 14/11)', async () => {
    const t = setup({ limit: 2 });
    t.state.account.push(...[1, 2, 3].map(i => ({ ...busy(i), download_state: 'incomplete' })));
    await t.play(t.token());
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
  });

  it('TorBox pôs na fila (queued_id): avisa "na fila" e anota sem id', async () => {
    const t = setup();
    t.state.queueUncached = true;
    expect(await t.play(t.token())).toMatchObject({ status: 503, message: expect.stringMatching(/fila/), retryAfterS: 300 });
    expect(t.prepared).toEqual([expect.objectContaining({ hash: HASH })]);
    expect(t.prepared[0]!.torrentId).toBeUndefined();
  });

  it('enquanto baixa, o aviso mostra progresso e tempo; Retry-After acompanha o eta', async () => {
    const t = setup();
    t.state.account.push({ id: 7, hash: HASH, download_present: false, download_finished: false, download_state: 'downloading', progress: 0.35, eta: 720, files: [] });
    expect(await t.play(t.token())).toEqual({ status: 503, message: '⏳ Baixando no TorBox 35% (preparando): volte em ~12 min e abra de novo.', retryAfterS: 600, notice: 'baixando' });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
  });

  it('sem seeders: diz para escolher outra fonte', () => {
    expect(preparingMessage({ id: 1, hash: HASH, alternatives: [], ready: false, files: [], state: 'stalled (no seeds)' }).message).toMatch(/sem seeders/);
    expect(preparingMessage().retryAfterS).toBe(60);
    // logo depois do pedido, "stalled" é passageiro (medido 14/11): não manda trocar de fonte
    expect(preparingMessage({ id: 1, hash: HASH, alternatives: [], ready: false, files: [], state: 'stalled (no seeds)' }, false, 3 * 60_000).message).toMatch(/ainda procura/);
  });
});

describe('aviso na lista (👤 14/11): o ⏳ diz em que pé está o download', () => {
  const base = { id: 1, hash: HASH, alternatives: [], files: [] };
  it('baixando com progresso e tempo; preparando; sem seeders; fora da conta', async () => {
    const { accountNote } = await import('../src/format.js');
    expect(accountNote({ ...base, ready: false, state: 'downloading', progress: 0.354, etaS: 700 }, false)).toBe('⏳ Baixando no TorBox 35% · volte em ~12 min');
    expect(accountNote({ ...base, ready: false, state: 'metaDL' }, false)).toBe('⏳ TorBox preparando · volte em alguns minutos');
    expect(accountNote({ ...base, ready: false, state: 'stalled (no seeds)' }, false)).toMatch(/sem seeders/);
    expect(accountNote(undefined, false)).toBeUndefined();
    expect(accountNote(undefined, true)).toMatch(/abrir manda o TorBox baixar/);
    expect(accountNote({ ...base, ready: false, state: 'incomplete' }, false)).toBeUndefined();
  });

  it('na lista: o ⏳ de um torrent baixando na conta mostra o progresso (busca só lê)', async () => {
    const { createApp } = await import('../src/server.js');
    const { createSearch } = await import('../src/search.js');
    const state = newState();
    state.account.push({ id: 9, hash: HASH, download_present: false, download_finished: false, download_state: 'downloading', progress: 0.4, eta: 300, files: [] });
    const fake = fakeTorbox(state);
    const release = { title: 'Breaking Bad 2ª Temporada Dublado', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 't' };
    const app = createApp({ search: createSearch({ sources: [{ id: 't', search: async () => [release] }] }),
      resolve: async () => ({ type: 'series' as const, id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 }),
      torbox: { client: new TorBox(FAKE_KEY, fake.api), tokens: createTokens('d'.repeat(64)) } });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    try {
      const port = (app.address() as { port: number }).port;
      const { streams } = await (await fetch(`http://127.0.0.1:${port}/stream/series/tt0903747:2:3.json`)).json() as { streams: { title: string }[] };
      expect(streams[0]!.title).toContain('⏳ Baixando no TorBox 40% · volte em ~5 min');
      expect(fake.calls().map(c => c.path).sort()).toEqual(['/torrents/checkcached', '/torrents/mylist']);
    } finally { app.closeAllConnections(); app.close(); }
  });
});
