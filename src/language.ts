/**
 * Só afirma o que o nome do release indica. "Multi", país de origem ou cache NÃO
 * provam áudio português; só marcas explícitas contam.
 */
export function detectLanguage(title: string): { audioPt: boolean; subPt: boolean } {
  const t = title.toLowerCase().replace(/[._]+/g, ' ');
  const subtitleWord = /\b(legendad[oa]s?|legendas?|subs?|subtitles?)\b/.test(t);
  const explicitAudio = /\b(dublad[oa]s?|dublagem|dual[ -]?audio|dual|nacional|audio pt|[áa]udio portugu[eê]s)\b/.test(t);
  const ptTag = /\b(pt[ -]?br|ptbr|portugu[eê]s|portuguese|brazilian)\b/.test(t);
  // "PT-BR" sozinho é ambíguo: com a palavra legenda/sub vira legenda, sem ela vira áudio.
  const audioPt = explicitAudio || (ptTag && !subtitleWord);
  const subPt = (subtitleWord && (ptTag || /\blegendad[oa]s?\b/.test(t))) || /\bpor?t?[ -]?br?[ -]?sub\b/.test(t);
  return { audioPt, subPt };
}

export function detectResolution(title: string): string | undefined {
  const m = /\b(2160p|4k|1080p|720p|480p)\b/i.exec(title);
  return m ? m[1]!.toLowerCase().replace('4k', '2160p') : undefined;
}
