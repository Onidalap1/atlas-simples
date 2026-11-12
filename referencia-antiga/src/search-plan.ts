import type { StreamQuery, TitleAlias } from './types.js';

/** Query equivalence only. Never use this key to accept a work or map episodes. */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
const latin = (name: string) => /\p{Script=Latin}/u.test(name) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(name);
const words = (name: string) => nameKey(name).split(' ').filter(Boolean);
// Short everyday titles need context, but their plain spelling remains a fallback.
const generic = (name: string) => latin(name) && words(name).length === 1 && nameKey(name).length <= 5;

export function titleNames(q: StreamQuery): TitleAlias[] {
  const legacy: TitleAlias[] = [
    ...(q.titlePt ? [{ name: q.titlePt, role: 'localized' as const, source: 'legacy' as const, localeRequested: 'pt-BR' }] : []),
    ...(q.titlePtPT ? [{ name: q.titlePtPT, role: 'localized' as const, source: 'legacy' as const, localeRequested: 'pt-PT' }] : []),
    ...(q.title ? [{ name: q.title, role: 'base' as const, source: 'legacy' as const }] : []),
    ...(q.titleOriginal ? [{ name: q.titleOriginal, role: 'original' as const, source: 'legacy' as const }] : []),
    ...(q.aka ?? []).slice(0, 100).map(name => ({ name, role: 'alternative' as const, source: 'legacy' as const })),
  ];
  const result: TitleAlias[] = [];
  // Keep original script, punctuation and accents for transmission. Key deduplicates queries only.
  for (const item of [...(q.aliases ?? []).slice(0, 100), ...legacy]) {
    const name = item.name?.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 240 || /[\u0000-\u001f]/.test(name) || !nameKey(name)) continue;
    if (item.source === 'legacy' && result.some(old => old.name === name && old.role === item.role)) continue;
    if (!result.some(old => old.name === name && old.role === item.role && old.localeRequested === item.localeRequested && old.source === item.source && old.country === item.country && old.type === item.type)) result.push({ ...item, name });
  }
  return result;
}

export interface SearchTerm {
  term: string;
  name: string;
  role: TitleAlias['role'];
  source: TitleAlias['source'];
  reason: 'localized' | 'localized-script' | 'catalog' | 'latin-alternative' | 'original-script' | 'alternative' | 'context-season' | 'context-year' | 'plain-fallback';
}
export interface SearchPreference { audience: 'brazilian' | 'international' }

/** Five bounded, diverse terms; no guessed translations, transliterations or episode offsets. */
export function planSearch(q: StreamQuery, site: string, preference: SearchPreference = { audience: 'brazilian' }): SearchTerm[] {
  const names = titleNames(q);
  const ranked: { alias: TitleAlias; reason: SearchTerm['reason']; score: number; index: number }[] = names.map((alias, index) => {
    let score = 30, reason: SearchTerm['reason'] = 'alternative';
    if (alias.role === 'localized' && alias.localeRequested?.startsWith('pt')) {
      score = latin(alias.name) ? (preference.audience === 'brazilian' ? (alias.localeRequested === 'pt-BR' ? 100 : 80) : 60) : 45;
      reason = latin(alias.name) ? 'localized' : 'localized-script';
    } else if (alias.role === 'base') { score = preference.audience === 'international' ? 100 : 90; reason = 'catalog'; }
    else if (alias.role === 'original') { score = latin(alias.name) ? 85 : 75; reason = latin(alias.name) ? 'catalog' : 'original-script'; }
    // Multiword Latin alternatives may be useful; script alone never verifies romanization.
    else if (latin(alias.name) && words(alias.name).length >= 2) {
      // Metadata annotations outrank a length heuristic. A kana-associated Latin
      // phrase with particles is only a search hint, never a verified translation.
      const annotated = alias.type && /romaji|romaniz|international|translit/i.test(alias.type);
      const kanaHint = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(q.titleOriginal ?? '') && /\b(?:no|wa|ni|wo)\b/i.test(alias.name);
      score = 55 + (annotated ? 25 : 0) + (kanaHint ? 12 : 0) + (['JP','KR','CN','TW'].includes(alias.country ?? '') ? 6 : 0);
      reason = 'latin-alternative';
    }
    if (generic(alias.name) && alias.role === 'alternative') score -= 30;
    return { alias, score, reason, index };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const unique = ranked.filter((entry, index) => ranked.findIndex(x => nameKey(x.alias.name) === nameKey(entry.alias.name)) === index);
  const canonical = unique.filter(x => x.alias.role !== 'alternative');
  const contextual = (name: string) => generic(name) && (nameKey(name).length <= 3 || (canonical.length > 1 && canonical.every(x => generic(x.alias.name))));
  // Reserve room for a useful Latin alternative and original script before regional variants.
  const selected = unique.slice(0, 2);
  for (const candidate of [unique.find(x => x.reason === 'latin-alternative'), unique.find(x => x.reason === 'original-script'), ...unique]) {
    if (candidate && !selected.includes(candidate) && selected.length < 5) selected.push(candidate);
  }
  const out: SearchTerm[] = [];
  const append = (name: string, entry: typeof selected[number], reason = entry.reason) => {
    const term = site === 'redetorrents' ? name.replace(/^(?:the|o|a|os|as|um|uma)\s+/i, '').trim() || name : name;
    if (!out.some(old => nameKey(old.term) === nameKey(term))) out.push({ term, name: entry.alias.name, role: entry.alias.role, source: entry.alias.source, reason });
  };
  for (const entry of selected) {
    if (entry.alias.role === 'alternative' && generic(entry.alias.name)) continue;
    if (contextual(entry.alias.name)) {
      if (q.type !== 'movie' && q.season !== undefined) append(preference.audience==='international'?`${entry.alias.name} S${String(q.season).padStart(2,'0')}${q.episode===undefined?'':'E'+String(q.episode).padStart(2,'0')}`:`${entry.alias.name} ${q.season} temporada`, entry, 'context-season');
      else if (q.year) append(`${entry.alias.name} ${q.year}`, entry, 'context-year');
      else append(entry.alias.name, entry);
    } else append(entry.alias.name, entry);
  }
  for (const entry of selected.filter(x => contextual(x.alias.name))) append(entry.alias.name, entry, 'plain-fallback');
  for (const entry of selected.filter(x => x.alias.role === 'alternative' && generic(x.alias.name))) append(entry.alias.name, entry, 'alternative');
  const firstFallback = out.find(x => x.reason === 'plain-fallback');
  const result = out.slice(0, 5);
  if (firstFallback && !result.includes(firstFallback)) result[4] = firstFallback;
  return result;
}
