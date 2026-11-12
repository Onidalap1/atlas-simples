import type { Origin } from './types.js';

// Outro idioma no nome: com ele, "dual" é aquele par (jap-eng, spa-eng...), não português.
const OTHER_LANG = /\b(?:jap|jpn|kor|spa|esp|lat|fre|fra|ger|ita|rus|chi|hin)\b|japanese|korean|spanish|latino|french|german|italian|russian|chinese|hindi/;
// Marca de português usada junto de "dual" (dual-audio-por-eng, dual pt-br).
const PT_MARK = /\b(?:pt[ -]?br|ptbr|pt|por|portugu[eê]s|portuguese|brazilian|dublad[oa]s?|nacional)\b/;

/**
 * Só afirma o que o nome do release indica. "Multi", país de origem ou cache NÃO
 * provam áudio português; só marcas explícitas contam.
 * "Dual / Dual Áudio" só vale como português em fonte brasileira ou com marca PT e sem outro
 * par de idiomas (em fonte internacional, "dual-audio-jap-eng" é japonês + inglês).
 * Sem origem declarada vale a regra internacional (a mais estrita).
 */
export function detectLanguage(title: string, origin: Origin = 'internacional'): { audioPt: boolean; subPt: boolean } {
  const t = title.toLowerCase().replace(/[._]+/g, ' ');
  const subtitleWord = /\b(legendad[oa]s?|legendas?|subs?|subtitles?)\b/.test(t);
  const explicitAudio = /\b(dublad[oa]s?|dublagem|nacional|[áa]udio portugu[eê]s)\b/.test(t);
  const dual = /\bdual(?:[ -]?[áa]udio)?(?![a-z])/.test(t);
  const dualPt = dual && (origin === 'brasileira' || (PT_MARK.test(t) && !OTHER_LANG.test(t)));
  const ptTag = /\b(pt[ -]?br|ptbr|portugu[eê]s|portuguese|brazilian)\b/.test(t) || /\b[áa]udio pt\b/.test(t);
  // "PT-BR" sozinho é ambíguo: com a palavra legenda/sub vira legenda, sem ela vira áudio.
  const audioPt = explicitAudio || dualPt || (ptTag && !subtitleWord && !(dual && OTHER_LANG.test(t)));
  const subPt = (subtitleWord && (ptTag || /\blegendad[oa]s?\b/.test(t))) || /\bpor?t?[ -]?br?[ -]?sub\b/.test(t);
  return { audioPt, subPt };
}

export function detectResolution(title: string): string | undefined {
  const m = /\b(2160p|4k|1080p|720p|480p)\b/i.exec(title);
  return m ? m[1]!.toLowerCase().replace('4k', '2160p') : undefined;
}
