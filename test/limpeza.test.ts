import { describe, expect, it } from 'vitest';
import { TorBox } from '../src/torbox.js';
import { createPlay } from '../src/play.js';
import { createTokens } from '../src/tokens.js';
import { HASH } from './fake-torbox.js';
import { createCleanup, type PreparedEntry } from '../src/cleanup.js';
import { FAKE_KEY, fakeTorbox, newState } from './fake-torbox.js';

const H1 = '11'.repeat(20), H2 = '22'.repeat(20), H3 = '33'.repeat(20), H4 = '44'.repeat(20);
const NOW = Date.parse('2026-11-14T12:00:00Z');
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();

function setup(registry: PreparedEntry[]) {
  const state = newState();
  state.account.push(
    // do addon, parado há 30 h: sai
    { id: 1, hash: H1, download_present: false, download_finished: false, download_state: 'stalled (no seeds)', created_at: ago(30), files: [] },
    // do addon, parado há só 3 h: fica
    { id: 2, hash: H2, download_present: false, download_finished: false, download_state: 'stalled (no seeds)', created_at: ago(3), files: [] },
    // do USUÁRIO (fora do registro), parado há 50 h: nunca é tocado
    { id: 3, hash: H3, download_present: false, download_finished: false, download_state: 'stalled (no seeds)', created_at: ago(50), files: [] },
    // do addon, pronto há 10 dias: fica (👤 só os parados)
    { id: 4, hash: H4, download_present: true, download_finished: true, download_state: 'cached', created_at: ago(240), files: [] },
  );
  const fake = fakeTorbox(state);
  const torbox = new TorBox(FAKE_KEY, fake.api, () => NOW);
  let saved = registry;
  const logs: string[] = [];
  const cleanup = createCleanup({ torbox, read: () => saved, write: e => { saved = e; }, onLog: l => logs.push(l), now: () => NOW });
  return { state, fake, torbox, cleanup, logs, saved: () => saved };
}

// Por padrão o addon já viu o item parado há 30 h, olhando a cada 10 min (frente AB: conta desde o visto parado).
const reg = (hash: string, torrentId?: number, stalledH = 30): PreparedEntry => ({ hash, ...(torrentId ? { torrentId } : {}), at: ago(40), stalledSince: ago(stalledH), stalledSeen: ago(0.2) });

describe('limpeza do que o addon adicionou (👤 14/11: só parados sem seeders há 24 h, automático)', () => {
  it('apaga só o item do registro parado há mais de 24 h e tira do registro', async () => {
    const s = setup([reg(H1, 1), reg(H2, 2, 3), reg(H4, 4)]);
    await s.cleanup(await s.torbox.account());
    const deletes = s.fake.callsTo('/torrents/controltorrent');
    expect(deletes).toHaveLength(1);
    expect(JSON.parse(String(deletes[0]!.init!.body))).toEqual({ torrent_id: 1, operation: 'delete' });
    expect(s.state.account.map(t => t.id)).toEqual([2, 3, 4]);
    expect(s.saved().map(e => e.hash)).toEqual([H2, H4]);
    expect(s.saved()[1]!.stalledSince).toBeUndefined(); // pronto: contagem zerada
    expect(s.logs.join('\n')).toContain('limpeza 11111111');
    expect(s.logs.join('\n')).not.toContain(FAKE_KEY);
  });

  it('nunca apaga item fora do registro, mesmo parado há dias', async () => {
    const s = setup([]);
    await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
  });

  it('id do registro com hash diferente na conta não é apagado (o id pode ser de outro item)', async () => {
    const s = setup([reg(H2, 3)]);
    await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
  });

  it('registro sem id: casa pelo hash', async () => {
    const s = setup([reg(H1)]);
    await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(1);
  });

  it('confere no máximo a cada 10 min (sem rajada de chamadas)', async () => {
    const s = setup([reg(H2, 2, 3)]);
    const list = await s.torbox.account();
    await s.cleanup(list);
    s.saved()[0]!.stalledSince = ago(30);
    await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
  });

  it('falha do TorBox ao apagar não derruba nada e mantém o registro', async () => {
    const s = setup([reg(H1, 1)]);
    s.state.fail = p => (p === '/torrents/controltorrent' ? new Response('x', { status: 500 }) : undefined);
    await expect(s.cleanup(await s.torbox.account())).resolves.toBeUndefined();
    expect(s.saved().map(e => e.hash)).toEqual([H1]);
  });
});

describe('frente AB: 24 h contam desde que o addon VIU parado (👤 14/11)', () => {
  const at = (h: number) => NOW + h * 3600_000;
  function run(registry: PreparedEntry[], failWrite = false) {
    const s = setup(registry);
    let t = NOW; let saved = registry;
    const cleanup = createCleanup({ torbox: s.torbox, read: () => structuredClone(saved), write: e => { if (failWrite) throw new Error('x'); saved = e; }, now: () => t });
    return { ...s, cleanup, set: (ms: number) => { t = ms; }, saved: () => saved };
  }
  const fresh = (hash: string, id: number): PreparedEntry => ({ hash, torrentId: id, at: ago(40) });

  it('entrou na conta há 30 h mas só agora foi visto parado: não apaga, anota', async () => {
    const s = run([fresh(H1, 1)]);
    await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
    expect(s.saved()[0]!.stalledSince).toBe(new Date(NOW).toISOString());
  });

  it('visto parado sem parar por mais de 24 h: apaga', async () => {
    const s = run([fresh(H1, 1)]);
    for (let h = 0; h <= 25; h += 1) { s.set(at(h)); await s.cleanup(await s.torbox.account()); }
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(1);
  });

  it('voltou a andar no meio: zera e recomeça', async () => {
    const s = run([fresh(H1, 1)]);
    for (let h = 0; h <= 30; h += 1) {
      s.state.account[0]!.download_state = h === 12 ? 'downloading' : 'stalled (no seeds)';
      s.set(at(h)); await s.cleanup(await s.torbox.account());
    }
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
  });

  it('sem olhar a conta por mais de 2 h: a contagem recomeça (não prova contínuo)', async () => {
    const s = run([fresh(H1, 1)]);
    s.set(at(0)); await s.cleanup(await s.torbox.account());
    s.set(at(26)); await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
  });

  it('registro não grava: conta em memória e ainda apaga só após 24 h', async () => {
    const s = run([fresh(H1, 1)], true);
    for (let h = 0; h <= 23; h += 1) { s.set(at(h)); await s.cleanup(await s.torbox.account()); }
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(0);
    s.set(at(24.5)); await s.cleanup(await s.torbox.account());
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(1);
  });
});

describe('ligação da limpeza no /play', () => {
  it('o GET do /play com ATLAS_PREPARE entrega a conta lida para a limpeza', async () => {
    const s = setup([reg(H1, 1)]);
    const tokens = createTokens('b'.repeat(64));
    const seen: number[] = [];
    const play = createPlay({ torbox: s.torbox, tokens, prepare: true, now: () => NOW, onAccount: a => { seen.push(a.length); void s.cleanup(a); } });
    await play(tokens.sign({ h: HASH, k: 'series', s: 2, e: 3, x: false }));
    expect(seen.length).toBeGreaterThan(0);
    await new Promise(r => setTimeout(r, 0));
    expect(s.fake.callsTo('/torrents/controltorrent')).toHaveLength(1);
  });
});
