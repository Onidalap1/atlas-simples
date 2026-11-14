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

// Nome do ARQUIVO (dn do magnet): marca explícita de português nele.
const FILE_PT = /\b(?:pt[ -]?br|ptbr|por|portugu[eê]s|portuguese|brazilian|dublad[oa]s?|dublagem|nacional)\b/;
// Idiomas de áudio que não são português nem inglês (o par de um "dual" que não é PT).
const FILE_OTHER = /\b(?:jap|jpn|kor|spa|esp|lat|fre|fra|ger|ita|rus|chi|hin|tam|tel|japanese|korean|spanish|latino|castellano|french|german|italian|russian|chinese|hindi|tamil|telugu|espanhol|japon[eê]s|franc[eê]s|alem[aã]o|italiano)\b/;
const FILE_ENG = /\b(?:eng|english|ingl[eê]s)\b/;
// Grupos que publicam só o áudio original do filme (YTS/YIFY): português só em filme nacional.
const ORIGINAL_ONLY = /\b(?:yts|yify)\b/;
// O nome da obra vem antes do ano/temporada/resolução: "Johnny English 2003" não diz idioma nenhum.
const NAME_END = /\b(?:(?:19|20)\d{2}|s\d{1,2}(?:e\d{1,3})?|\d{3,4}p|4k)\b/;

/**
 * O nome do arquivo NEGA o áudio português que o post/rótulo prometia? (frente R: post "Dual Áudio" do
 * Comando com arquivos YTS e ENG.LATINO.) Marca PT explícita no arquivo sempre vale (nunca nega).
 * Nega quando o arquivo lista idiomas sem português (LATINO, SPA, HINDI…; inglês só sem "dual", porque
 * em fonte brasileira "DUAL.ENG" é PT + inglês) ou é de grupo só com o áudio original (YTS/YIFY), salvo
 * "Nacional" no contexto (post/rótulo: filme brasileiro, o original é português). Sem marca, não nega.
 */
export function fileDeniesPt(file: string, context = ''): boolean {
  const t = file.toLowerCase().replace(/[._()[\]]+/g, ' ');
  if (FILE_PT.test(t)) return false;
  const at = t.search(NAME_END);
  const tail = at > 0 ? t.slice(at) : t;
  const dual = /\bdual\b/.test(tail);
  if (FILE_OTHER.test(tail) || (!dual && FILE_ENG.test(tail))) return true;
  return ORIGINAL_ONLY.test(t) && !/\bnacional\b/i.test(context);
}

export function detectResolution(title: string): string | undefined {
  const m = /\b(2160p|4k|1080p|720p|480p)\b/i.exec(title);
  return m ? m[1]!.toLowerCase().replace('4k', '2160p') : undefined;
}
