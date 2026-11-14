import { describe, expect, it } from 'vitest';
import { metaCacheSizes, resolveQuery } from '../src/meta.js';

describe('frente AF 2: caches de metadados com teto', () => {
  it('resolver muito mais ids que o teto não faz o cache crescer sem limite', async () => {
    const f = (async () => Response.json({ meta: { name: 'X', year: '2000' } })) as typeof fetch;
    for (let i = 0; i < 1300; i++) await resolveQuery('movie', { kind: 'imdb', id: `tt${8_000_000 + i}` }, AbortSignal.timeout(2000), f, [50], undefined);
    expect(metaCacheSizes().cinemeta).toBeLessThanOrEqual(1000);
  });
});

