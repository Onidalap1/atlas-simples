export type ParsedId =
  | { kind: 'imdb'; id: string; season?: number; episode?: number }
  | { kind: 'kitsu'; id: string; episode?: number };

/** tt0903747:1:2 -> série; kitsu:1376:5 -> anime; tt0111161 -> filme. */
export function parseId(raw: string): ParsedId | undefined {
  let id: string;
  try { id = decodeURIComponent(raw).replace(/\.json$/, ''); } catch { return undefined; }
  let m = /^(tt\d{5,12})(?::(\d{1,4}):(\d{1,4}))?$/.exec(id);
  if (m) return { kind: 'imdb', id: m[1]!, ...(m[2] ? { season: +m[2], episode: +m[3]! } : {}) };
  m = /^kitsu:(\d{1,12})(?::(\d{1,4}))?$/.exec(id);
  if (m) return { kind: 'kitsu', id: m[1]!, ...(m[2] ? { episode: +m[2] } : {}) };
  return undefined;
}
