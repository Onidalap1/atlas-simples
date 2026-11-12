import type { Stream } from './types.js';

export interface StremioStream {
  name: string;
  title: string;
  url?: string;
  behaviorHints?: Record<string, unknown>;
  [k: string]: unknown;
}

const fmtSize = (b?: number): string | undefined =>
  b === undefined ? undefined : b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${(b / 1024 ** 2).toFixed(0)} MB`;

/** Converte nosso Stream no objeto que o Stremio espera. */
export function toStremioStream(s: Stream): StremioStream {
  const hints = s.extra?.behaviorHints;
  const originalName = typeof s.extra?.name === 'string' && s.extra.name.trim() ? s.extra.name : undefined;
  const originalTitle = [s.extra?.title, s.extra?.description].find((v): v is string => typeof v === 'string' && !!v.trim());
  const evidenceNames={'page-label':'página','message-label':'mensagem','release-label':'nome da versão','filename':'arquivo','provider-field':'dados da fonte'};
  const evidence=s.classification?.evidence.length?'Indicação: '+[...new Set(s.classification.evidence.map(e=>evidenceNames[e.source]))].join(' / '):undefined;
  const conflict=s.classification?.audioConflict?'Áudio: informações conflitantes':undefined;
  const category=s.classification?.category;const categoryLine=category&&['anime','kdrama','cdrama','asian-drama'].includes(category)?'Categoria indicada: '+({anime:'anime',kdrama:'dorama coreano',cdrama:'dorama chinês','asian-drama':'dorama asiático'}[category as 'anime'|'kdrama'|'cdrama'|'asian-drama']):undefined;
  if (s.display) {
    const d = s.display;
    const status = d.delivery==='http' ? 'HTTP' : d.torbox === 'instant' ? 'TB Instant' : d.torbox === 'prepare' ? 'TB preparar' : d.torbox === 'unknown' ? 'TB a verificar' : 'P2P';
    const languageNames: Record<string, string> = { Portuguese: 'Português', 'Portuguese (Brazil)': 'PT-BR', 'Portuguese (Portugal)': 'PT-PT', English: 'Inglês', Spanish: 'Espanhol' };
    const dual = /\bdual[ ._-]*(?:[áa]udio)?\b/i.test([d.release, d.context].join(' '));
    const audioLanguages = [...new Set(s.languages ?? [])].filter(l => l !== 'Portuguese' || !s.languages?.some(v => v.startsWith('Portuguese (')));
    const audioLine=[...audioLanguages.map(l => languageNames[l] ?? l), dual ? 'Dual Áudio' : undefined].filter(Boolean).join(' / ');
    const confirmation=d.audioConfirmation&&audioLanguages.includes(d.audioConfirmation.language)?d.audioConfirmation:undefined;
    const badge = confirmation ? `${languageNames[confirmation.language]??confirmation.language} confirmado`
      : audioLanguages.includes('Portuguese (Brazil)') ? 'PT-BR indicado'
      : audioLanguages.includes('Portuguese') ? 'Português indicado'
      : audioLanguages.includes('Portuguese (Portugal)') ? 'PT-PT indicado' : undefined;
    const title = [conflict??(confirmation?'Áudio confirmado por reprodução: '+(languageNames[confirmation.language]??confirmation.language):audioLine ? 'Áudio indicado: '+audioLine : 'Áudio: não informado'), d.release, d.filename && d.filename !== d.release ? d.filename : undefined,
      [s.seeders !== undefined ? `👤 ${s.seeders}` : undefined, s.sizeBytes !== undefined ? `${d.filename?'💾':'Torrent:'} ${fmtSize(s.sizeBytes)}` : undefined, `⚙️ ${(s.provenance||[s.provider]).join(', ')}`].filter(Boolean).join('  '),
      s.subtitleLanguages?.length ? 'Legendas indicadas: '+s.subtitleLanguages.join(', ') : undefined,
      s.classification?.subtitleMode==='burned-in'?'Legenda gravada na imagem indicada pela fonte':undefined,
      categoryLine,
      evidence,
      d.episode,
      d.torbox === 'prepare' || d.torbox === 'unknown' && d.allowPreparation ? 'Precisa baixar no TorBox antes de assistir. Selecionar pode iniciar a preparação; depois, refaça a busca. O player não retoma automaticamente.' : undefined,
    ].filter(Boolean).join('\n');
    return { ...(s.extra ?? {}), name: `${s.resolution ?? 'Qualidade não informada'} ${status}${badge ? ' · '+badge : ''}`, title,
      ...(s.url ? { url: s.url } : {}), behaviorHints: {
        bingeGroup: `${s.provider}-${s.resolution ?? 'unknown'}`,
        ...(hints && typeof hints === 'object' && !Array.isArray(hints) ? hints : {}),
        ...(d.filename ? { filename: d.filename } : {}),
        ...(d.filename && s.sizeBytes !== undefined ? { videoSize: s.sizeBytes } : {}),
      } };
  }
  const lines = [
    s.name,
    [s.quality, s.codec, ...(s.visuals ?? []), ...(s.audio ?? [])].filter(Boolean).join(' · '),
    [fmtSize(s.sizeBytes), s.seeders !== undefined ? `👤 ${s.seeders}` : undefined, s.provider]
      .filter(Boolean)
      .join(' · '),
    s.languages?.length ? s.languages.join(', ') : undefined,
  ].filter((l): l is string => !!l);
  return {
    ...(s.extra ?? {}),
    name: originalName ?? `${s.provider}\n${s.resolution ?? 'unknown'}`,
    title: [s.classification?(conflict??(s.languages?.length?'Áudio indicado: '+s.languages.map(l=>l==='Portuguese (Brazil)'?'PT-BR':l==='Portuguese'?'Português':l).join(' / '):'Áudio: não informado')):undefined,s.classification&&s.subtitleLanguages?.length?'Legendas indicadas: '+s.subtitleLanguages.join(', '):undefined,categoryLine,evidence,originalTitle ?? lines.join('\n')].filter(Boolean).join('\n'),
    ...(s.url ? { url: s.url } : {}),
    behaviorHints: {
      bingeGroup: `${s.provider}-${s.resolution ?? 'unknown'}`,
      ...(hints && typeof hints === 'object' && !Array.isArray(hints) ? hints : {}),
    },
  };
}
