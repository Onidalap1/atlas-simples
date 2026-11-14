import { describe, expect, it } from 'vitest';
import { createSearch } from '../src/search.js';
import type { Source } from '../src/types.js';

describe('cache da busca com fonte em TIMEOUT', () => {
  it('não guarda 10 min: uma consulta 1 min depois busca de novo', async () => {
    let t = 0;
    let calls = 0;
    const fast: Source = { id: 'rapida', search: async () => { calls++; return [{ title: 'Filme.2020.Dublado.1080p', infoHash: 'a'.repeat(40) } as never]; } };
    const slow: Source = { id: 'lenta', search: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); } };
    const search = createSearch({ sources: [fast, slow], now: () => t });
    const q = { id: 'tt1', type: 'movie', title: 'Filme' } as never;
    await search(q);
    t = 60_000;
    const again = await search(q);
    expect(again.fromCache).toBe(false);
    expect(calls).toBe(2);
  });
});
