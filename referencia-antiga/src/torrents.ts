export interface Magnet {
  infoHash: string;
  magnet: string;
  name?: string;
  sizeBytes?: number;
  sources: string[];
}

/** BitTorrent v1: aceita BTIH hexadecimal (40) e base32 (32). */
export function normalizeInfoHash(raw: string): string | null {
  if (/^[a-f\d]{40}$/i.test(raw)) return raw.toLowerCase();
  if (!/^[a-z2-7]{32}$/i.test(raw)) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const char of raw.toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255); }
  }
  return Buffer.from(bytes).toString('hex');
}

export function parseMagnet(raw: string): Magnet | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'magnet:') return null;
    const hash = url.searchParams.getAll('xt').map(v => /^urn:btih:(.+)$/i.exec(v)?.[1])
      .filter((v): v is string => !!v).map(normalizeInfoHash).find(Boolean);
    if (!hash) return null;
    const size = Number(url.searchParams.get('xl'));
    return {
      infoHash: hash, magnet: url.href,
      name: url.searchParams.get('dn') || undefined,
      ...(Number.isSafeInteger(size) && size > 0 ? { sizeBytes: size } : {}),
      sources: [...new Set(url.searchParams.getAll('tr').filter(v => /^(udp|https?):\/\//i.test(v)).map(v => `tracker:${v}`))],
    };
  } catch { return null; }
}


export interface EpisodeToken { season?: number; episodes: number[] }
export interface EpisodeEvidence { tokens: EpisodeToken[]; seasons: number[]; invalid: boolean }
/** One bounded parser shared by discovery and file selection. No episode offsets. */
export function episodeEvidence(name: string): EpisodeEvidence {
  let rest = name.replaceAll('_', '.');
  const tokens: EpisodeToken[] = [];
  let invalid = false;
  const add = (season: number | undefined, first: string, tail = '') => {
    const episodes = [Number(first)];
    for (const m of tail.matchAll(/([ .]*-[ .]*(?:ep(?:isode|is[oó]dio)?|e)?[ .]*|[ .]*e[ .]*)(\d{1,4})/gi)) {
      const next = Number(m[2]);
      const previous = episodes.at(-1)!;
      if (m[1]!.includes('-')) {
        if (next < previous || next - previous >= 100) { invalid = true; continue; }
        for (let n = previous + 1; n <= next; n++) episodes.push(n);
      } else episodes.push(next);
    }
    if (episodes.some(n => n < 1) || episodes.length > 100) invalid = true;
    tokens.push({ ...(season === undefined ? {} : { season }), episodes: [...new Set(episodes)] });
  };
  rest = rest.replace(/\bS(\d{1,3})[ .-]*E(\d{1,4})((?:[ .]*(?:-[ .]*E?|E)[ .]*\d{1,4})*)(?:v\d+)?\b/gi,
    (_all, season, first, tail) => { add(Number(season), first, tail); return ' '; });
  rest = rest.replace(/\b(\d{1,3})x(\d{1,4})(?:[ .]*-[ .]*(\d{1,4}))?(?:v\d+)?\b/gi,
    (_all, season, first, last) => { add(Number(season), first, last ? '-' + last : ''); return ' '; });
  rest = rest.replace(/\b(?:episode|epis[oó]dio|ep|e)[ .-]*(\d{1,4})((?:[ .]*-[ .]*(?:episode|epis[oó]dio|ep|e)?[ .]*\d{1,4})?)(?:v\d+)?\b/gi,
    (_all, first, tail) => { add(undefined, first, tail); return ' '; });
  if(/\bS\d+[ .-]*E|\b\d+x\d+|\b(?:episode|epis[oó]dio|ep|e)[ .-]*\d+/i.test(rest))invalid=true;
  return { tokens, seasons: seasonNumbers(name), invalid };
}
export function episodeMatches(name: string, season: number | undefined, episode: number | undefined): boolean {
  if (episode === undefined) return true;
  const evidence = episodeEvidence(name);
  return !evidence.invalid && season !== undefined && evidence.tokens.length > 0
    && evidence.seasons.every(s => s === season)
    && evidence.tokens.every(t => (t.season === undefined || t.season === season) && t.episodes.includes(episode));
}
export function hasEpisodeNumber(name: string): boolean { const e=episodeEvidence(name);return e.tokens.length > 0||e.invalid; }
export function seasonNumbers(name: string): number[] {
  return [...name.replaceAll('_','.').matchAll(/\bS(\d{1,3})(?=E|\b)|\b(\d{1,3})(?:st|nd|rd|th|[ªºa])?[ .-]*(?:temporada|season)\b|\bseason[ .-]*(\d{1,3})|\b(\d{1,3})x\d{1,4}\b/gi)].map(m=>Number(m[1]||m[2]||m[3]||m[4]));
}
export function seasonPackMatches(name: string, season: number | undefined, episode: number | undefined): boolean {
  if (season === undefined || episode === undefined || hasEpisodeNumber(name)) return false;
  const seasons = seasonNumbers(name);
  return seasons.length > 0 && seasons.every(n => n === season);
}

export function multipleEpisodes(name: string): boolean { return episodeEvidence(name).tokens.some(t => t.episodes.length > 1); }

/** Only for a separately verified absolute order. Bare syntax does not establish that order. */
export function absoluteEpisodeMatches(name: string, episode: number): boolean {
  const evidence=episodeEvidence(name);
  if(evidence.invalid||evidence.seasons.length)return false;
  if(evidence.tokens.length)return evidence.tokens.every(t=>t.season===undefined&&t.episodes.length===1&&t.episodes[0]===episode);
  if(/(?:^|[ ._])-[ .]*\d{1,4}[ .]*-[ .]*\d{1,4}\b/.test(name))return false;
  const numbers=absoluteEpisodeNumbers(name);
  return numbers.length>0&&numbers.every(n=>n===episode);
}
export function absoluteEpisodeNumbers(name:string):number[]{return [...name.matchAll(/(?:\babsolute[ ._-]*|(?:^|[ ._])-[ .]*)(\d{1,4})(?:v\d+)?(?=[ ._[\]\\/-]|$)/gi)].map(m=>Number(m[1]));}
