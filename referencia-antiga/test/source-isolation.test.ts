import { describe, expect, it, vi } from 'vitest';
import { handleStream } from '../src/handler.js';

vi.mock('../src/providers/custom.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/providers/custom.js')>(),
  createCustomProvider: (sites: string[]) => ({ id: 'custom', search: async () => {
    // Uma fonte trava antes de devolver seu resultado. A outra já encontrou o episódio.
    if (sites.includes('bludv')) return new Promise(() => {});
    return [{ provider: sites[0], name: 'Teste', display: { release: 'Demo S01E01' }, extra: { infoHash: 'a'.repeat(40) } }];
  } }),
}));

describe('isolamento das fontes nativas', () => {
  it('o prazo de um site não descarta os resultados das outras fontes', async () => {
    const report = vi.fn();
    const result = await handleStream('', 'series', 'tt13210838:1:1.json', {
      providers: [], torrentSites: ['redetorrents', 'bludv', 'comando'], providerTimeoutMs: 30,
      resolve: async parsed => parsed, onSearch: report,
    });
    expect(result.streams).toHaveLength(1); // Mesmo hash em duas fontes: respeita a primeira.
    expect(result.streams[0]!.title).toContain('redetorrents');
    expect(report.mock.lastCall?.[0]).toMatchObject({ state: 'complete', found: 1, returned: 1, providerFailures: 1 });
  });
});
