import type { Candidate } from './types.js';
import type { AccountTorrent } from './torbox.js';
import { techOf } from './tech.js';
import { otherAudioLabel } from './language.js';
import type { YtFound } from './youtube.js';

const size = (b?: number) => (b ? `${(b / 1024 ** 3).toFixed(1)} GB` : '');

export type CacheMark = 'cached' | 'missing-episode' | 'uncached';
const MARKS: Record<CacheMark, string> = {
  cached: '⚡ Em cache no TorBox',
  'missing-episode': '⚠️ TorBox: sem o episódio neste pacote',
  uncached: '⏳ TorBox: fora do cache',
};

/**
 * Frente Y (👤 14/11 "aviso na lista"): o ⏳ diz em que pé está o download na conta, porque o Nuvio não mostra o texto
 * de um 503 e um vídeo de aviso marcava o episódio como assistido. Só leitura (mylist). Sem nota = linha padrão do ⏳.
 */
export function accountNote(item: AccountTorrent | undefined, prepare: boolean, fullWith?: number): string | undefined {
  if (!item || item.state === 'expired' || item.state === 'incomplete' || item.ready) {
    if (prepare && fullWith !== undefined) return `⏳ Fila cheia (${fullWith} baixando no TorBox) · espere um terminar ou escolha ⚡`;
    return prepare ? '⏳ Fora do cache · abrir manda o TorBox baixar' : undefined;
  }
  if (item.state && /stalled|no seeds|no peers/i.test(item.state)) return '⏳ TorBox: sem seeders por enquanto (pode não baixar)';
  if (item.state && /^downloading$/i.test(item.state) && item.progress !== undefined) {
    const pct = Math.floor(item.progress * 100);
    const min = item.etaS ? Math.max(1, Math.round(item.etaS / 60)) : undefined;
    return `⏳ Baixando no TorBox ${pct}%${min ? ` · volte em ~${min} min` : ''}`;
  }
  return '⏳ TorBox preparando · volte em alguns minutos';
}

/**
 * Frente AS: vídeo oficial do YouTube. Só `ytId` (o cliente toca: Android no app, tvOS pelo app do YouTube);
 * sem `url`, `infoHash` nem `externalUrl` (no fork bobsupra o `externalUrl` iria para o player e não tocaria).
 * Idioma pelo título do vídeo: áudio PT só com marca explícita ("Dublado", "PT DUB").
 */
export function toYouTubeStream(v: YtFound, opts: { aiSubtitles?: boolean } = {}) {
  const idioma = v.language === 'audio' ? '🇧🇷 Áudio PT'
    : v.language === 'sub' ? '💬 Legenda PT'
    : opts.aiSubtitles ? '💬 Sem legenda PT oficial · escolha "Português" nas legendas do Atlas (tradução por IA)'
    : '💬 Sem legenda PT oficial';
  const min = v.seconds ? `${Math.round(v.seconds / 60)} min` : '';
  return {
    name: 'Atlas\n▶ YouTube',
    title: [v.title, idioma, [`▶ YouTube oficial · ${v.channel.name}`, min].filter(Boolean).join(' · ')].join('\n'),
    ytId: v.id,
    behaviorHints: { bingeGroup: `atlas-yt-${v.channelId}` },
  };
}

/**
 * TESTE (17/12, `ATLAS_TESTE_MARCA_NEUTRA=1`): a TV do usuário (Nuvio) só mostrou o ⚡ e sumiu com os ⏳, inclusive o dublado.
 * Com a variável, o item fora do cache sai sem o "⏳" e sem a palavra "cache", para ver se o app filtra por esse texto.
 * Desligado por padrão; não muda o comportamento normal.
 */
function cacheLine(play?: { cache?: CacheMark; note?: string }): string {
  const text = play?.note && play.cache === 'uncached' ? play.note : play?.cache ? MARKS[play.cache] : '';
  if (process.env.ATLAS_TESTE_MARCA_NEUTRA !== '1' || play?.cache !== 'uncached') return text;
  return text.replace(/⏳\s*/g, '').replace(/fora do cache/gi, 'baixa ao abrir').replace(/cache/gi, 'TorBox').trim();
}


/**
 * Formato Stremio. Sem `play`: stream de torrent (o cliente resolve pelo infoHash).
 * Com `play`: url http do próprio addon (/play/<token>), sem infoHash, e o addon resolve o episódio.
 */
export function toStream(c: Candidate, play?: { url: string; cache?: CacheMark; note?: string }, extra?: { ptSubs?: boolean }) {
  const tech = techOf([c.title, c.detail, c.file].filter(Boolean).join(' '));
  // Frente AV: recuo sem PT, rótulo honesto (nunca 🇧🇷); a legenda PT, se houver, vem pela rota /subtitles.
  // 👤 04/12: "Legenda PT (AtlasSubs)" = há legenda PT no menu de legendas, vinda da rota /subtitles do Atlas.
  const lingua = c.noPt ? `🌐 Sem PT · ${otherAudioLabel([c.title, c.detail].filter(Boolean).join(' '))}${extra?.ptSubs ? ' · 💬 Legenda PT (AtlasSubs)' : ''}`
    // Frente AW: vídeo do Telegram sem marca de dublagem no nome é legendado (legenda queimada da fansub).
    : (c.audioPt ? '🇧🇷 Áudio PT' : c.source === 'telegram' ? '💬 Legendado (Telegram)' : '💬 Legenda PT') + (c.ptFromPage ? ' (MediaInfo)' : '');
  const idioma = lingua + (tech.audio ? ` · 🔊 ${tech.audio}` : '');
  const pacote = c.pack ? '📦 Pacote da temporada' : '';
  const detalhes = [pacote, c.resolution, size(c.sizeBytes), c.seeders !== undefined ? `👥 ${c.seeders}` : '', c.source === 'telegram' && !c.audioPt ? '' : c.source].filter(Boolean).join(' · ');
  return {
    name: `Atlas\n${c.resolution ?? ''}`.trim(),
    title: [c.title, c.detail && c.detail !== c.title ? `📄 ${c.detail}` : '', idioma, tech.video ? `🎬 ${tech.video}` : '', detalhes, cacheLine(play)].filter(Boolean).join('\n'),
    ...(play ? { url: play.url } : { infoHash: c.hash, sources: [`dht:${c.hash}`] }),
    behaviorHints: { bingeGroup: `atlas-${c.resolution ?? 'x'}-${c.noPt ? 'sem-pt' : c.audioPt ? 'dub' : 'leg'}` },
  };
}
