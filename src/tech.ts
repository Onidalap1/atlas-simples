/**
 * Frente AO (👤 01/12): detalhes técnicos para a lista, lidos SÓ do que está escrito no nome do release
 * (título, rótulo, nome do arquivo). Nada é deduzido: sem marca, a linha não aparece.
 * Ideia (não código) vinda do estudo do MeuStreamMux: docs/ESTUDO-MEUSTREAMMUX.md §5.
 */
export interface Tech { audio?: string; video?: string }

const AUDIO_CODEC = String.raw`(?:AAC|AC-?3|E-?AC-?3|EAC3|DDP?\+?|DD\+?|DTS(?:-?HD(?:\.?MA)?|-?X)?|TrueHD|FLAC|OPUS|LPCM)`;
// 2.0 só colado a um codec de áudio ("AAC2.0"); 5.1/7.1/6.1 valem sozinhos. Nunca parte de número maior ("1.51").
const WITH_CODEC = new RegExp(String.raw`(?<![A-Za-z0-9])${AUDIO_CODEC}[ ._-]?([1-7]\.[01])(?![0-9])`, 'i');
const SURROUND = /(?<![0-9.])([567]\.[01])(?![0-9])/;
const ATMOS = /(?<![\p{L}])atmos(?![\p{L}])/iu;

const CODECS: [RegExp, string][] = [
  [/(?<![A-Za-z0-9])(?:x\.?265|h[ .-]?265|hevc)(?![A-Za-z0-9])/i, 'HEVC'],
  [/(?<![A-Za-z0-9])(?:x\.?264|h[ .-]?264|avc)(?![A-Za-z0-9])/i, 'H.264'],
  [/(?<![A-Za-z0-9])av1(?![A-Za-z0-9])/i, 'AV1'],
];
const SOURCES: [RegExp, string][] = [
  [/(?<![A-Za-z0-9])web[ .-]?dl(?![A-Za-z0-9])/i, 'WEB-DL'],
  [/(?<![A-Za-z0-9])web[ .-]?rip(?![A-Za-z0-9])/i, 'WEBRip'],
  [/(?<![A-Za-z0-9])remux(?![A-Za-z0-9])/i, 'BluRay Remux'],
  [/(?<![A-Za-z0-9])(?:blu[ .-]?ray|bd[ .-]?rip|br[ .-]?rip|bdrip)(?![A-Za-z0-9])/i, 'BluRay'],
  [/(?<![A-Za-z0-9])hdtv(?![A-Za-z0-9])/i, 'HDTV'],
  [/(?<![A-Za-z0-9])dvd[ .-]?rip(?![A-Za-z0-9])/i, 'DVDRip'],
];
// Serviço de streaming: sigla em MAIÚSCULAS e só junto de uma origem WEB (evita "MAX"/"CR" soltos).
const SERVICE = /(?<![A-Za-z0-9])(NF|AMZN|DSNP|HMAX|ATVP|PCOK|HULU|CR|MAX)(?![A-Za-z0-9])/;

export function techOf(name: string): Tech {
  const out: Tech = {};
  const ch = WITH_CODEC.exec(name)?.[1] ?? SURROUND.exec(name)?.[1];
  const atmos = ATMOS.test(name);
  const audio = [ch, atmos ? 'Atmos' : ''].filter(Boolean).join(' ');
  if (audio) out.audio = audio;

  const codec = CODECS.find(([re]) => re.test(name))?.[1];
  const hdr: string[] = [];
  if (/(?<![A-Za-z0-9])(?:dolby[ .-]?vision|dovi|dv)(?![A-Za-z0-9])/i.test(name)) hdr.push('Dolby Vision');
  if (/(?<![A-Za-z0-9])hdr10\+(?![A-Za-z0-9])|(?<![A-Za-z0-9])hdr10plus(?![A-Za-z0-9])/i.test(name)) hdr.push('HDR10+');
  else if (/(?<![A-Za-z0-9])hdr(?:10)?(?![A-Za-z0-9+])/i.test(name)) hdr.push('HDR');
  if (!hdr.length && /(?<![A-Za-z0-9])sdr(?![A-Za-z0-9])/i.test(name)) hdr.push('SDR');
  const src = SOURCES.find(([re]) => re.test(name))?.[1];
  const svc = src && /^WEB/.test(src) ? SERVICE.exec(name)?.[1] : undefined;
  const video = [codec, hdr.join(' + '), [svc, src].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
  if (video) out.video = video;
  return out;
}
