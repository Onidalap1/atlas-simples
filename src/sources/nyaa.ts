import type { Release, Source } from '../types.js';
import { buildMagnet, normalizeHash } from '../magnet.js';
import { getText } from './http.js';
import { searchTerms } from './queries.js';

const tag = (item: string, name: string) =>
  new RegExp(String.raw`<${name}>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?</${name}>`).exec(item)?.[1]?.trim();
const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

export function parseNyaa(raw: string): Release[] {
  const out: Release[] = [];
  for (const item of raw.split('<item>').slice(1)) {
    const title = tag(item, 'title'), hash = normalizeHash(tag(item, 'nyaa:infoHash') ?? '');
    if (!title || !hash) continue;
    const t = decode(title);
    out.push({ title: t, hash, magnet: buildMagnet(hash, t), source: 'Nyaa', seeders: Number(tag(item, 'nyaa:seeders')) || 0 });
  }
  return out;
}

export const nyaa: Source = {
  id: 'nyaa',
  origin: 'internacional',
  types: ['anime'],
  async search(q, signal) {
    const url = `https://nyaa.si/?page=rss&f=0&c=1_0&q=${encodeURIComponent(searchTerms(q)[0]!)}`;
    return parseNyaa(await getText(url, signal, 'application/rss+xml, application/xml'));
  },
};
