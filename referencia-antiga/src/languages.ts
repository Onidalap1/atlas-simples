const aliases: Record<string, string> = {
  pt: 'Portuguese', por: 'Portuguese', portuguese: 'Portuguese', português: 'Portuguese',
  'pt-br': 'Portuguese (Brazil)', 'por-br': 'Portuguese (Brazil)', ptbr: 'Portuguese (Brazil)',
  'portuguese (brazil)': 'Portuguese (Brazil)', 'brazilian portuguese': 'Portuguese (Brazil)',
  pob:'Portuguese (Brazil)',
  'pt-pt': 'Portuguese (Portugal)', 'por-pt': 'Portuguese (Portugal)', 'portuguese (portugal)': 'Portuguese (Portugal)',
  en: 'English', eng: 'English', english: 'English',
  es: 'Spanish', spa: 'Spanish', spanish: 'Spanish', 'es-419': 'Latino', latino: 'Latino',
  ja: 'Japanese', jpn: 'Japanese', japanese: 'Japanese',
  fr: 'French', fra: 'French', fre: 'French', french: 'French',
  de: 'German', deu: 'German', ger: 'German', german: 'German',
  it: 'Italian', ita: 'Italian', italian: 'Italian',
  ru: 'Russian', rus: 'Russian', russian: 'Russian',
  zh: 'Chinese', zho: 'Chinese', chi: 'Chinese', chinese: 'Chinese',
  ko: 'Korean', kor: 'Korean', korean: 'Korean',
  th:'Thai',tha:'Thai',thai:'Thai','tailandês':'Thai',tailandes:'Thai',
  mandarin:'Chinese',mandarim:'Chinese','chinês':'Chinese',chines:'Chinese',
  'japonês':'Japanese',japones:'Japanese',coreano:'Korean',
  hi: 'Hindi', hin: 'Hindi', hindi: 'Hindi', ar: 'Arabic', ara: 'Arabic', arabic: 'Arabic',
};

export function normalizeLanguage(value: string): string {
  const trimmed = value.trim();
  return aliases[trimmed.toLowerCase().replaceAll('_', '-')] ?? trimmed;
}

/** Campos explícitos têm prioridade; pistas do título são usadas apenas se faltarem. */
export function streamLanguages(declared: string[] | undefined, label: string, provider: string): string[] {
  const explicit = [...new Set((declared ?? []).map(normalizeLanguage).filter(Boolean))];
  if (explicit.length) return explicit;
  const out: string[] = [];
  // Subtitle lists do not establish audio tracks.
  const subtitleCue = /multiple[ ._-]*subtitle|multi[ ._-]*sub|legendas?|\b(?:subtitles?|subs?|softsubs?|hardsubs?|closed[ ._-]*captions?)\b|legendad[oa]/i;
  if (subtitleCue.test(label)) {
    // In mixed audio/subtitle labels, retain only separately identified audio
    // clauses. An unqualified language in a subtitle list must never become audio.
    const audioClauses: string[] = [];
    label = label.replace(/\[[^\]\n]*\]|\([^\)\n]*\)/g, part => subtitleCue.test(part) && !/(?:[áa]udio|dublad[oa]|dubbed|\bdub\b)/i.test(part) ? ' [Legendas] ' : part);
    for (const match of label.matchAll(/(?<![\p{L}\p{N}])(?:[áa]udio|dual(?:[ ._-]*[áa]udio)?|dublad[oa]|dublagem|dubbed|dub)\b/giu)) {
      const tail = label.slice(match.index!);
      const end = tail.search(subtitleCue);
      const afterSubtitle = end < 0 ? '' : tail.slice(end).replace(subtitleCue, '');
      const subtitleHasFollowingLanguage = /^[\s:._\[(-]*(?:PT[ ._-]?(?:BR|PT)|POR(?:[ ._-]BR)?|Portuguese|Português|English|ENG|Spanish|SPA|Japanese|JPN|Korean|KOR|Chinese|CHI|French|FRE|German|GER|Italian|ITA)\b/i.test(afterSubtitle);
      // "Audio ENG PT-BR Subs" is ambiguous: don't steal a prefix
      // language from subtitles. Forward clauses with a subtitle value remain usable.
      let clause = end < 0 ? tail : tail.slice(0,end);
      if (end >= 0 && !subtitleHasFollowingLanguage) {
        const bracket = clause.lastIndexOf('[');
        const separator = Math.max(clause.lastIndexOf('/'),clause.lastIndexOf('|'),clause.lastIndexOf(';'),clause.lastIndexOf('\n'));
        clause = bracket >= 0 ? clause.slice(0,bracket) : separator >= 0 ? clause.slice(0,separator) : match[0];
      }
      audioClauses.push(clause.split(/[\n;|·]/)[0]!);
    }
    for (const match of label.matchAll(/\b(?:PT[ ._-]?BR|POR[ ._-]BR|PT[ ._-]PT|Portuguese|Português|English|ENG|Japanese|JPN|Korean|KOR|Chinese)[ ._-]+(?:dub|dubbed|[áa]udio)\b/gi)) {
      const before = label.slice(0, match.index!).split(/[\/\n;|·\[\]]/).at(-1)!;
      if (!subtitleCue.test(before)) audioClauses.push(match[0]);
    }
    label = audioClauses.join(' ');
    if (!label) return [];
  }
  const brazil = /\b(?:pt[ ._-]?br|por[ ._-]br|portuguese[ ._-]*\(?brazil\)?|brazilian portuguese)\b|🇧🇷/i.test(label);
  const portugal = /\b(?:pt[ _-]?pt|portuguese[ ._-]*\(?portugal\)?)\b/i.test(label);
  if (brazil) out.push('Portuguese (Brazil)');
  if (portugal) out.push('Portuguese (Portugal)');
  // Torrentio mapeia 'portuguese' para 🇵🇹, sem distinguir a variante regional.
  if (!brazil && !portugal) {
    if (label.includes('🇵🇹')) out.push(/\btorrentio\b/i.test(provider) ? 'Portuguese' : 'Portuguese (Portugal)');
    else if (/\b(?:portuguese|português)\b/i.test(label)) out.push('Portuguese');
  }
  const languages: [RegExp, string][] = [
    [/\b(?:english|eng|ingl[eê]s)\b|🇬🇧|🇺🇸/i, 'English'], [/\b(?:spanish|spa)\b|🇪🇸/i, 'Spanish'],
    [/\blatino\b|🇲🇽/i, 'Latino'], [/\b(?:japanese|jpn)\b|🇯🇵/i, 'Japanese'],
    [/\b(?:french|fra|fre)\b|🇫🇷/i, 'French'], [/\b(?:german|deu|ger)\b|🇩🇪/i, 'German'],
    [/\b(?:italian|ita)\b|🇮🇹/i, 'Italian'], [/\b(?:russian|rus)\b|🇷🇺/i, 'Russian'],
    [/\b(?:korean|kor)\b|🇰🇷/i, 'Korean'], [/\b(?:chinese|zho)\b|🇨🇳/i, 'Chinese'],
  ];
  for (const [pattern, language] of languages) if (pattern.test(label)) out.push(language);
  if (!out.length && /\b(?:dublad[oa]|dublagem)\b/i.test(label)) out.push('Portuguese');
  return [...new Set(out)];
}
