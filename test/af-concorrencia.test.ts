import { describe, expect, it } from 'vitest';
import { createSearch } from '../src/search.js';
import type { Source } from '../src/types.js';

describe('frente AF 3: limite de buscas novas em paralelo', () => {
  it('com N+2 buscas diferentes, só N disparam as fontes; as outras entram quando uma termina; pedido igual junta', async () => {
    let active = 0, peak = 0, calls = 0;
    const gates: (() => void)[] = [];
    const src: Source = { id: 's', search: () => { calls++; active++; peak = Math.max(peak, active); return new Promise(r => gates.push(() => { active--; r([]); })); } };
    const search = createSearch({ sources: [src], maxParallel: 2, deadlineMs: 5000 });
    const q = (n: number) => ({ id: `tt${n}`, type: 'movie', title: 'F' }) as never;
    const ps = [search(q(1)), search(q(2)), search(q(3)), search(q(3)), search(q(4))];
    await new Promise(r => setTimeout(r, 30));
    expect(calls).toBe(2);
    gates.splice(0).forEach(g => g());
    await new Promise(r => setTimeout(r, 30));
    expect(calls).toBe(4); // 3 e 4 entraram (o segundo 3 juntou-se ao primeiro)
    gates.splice(0).forEach(g => g());
    await Promise.all(ps);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('1 usuário: sem espera nenhuma', async () => {
    const src: Source = { id: 's', search: async () => [] };
    const search = createSearch({ sources: [src] });
    const t0 = Date.now();
    await search({ id: 'tt9', type: 'movie', title: 'F' } as never);
    expect(Date.now() - t0).toBeLessThan(100);
  });
});
