/** Escolha do arquivo do episódio dentro de um torrent. Pura: sem rede, sem palpite. */

export interface FileEntry { id?: number; name: string; size?: number; zipped?: boolean }
export interface Want {
  type: 'movie' | 'series' | 'anime';
  season?: number;
  episode?: number;
  /** O release inteiro é deste episódio (não é pacote): libera o fallback de nome. */
  exactRelease?: boolean;
}

const VIDEO = /\.(?:mkv|mp4|m4v|avi|mov|ts|m2ts|webm|wmv|rmvb)$/i;
const JUNK = /(?:^|[^a-z0-9])(?:sample|trailer|extras?|featurettes?)(?:[^a-z0-9]|$)/i;
// S02E03, S2E3, S02.E03, S02E03-E04, S02E03E04, S02E03-04, T02E03 (temporada)  /  2x03
const SXE = /(?<![a-z0-9])[st](\d{1,2})[ ._-]?e(\d{1,3})(?:(?:-|-?e)(\d{1,3}))?(?!\d)/i;
const NXN = /(?<![a-z0-9])(\d{1,2})x(\d{2,3})(?!\d)/i;
// anime: "Nome - 04 [1080p]" e "Nome E04" / "EP04"
const DASH = /\s-\s(\d{1,4})(?:v\d)?(?![\w])/;
const EP = /(?<![a-z0-9])e(?:p)?\s?(\d{1,4})(?![a-z0-9])/i;

// Pacote brasileiro: pasta "Breaking Bad 2 Temporada" / "Temporada 2" / "Season 02" + arquivo "3 - Título.mp4".
const FOLDER_SEASON = [/(?<![a-z0-9])(\d{1,2})\s*(?:[ªaº]\s*)?temporada(?![a-z])/i, /(?<![a-z])(?:temporada|season)\s*(\d{1,2})(?!\d)/i, /(?<![a-z0-9])s(\d{1,2})(?![a-z0-9])/i];
const LEADING_NUMBER = /^(\d{1,3})\s*(?:-|\.)\s/;

interface Mark { season?: number; from: number; to: number }

/** "pasta com temporada / N - Título.ext": só vale quando a pasta diz a temporada. */
function folderEpisode(name: string): Mark | undefined {
  const parts = name.split(/[\\/]/);
  const leaf = parts.pop() ?? '';
  const n = LEADING_NUMBER.exec(leaf);
  if (!n) return undefined;
  for (const dir of parts.reverse()) {
    for (const re of FOLDER_SEASON) {
      const m = re.exec(dir);
      if (m) return { season: +m[1]!, from: +n[1]!, to: +n[1]! };
    }
  }
  return undefined;
}

/** Marca de episódio no nome (só o último pedaço do caminho). `loose` liga os formatos de anime. */
export function episodeInName(name: string, loose = false): Mark | undefined {
  const leaf = name.split(/[\\/]/).pop() ?? name;
  const sxe = SXE.exec(leaf);
  if (sxe) {
    const from = +sxe[2]!;
    return { season: +sxe[1]!, from, to: Math.max(from, sxe[3] ? +sxe[3] : from) };
  }
  const nxn = NXN.exec(leaf);
  if (nxn) return { season: +nxn[1]!, from: +nxn[2]!, to: +nxn[2]! };
  if (loose) {
    const m = DASH.exec(leaf) ?? EP.exec(leaf);
    if (m) return { from: +m[1]!, to: +m[1]! };
  }
  return undefined;
}

/**
 * Devolve o arquivo certo ou `undefined`. Nunca "o maior por palpite" num episódio:
 * 1) marca de episódio no nome (duas versões do mesmo episódio: a maior);
 * 2) fallback de nome: arquivo único sem marca, quando o release é do episódio exato;
 * 3) filme: um vídeo só, ou um que tenha pelo menos o dobro do segundo.
 */
export function pickFile<T extends FileEntry>(files: T[], want: Want): T | undefined {
  const videos = files.filter(f => !f.zipped && VIDEO.test(f.name) && !JUNK.test(f.name));
  if (!videos.length) return undefined;
  const bySize = (a: T, b: T) => (b.size ?? 0) - (a.size ?? 0);

  if (want.type === 'movie' || want.episode === undefined) {
    const [first, second] = [...videos].sort(bySize);
    if (!second) return first;
    return (first!.size ?? 0) > 0 && (first!.size ?? 0) >= 2 * (second.size ?? 0) ? first : undefined;
  }

  const loose = want.type === 'anime';
  const episode = want.episode;
  const hits = videos.flatMap(file => {
    const m = episodeInName(file.name, loose) ?? (want.season !== undefined ? folderEpisode(file.name) : undefined);
    const ok = m && (want.season === undefined || m.season === want.season) && episode >= m.from && episode <= m.to;
    return ok ? [{ file, season: m.season }] : [];
  });
  if (hits.length) {
    if (new Set(hits.map(h => h.season)).size > 1) return undefined; // anime com temporadas misturadas: ambíguo
    return hits.map(h => h.file).sort(bySize)[0];
  }

  const only = videos.length === 1 ? videos[0] : undefined;
  if (want.exactRelease && only && !episodeInName(only.name, loose)) return only;
  return undefined;
}
