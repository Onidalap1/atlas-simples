import { describe, expect, it } from 'vitest';
import { TorBox } from '../src/torbox.js';
import { createPlay } from '../src/play.js';
import { createTokens } from '../src/tokens.js';
import { FAKE_KEY, HASH, fakeTorbox, files, newState } from './fake-torbox.js';

/** Frente Z (análise geral 14/11): dois caches que respondiam errado. */
describe('cache do /play distingue o arquivo pedido', () => {
  it('coleção de filmes: anos diferentes no mesmo hash não reaproveitam o link do outro', async () => {
    const state = newState();
    state.cached.set(HASH, files('Trilogia/Filme.Um.2001.Dublado.mkv', 'Trilogia/Filme.Dois.2004.Dublado.mkv'));
    const fake = fakeTorbox(state);
    const torbox = new TorBox(FAKE_KEY, fake.api, () => 0);
    const tokens = createTokens('b'.repeat(64));
    const play = createPlay({ torbox, tokens, now: () => 0 });
    const a = await play(tokens.sign({ h: HASH, k: 'movie', y: 2001 }));
    const b = await play(tokens.sign({ h: HASH, k: 'movie', y: 2004 }));
    expect(a.status).toBe(302);
    expect(b.status).toBe(302);
    expect((a as { location: string }).location).not.toBe((b as { location: string }).location);
  });
});
