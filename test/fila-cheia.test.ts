import { describe, expect, it } from 'vitest';
import { TorBox } from '../src/torbox.js';
import { countsInLimit, createPlay } from '../src/play.js';
import { accountNote } from '../src/format.js';
import { createTokens } from '../src/tokens.js';
import { FAKE_KEY, HASH, fakeTorbox, newState } from './fake-torbox.js';

/**
 * Visto pelo usuário em 14/11 (Black Clover 1x1 720p): a fila estava cheia (um pedido novo + um parado sem seeders
 * do teste da frente Y), o clique respondia 503 "fila cheia", mas a lista dizia "abrir manda o TorBox baixar".
 * 👤 14/11 "Sim, corrige": a lista avisa a fila cheia e o parado sem seeders há mais de 30 min sai do limite.
 */
const NOW = Date.parse('2026-11-14T16:00:00Z');
const item = (id: number, state: string, minutesAgo: number) => ({
  id, hash: String(id).padStart(40, 'c'), download_present: false, download_finished: false, download_state: state, files: [],
  created_at: new Date(NOW - minutesAgo * 60_000).toISOString(),
});

describe('fila cheia do ATLAS_PREPARE', () => {
  it('parado sem seeders há mais de 30 min não conta no limite; recém-pedido conta', () => {
    const base = { id: 1, hash: 'c'.repeat(40), alternatives: [], ready: false, files: [] };
    expect(countsInLimit({ ...base, state: 'stalled (no seeds)', createdAtMs: NOW - 31 * 60_000 }, NOW)).toBe(false);
    expect(countsInLimit({ ...base, state: 'stalled (no seeds)', createdAtMs: NOW - 5 * 60_000 }, NOW)).toBe(true);
    expect(countsInLimit({ ...base, state: 'downloading', createdAtMs: NOW - 300 * 60_000 }, NOW)).toBe(true);
    expect(countsInLimit({ ...base, state: 'stalled (no seeds)' }, NOW)).toBe(true); // sem data: conservador
  });

  it('o /play adiciona quando o único que ocupava o lugar está parado há mais de 30 min', async () => {
    const state = newState();
    const fake = fakeTorbox(state);
    const torbox = new TorBox(FAKE_KEY, fake.api, () => NOW);
    const tokens = createTokens('b'.repeat(64));
    const play = createPlay({ torbox, tokens, prepare: true, prepareLimit: 2, now: () => NOW });
    state.account.push(item(1, 'downloading', 3), item(2, 'stalled (no seeds)', 90));
    await play(tokens.sign({ h: HASH, k: 'series', s: 2, e: 3, x: false }));
    expect(fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
  });

  it('a lista diz "fila cheia" no ⏳ que ainda não está na conta quando o limite está cheio', () => {
    expect(accountNote(undefined, true, 2)).toBe('⏳ Fila cheia (2 baixando no TorBox) · espere um terminar ou escolha ⚡');
    expect(accountNote(undefined, true)).toMatch(/abrir manda o TorBox baixar/);
  });
});
