import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { torrentdosfilmes, resetComandoRest } from '../src/sources/comando.js';
import { rank } from '../src/rank.js';
import type { Query } from '../src/types.js';

const rest = readFileSync(new URL('./fixtures/tdf-rest-interestelar.json', import.meta.url), 'utf8');
const q: Query = { id: 'tt0816692', type: 'movie', title: 'Interstellar', year: 2014, altTitles: ['Interestelar'] } as Query;
afterEach(() => { delete process.env.TDF_URL; resetComandoRest(); });

describe('frente AM: Torrent dos Filmes', () => {
  it('só filme, brasileira, com aquecimento', () => {
    expect(torrentdosfilmes.types).toEqual(['movie']);
    expect(torrentdosfilmes.origin).toBe('brasileira');
    expect(torrentdosfilmes.animeViaImdb).toBeUndefined();
    expect(typeof torrentdosfilmes.warm).toBe('function');
  });

  it('API REST: magnets do conteúdo, sem abrir o post; TDF_URL troca o domínio; áudio PT pelo nome', async () => {
    process.env.TDF_URL = 'https://tdf.exemplo/';
    const urls: string[] = [];
    const fake = (async (u: string | URL) => {
      urls.push(String(u));
      const body = String(u).startsWith('https://tdf.exemplo/wp-json/') ? rest.replaceAll('torrentdosfilmes-v2.xyz', 'tdf.exemplo') : '[]';
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const out = await torrentdosfilmes.searchWith(q, AbortSignal.timeout(2000), fake);
    expect(urls.every(u => u.startsWith('https://tdf.exemplo/wp-json/'))).toBe(true);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every(r => r.source === 'Torrent dos Filmes' && r.origin === 'brasileira' && /^[0-9a-f]{40}$/.test(r.hash))).toBe(true);
    const ranked = rank(out, q);
    expect(ranked.some(c => c.audioPt)).toBe(true);
  });
});
