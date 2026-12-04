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

// Frente X — rótulos de idioma que a página do post escreve ("Idioma: Português | Inglês  Legenda: Português").
const STOP = String.raw`(?:Idioma|Idiomas|[ÁA]udio|Legendas?|Language|Subtitles?|Formato|Qualidade|Tamanho|Dura[çc][ãa]o|Servidor|Sinopse|G[êe]nero|IMDb|Lan[çc]amento)`;
const AUDIO_LABEL = new RegExp(String.raw`(?<![\p{L}])(?<!Dual )(?<!Qualidade d[eo] )(?<!Qualidade )(?:Idiomas?|[ÁA]udio|Language)\s*:\s*(.{1,300}?)(?=\s+${STOP}\s*:|$)`, 'giu');
const SUB_LABEL = new RegExp(String.raw`(?<![\p{L}])(?:Legendas?|Subtitles?)\s*:\s*(.{1,600}?)(?=\s+${STOP}\s*:|$)`, 'giu');
// Cartão da RedeTorrents: "Idioma / Áudio  Inglês / Português  Formato do Arquivo ..." (sem dois-pontos).
const CARD_LABEL = /(?<![\p{L}])Idioma\s*\/\s*[ÁA]udio\s+(.{1,60}?)(?=\s+(?:Formato|Qualidade|Resolu|Tamanho|Servidor|Canais)|$)/giu;
export const PT_WORD = /portugu[eê]s|portuguese|pt[ -]?br|brasileir/i;
export const OTHER_WORD = /ingl[eê]s|english|japon[eê]s|japanese|espanhol|spanish|latino|coreano|korean|franc[eê]s|french|alem[ãa]o|german|italiano|italian|russo|russian|chin[eê]s|chinese|hindi|tailand[eê]s|turco/i;

/**
 * Lê só rótulos de idioma do texto da página (já sem etiquetas HTML): `audioPt` se o áudio lista português,
 * `audioOther` se lista idioma(s) e nenhum é português, `subPt` se a legenda lista português.
 * Sem rótulo reconhecível → `{}`. Palavra solta na sinopse não conta; "Legenda: S/L" não é legenda.
 */
export function pageLanguage(text: string): { audioPt?: boolean; audioOther?: boolean; subPt?: boolean } {
  const t = text.replace(/\s+/g, ' ');
  const out: { audioPt?: boolean; audioOther?: boolean; subPt?: boolean } = {};
  const audio = [...t.matchAll(AUDIO_LABEL), ...t.matchAll(CARD_LABEL)].map(m => m[1]!);
  if (audio.some(v => PT_WORD.test(v))) out.audioPt = true;
  else if (audio.some(v => OTHER_WORD.test(v))) out.audioOther = true;
  if ([...t.matchAll(SUB_LABEL)].some(m => PT_WORD.test(m[1]!))) out.subPt = true;
  return out;
}

/** Gravação de cinema (CAM, TS, telesync, telecine): não conta como "tem PT" no recuo sem PT (👤 04/12, frente AV). */
export function isCamRip(name: string): boolean {
  return /\b(?:cam|camrip|hdcam|hd ?cam|ts|hdts|hd ?ts|tsrip|telesync|tele ?sync|pdvd|predvd|tc|hdtc|telecine)\b/i.test(name.replace(/[._-]+/g, ' '));
}

/**
 * Rótulo do áudio de um release sem PT, só pelo que o nome diz (frente AV). Sem marca: "áudio original".
 * "MULTi" não prova português (regra do produto), mas pode ter: diz só "MULTi".
 */
export function otherAudioLabel(name: string): string {
  const t = name.replace(/[._]+/g, ' ');
  const langs: string[] = [];
  const add = (re: RegExp, l: string) => { if (re.test(t) && !langs.includes(l)) langs.push(l); };
  add(/\b(?:VFF|VFQ|VFI|VF2|TRUEFRENCH|FRENCH|VOSTFR)\b/i, 'FR');
  add(/\b(?:English|ENG)\b/i, 'EN');
  add(/\b(?:Spanish|Castellano|Latino|ESP|SPA)\b/i, 'ES');
  add(/\b(?:German|GER)\b/i, 'DE');
  add(/\b(?:Italian|ITA)\b/i, 'IT');
  add(/\b(?:Japanese|JPN|JAP)\b/i, 'JA');
  add(/\b(?:Korean|KOR)\b/i, 'KO');
  add(/\b(?:Hindi|HIN)\b/i, 'HI');
  add(/\b(?:Russian|RUS)\b/i, 'RU');
  const multi = /\bMULTi\b/i.test(t);
  // NORDiC é o grupo de legendas/trilhas nórdicas da cena, não prova o áudio: só o nome.
  const nordic = /\bNORDiC\b/i.test(t) ? 'NORDiC' : '';
  if (!langs.length) return multi ? 'MULTi' : nordic || 'áudio original';
  return `áudio ${langs.join('+')}${multi ? ' (MULTi)' : ''}`;
}

/** Dublagem em outra língua sem MULTi (o "MULTi" da cena traz a versão original junto): fica por último no recuo. */
export function foreignDubOnly(name: string): boolean {
  const t = name.replace(/[._]+/g, ' ');
  return !/\bMULTi\b/i.test(t) && /\b(?:VFF|VFQ|VFI|TRUEFRENCH|FRENCH|Castellano|Latino|SPANISH|GERMAN|ITALIAN|iTALiAN|RUSSIAN|HINDI)\b/i.test(t);
}
