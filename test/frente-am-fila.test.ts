import { describe, expect, it } from 'vitest';
import { createSearch } from '../src/search.js';
import type { Query, Source } from '../src/types.js';

const q = (id: string): Query => ({ id, type: 'movie', title: id } as Query);
const slow: Source = { id: 'lenta', search: () => new Promise(r => setTimeout(() => r([]), 300)) } as Source;

describe('frente AM: fila curta e cache com teto', () => {
  it('fila cheia: resposta vazia na hora (busy), sem esperar o prazo', async () => {
    const search = createSearch({ sources: [slow], maxParallel: 1, maxQueue: 1, deadlineMs: 2000 });
    const a = search(q('a')), b = search(q('b'));
    const t0 = Date.now();
    const c = await search(q('c'));
    expect(c.busy).toBe(true);
    expect(c.releases).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(50);
    expect((await a).busy).toBeUndefined();
    expect((await b).busy).toBeUndefined();
    // pedido igual a um em andamento não conta como novo
    const d = search(q('d')), e = search(q('e'));
    expect((await search(q('d'))).busy).toBeUndefined();
    await Promise.all([d, e]);
  });

  it('cache tem teto e é LRU (o usado há pouco fica)', async () => {
    let calls = 0;
    const src: Source = { id: 'x', search: async () => { calls++; return []; } } as Source;
    const search = createSearch({ sources: [src], maxCache: 2 });
    await search(q('a')); await search(q('b'));
    await search(q('a')); // toca 'a'
    await search(q('c')); // sai 'b'
    calls = 0;
    await search(q('a'));
    expect(calls).toBe(0);
    await search(q('b'));
    expect(calls).toBe(1);
  });
});
