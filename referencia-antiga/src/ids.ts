import type { ContentType, StreamQuery } from './types.js';

/** Converte o id recebido do Stremio em um StreamQuery. Retorna null se não suportado. */
export function parseStremioId(type: string, rawId: string): StreamQuery | null {
  if (type !== 'movie' && type !== 'series' && type !== 'anime') return null;
  let id: string;
  try { id = decodeURIComponent(rawId).replace(/\.json$/, ''); } catch { return null; }
  const parts = id.split(':');
  const head = parts[0] ?? '';
  const num = (v?: string): number | undefined => {
    if (v === undefined) return undefined;
    if (!/^\d+$/.test(v)) return undefined;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : undefined;
  };

  if (/^tt\d{5,}$/.test(head)) {
    const t = type as ContentType;
    if (t === 'movie') return parts.length === 1 ? { type: t, rawId: id, idKind: 'imdb', id: head } : null;
    if (parts.length !== 3) return null;
    const season = num(parts[1]);
    const episode = num(parts[2]);
    if (season === undefined || episode === undefined) return null;
    return { type: t, rawId: id, idKind: 'imdb', id: head, season, episode };
  }

  if (head === 'kitsu' && /^\d+$/.test(parts[1] ?? '')) {
    if (parts.length > 3 || (parts.length === 3 && num(parts[2]) === undefined)) return null;
    const episode = num(parts[2]);
    return {
      type: type as ContentType,
      rawId: id,
      idKind: 'kitsu',
      id: parts[1] as string,
      ...(episode !== undefined ? { episode } : {}),
    };
  }
  return null;
}
