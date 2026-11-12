import type { Candidate } from './types.js';

const size = (b?: number) => (b ? `${(b / 1024 ** 3).toFixed(1)} GB` : '');

/** Formato Stremio para stream de torrent (o cliente baixa pelo infoHash). */
export function toStream(c: Candidate) {
  const idioma = c.audioPt ? '🇧🇷 Áudio PT' : '💬 Legenda PT';
  const detalhes = [c.resolution, size(c.sizeBytes), c.seeders !== undefined ? `👥 ${c.seeders}` : '', c.source].filter(Boolean).join(' · ');
  return {
    name: `Atlas\n${c.resolution ?? ''}`.trim(),
    title: `${c.title}\n${idioma} · ${detalhes}`,
    infoHash: c.hash,
    sources: [`dht:${c.hash}`],
    behaviorHints: { bingeGroup: `atlas-${c.resolution ?? 'x'}-${c.audioPt ? 'dub' : 'leg'}` },
  };
}
