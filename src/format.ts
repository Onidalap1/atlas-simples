import type { Candidate } from './types.js';

const size = (b?: number) => (b ? `${(b / 1024 ** 3).toFixed(1)} GB` : '');

export type CacheMark = 'cached' | 'missing-episode' | 'uncached';
const MARKS: Record<CacheMark, string> = {
  cached: '⚡ Em cache no TorBox',
  'missing-episode': '⚠️ TorBox: sem o episódio neste pacote',
  uncached: '⏳ TorBox: fora do cache',
};

/**
 * Formato Stremio. Sem `play`: stream de torrent (o cliente resolve pelo infoHash).
 * Com `play`: url http do próprio addon (/play/<token>), sem infoHash, e o addon resolve o episódio.
 */
export function toStream(c: Candidate, play?: { url: string; cache?: CacheMark }) {
  const idioma = (c.audioPt ? '🇧🇷 Áudio PT' : '💬 Legenda PT') + (c.ptFromPage ? ' (MediaInfo)' : '');
  const pacote = c.pack ? '📦 Pacote da temporada' : '';
  const detalhes = [c.resolution, size(c.sizeBytes), c.seeders !== undefined ? `👥 ${c.seeders}` : '', c.source].filter(Boolean).join(' · ');
  return {
    name: `Atlas\n${c.resolution ?? ''}`.trim(),
    title: [c.title, c.detail && c.detail !== c.title ? `📄 ${c.detail}` : '', [idioma, pacote].filter(Boolean).join(' · ') + ' · ' + detalhes, play?.cache ? MARKS[play.cache] : ''].filter(Boolean).join('\n'),
    ...(play ? { url: play.url } : { infoHash: c.hash, sources: [`dht:${c.hash}`] }),
    behaviorHints: { bingeGroup: `atlas-${c.resolution ?? 'x'}-${c.audioPt ? 'dub' : 'leg'}` },
  };
}
