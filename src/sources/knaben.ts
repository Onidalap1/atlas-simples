import type { Release, Source } from '../types.js';
import { buildMagnet, normalizeHash } from '../magnet.js';
import { getText } from './http.js';
import { searchTerms } from './queries.js';

export function parseKnaben(raw: string): Release[] {
  const data = JSON.parse(raw) as { hits?: Record<string, unknown>[] };
  const out: Release[] = [];
  for (const h of data.hits ?? []) {
    const title = typeof h.title === 'string' ? h.title.trim() : '';
    const hash = typeof h.hash === 'string' ? normalizeHash(h.hash) : undefined;
    if (!title || !hash) continue;
    out.push({
      title, hash, magnet: typeof h.magnetUrl === 'string' && h.magnetUrl.startsWith('magnet:') ? h.magnetUrl : buildMagnet(hash, title),
      source: 'Knaben', sizeBytes: typeof h.bytes === 'number' ? h.bytes : undefined,
      seeders: typeof h.seeders === 'number' ? h.seeders : undefined,
    });
  }
  return out;
}

export const knaben: Source = {
  id: 'knaben',
  origin: 'internacional',
  async search(q, signal) {
    const term = searchTerms(q)[0]!;
    const url = `https://api.knaben.org/v2/search?s=60&o=seeders&dead&q=${encodeURIComponent(term)}`;
    return parseKnaben(await getText(url, signal, 'application/json'));
  },
};
