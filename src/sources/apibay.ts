import type { Release, Source } from '../types.js';
import { buildMagnet, normalizeHash } from '../magnet.js';
import { getText } from './http.js';
import { searchTerms } from './queries.js';

export function parseApibay(raw: string): Release[] {
  const rows = JSON.parse(raw) as Record<string, unknown>[];
  if (!Array.isArray(rows)) return [];
  const out: Release[] = [];
  for (const r of rows) {
    const title = typeof r.name === 'string' ? r.name.trim() : '';
    const hash = typeof r.info_hash === 'string' ? normalizeHash(r.info_hash) : undefined;
    if (!title || !hash || title === 'No results returned') continue;
    out.push({ title, hash, magnet: buildMagnet(hash, title), source: 'ThePirateBay', sizeBytes: Number(r.size) || undefined, seeders: Number(r.seeders) || 0 });
  }
  return out;
}

export const apibay: Source = {
  id: 'apibay',
  origin: 'internacional',
  async search(q, signal) {
    const url = `https://apibay.org/q.php?q=${encodeURIComponent(searchTerms(q)[0]!).replace(/%20/g, '+')}&cat=0`;
    return parseApibay(await getText(url, signal, 'application/json'));
  },
};
