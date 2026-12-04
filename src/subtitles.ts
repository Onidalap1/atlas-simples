import { parseId } from './ids.js';
import { metaFetch } from './meta.js';
import { describeFailure } from './failure.js';
import { lookup } from 'node:dns/promises';
import { createSourceNetwork } from './sources/network.js';
import { pickSource, type Signer } from './ai-subtitles.js';
import type { SubtitleContext } from './handler.js';

/**
 * Legendas em português pela rota /subtitles do Stremio (frente J).
 * 👤 13/11: provedor = addon público OpenSubtitles v3 do Stremio (sem chave nem conta). Medido: 200 sem
 * Cloudflare, CORS `*`, .srt já recodificado para UTF-8. Por isso a `url` vai direto do provedor (sem proxy).
 * 👤 13/11: anime entra: `kitsu:<id>:<ep>` vira `tt…:<temporada>:<ep>` pelo meta do Kitsu.
 * Só leitura. Falha vira lista vazia e `legendas:<RÓTULO>` no log (nunca URL nem dado do usuário).
 */
export const SUBTITLES_HOST = 'opensubtitles-v3.strem.io';
const PROVIDER = `https://${SUBTITLES_HOST}`;
const TOTAL_MS = 5000;
const KITSU_MS = 2500;
const HOUR = 60 * 60 * 1000;
const OK_TTL = 6 * HOUR;
const MAX = 20;

export interface Subtitle { id: string; url: string; lang: 'pob' | 'por' }
type Fetcher = typeof fetch;

/** Legendas do provedor: cada uma com id, url e idioma; season/episode e nomes servem para conferir e ordenar. */
interface Raw {
  id?: unknown; url?: unknown; lang?: unknown; m?: unknown;
  subtitleFileName?: unknown; movieReleaseName?: unknown; releaseGroup?: unknown; season?: unknown; episode?: unknown;
}

export interface Extras { videoHash?: string; videoSize?: string; filename?: string }

/** Extras do caminho (`videoHash=…&videoSize=…&filename=…`). Só valores no formato esperado; o resto é ignorado. */
export function parseExtras(raw: string | undefined): Extras {
  if (!raw) return {};
  let p: URLSearchParams;
  try { p = new URLSearchParams(raw); } catch { return {}; }
  const out: Extras = {};
  const hash = p.get('videoHash')?.trim().toLowerCase();
  if (hash && /^[0-9a-f]{16}$/.test(hash)) out.videoHash = hash;
  const size = p.get('videoSize')?.trim();
  if (size && /^\d{1,15}$/.test(size)) out.videoSize = size;
  const name = p.get('filename')?.trim();
  if (name && name.length <= 300) out.filename = name;
  return out;
}

/** pt-BR = `pob` (o Nuvio Android e o NuvioOS leem `pob` como pt-BR); pt genérico/Portugal = `por`. Outro idioma: fora. */
export function ptLang(lang: unknown): Subtitle['lang'] | undefined {
  if (typeof lang !== 'string') return undefined;
  const l = lang.trim().toLowerCase().replace('_', '-');
  if (l === 'pob' || l === 'pt-br' || l === 'ptbr' || l === 'bra') return 'pob';
  if (l === 'por' || l === 'pt' || l === 'pt-pt') return 'por';
  return undefined;
}

const tokens = (s: string) => new Set(s.toLowerCase().replace(/\.(mkv|mp4|avi|srt)$/, '').split(/[^a-z0-9]+/).filter(t => t.length >= 2));
/** Palavras de release que importam para a sincronia (fonte do vídeo e resolução). */
const KIND = /^(bluray|bdrip|brrip|remux|web|webdl|webrip|hdtv|dvdrip|dvdscr|hdrip|amzn|nf|dsnp|hmax|2160p|1080p|720p|480p|x264|x265|h264|h265|hevc|proper|repack|extended)$/;

/** Quanto o nome da legenda se parece com o arquivo do vídeo: grupo do release vale mais que fonte/resolução. */
export function similarity(filename: string | undefined, sub: Raw): number {
  if (!filename) return 0;
  const want = tokens(filename);
  const have = tokens(`${typeof sub.subtitleFileName === 'string' ? sub.subtitleFileName : ''} ${typeof sub.movieReleaseName === 'string' ? sub.movieReleaseName : ''}`);
  let score = 0;
  for (const t of want) if (have.has(t)) score += KIND.test(t) ? 2 : 1;
  const group = typeof sub.releaseGroup === 'string' ? sub.releaseGroup.toLowerCase() : '';
  if (group && want.has(group)) score += 5;
  return score;
}

/** Filtra para PT, tira o que é de outro episódio e ordena: pt-BR antes de pt; dentro, hash do arquivo > nome parecido > ordem do provedor. */
export function pickSubtitles(list: Raw[], want: { season?: number; episode?: number; filename?: string }): Subtitle[] {
  const seen = new Set<string>();
  const rows: { s: Subtitle; hash: boolean; score: number; i: number }[] = [];
  list.forEach((r, i) => {
    const lang = ptLang(r.lang);
    if (!lang || typeof r.url !== 'string' || !/^https:\/\//.test(r.url)) return;
    const id = typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id) : '';
    if (!id || seen.has(id)) return;
    // Série: o provedor diz a temporada/episódio de cada legenda; se disser outro, é de outro episódio.
    const s = Number(r.season), e = Number(r.episode);
    if (want.episode !== undefined && s > 0 && e > 0 && (s !== want.season || e !== want.episode)) return;
    seen.add(id);
    rows.push({ s: { id: `atlas-${id}`, url: r.url, lang }, hash: r.m === 'h', score: similarity(want.filename, r), i });
  });
  rows.sort((a, b) => (a.s.lang === b.s.lang ? 0 : a.s.lang === 'pob' ? -1 : 1)
    || Number(b.hash) - Number(a.hash) || b.score - a.score || a.i - b.i);
  return rows.slice(0, MAX).map(r => r.s);
}

/** Kitsu -> IMDb do episódio (o provedor só conhece IMDb). Sem mapeamento: undefined (lista vazia, sem erro). */
async function kitsuToImdb(kitsuId: string, episode: number | undefined, signal: AbortSignal, f: Fetcher): Promise<{ type: 'movie' | 'series'; id: string; season?: number; episode?: number } | undefined> {
  const res = await f(`https://anime-kitsu.strem.fun/meta/anime/kitsu:${kitsuId}.json`, { signal: AbortSignal.any([signal, AbortSignal.timeout(KITSU_MS)]) });
  if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error('kitsu'), { code: `KITSU_HTTP_${res.status}` }); }
  const meta = ((await res.json()) as { meta?: { imdb_id?: unknown; videos?: { id?: unknown; imdb_id?: unknown; imdbSeason?: unknown; imdbEpisode?: unknown }[] } }).meta;
  const imdbOk = (v: unknown): v is string => typeof v === 'string' && /^tt\d{5,12}$/.test(v);
  const videos = Array.isArray(meta?.videos) ? meta!.videos : [];
  const video = videos.find(v => v.id === `kitsu:${kitsuId}:${episode ?? 1}`);
  if (video && imdbOk(video.imdb_id) && Number(video.imdbSeason) > 0 && Number(video.imdbEpisode) > 0) {
    return { type: 'series', id: video.imdb_id, season: Number(video.imdbSeason), episode: Number(video.imdbEpisode) };
  }
  // Filme de anime (um vídeo só, ou nenhum): o IMDb da obra.
  if (videos.length <= 1 && imdbOk(meta?.imdb_id)) return { type: 'movie', id: meta!.imdb_id };
  return undefined;
}

export interface SubtitlesOptions {
  /** fetch do provedor (padrão: com recuperação de DNS só para o host do provedor). */
  fetch?: Fetcher;
  /** fetch do Kitsu (padrão: o dos metadados). */
  metaFetch?: Fetcher;
  onLog?: (line: string) => void;
  timeoutMs?: number;
  /** Frente AS: assina o link da rota /ia (legenda PT por IA). Sem isso, nada de IA. */
  ai?: Signer;
}

/** Cria o tratador do /subtitles com cache em memória (só respostas boas; falha não é guardada). */
export function createSubtitles(o: SubtitlesOptions = {}) {
  const net = o.fetch ?? createSourceNetwork({ hosts: [SUBTITLES_HOST], systemLookup: host => lookup(host) }).fetch;
  const kitsuFetch = o.metaFetch ?? metaFetch;
  const cache = new Map<string, { list: Raw[]; until: number }>();

  return async function subtitles(type: string, rawId: string, rawExtras?: string, ctx: SubtitleContext = {}): Promise<{ subtitles: Subtitle[] }> {
    const t0 = Date.now();
    const id = parseId(rawId);
    if (!id || !/^(movie|series|anime)$/.test(type)) return { subtitles: [] };
    const extras = parseExtras(rawExtras);
    const label = id.kind === 'kitsu' ? `kitsu:${id.id}${id.episode !== undefined ? `:${id.episode}` : ''}` : `${id.id}${id.season !== undefined ? `:${id.season}:${id.episode}` : ''}`;
    const signal = AbortSignal.timeout(o.timeoutMs ?? TOTAL_MS);
    try {
      const target = id.kind === 'kitsu'
        ? await kitsuToImdb(id.id, id.episode, signal, kitsuFetch)
        : { type: id.season !== undefined ? 'series' as const : 'movie' as const, id: id.id, ...(id.season !== undefined ? { season: id.season, episode: id.episode } : {}) };
      if (!target) { o.onLog?.(`legendas ${label} -> 0 (anime sem IMDb no Kitsu) ${Date.now() - t0}ms`); return { subtitles: [] }; }
      const vid = target.season !== undefined ? `${target.id}:${target.season}:${target.episode}` : target.id;
      // Só hash e tamanho vão ao provedor (é o que ele usa para achar a legenda do arquivo); o nome fica aqui, para ordenar.
      const extra = extras.videoHash && extras.videoSize ? `/videoHash=${extras.videoHash}&videoSize=${extras.videoSize}` : '';
      const key = `${target.type}/${vid}${extra}`;
      let hit = cache.get(key);
      let fromCache = true;
      if (!hit || hit.until < Date.now()) {
        fromCache = false;
        const res = await net(`${PROVIDER}/subtitles/${target.type}/${vid}${extra}.json`, { signal, headers: { Accept: 'application/json', 'User-Agent': 'AtlasSimples/0.1' } });
        if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error('provedor'), { code: res.status === 403 ? 'BLOQUEADO' : `HTTP_${res.status}` }); }
        let body: { subtitles?: unknown };
        try { body = (await res.json()) as { subtitles?: unknown }; } catch { throw Object.assign(new Error('provedor'), { code: 'RESPOSTA_INVALIDA' }); }
        if (!Array.isArray(body.subtitles)) throw Object.assign(new Error('provedor'), { code: 'RESPOSTA_INVALIDA' });
        hit = { list: body.subtitles as Raw[], until: Date.now() + OK_TTL };
        if (cache.size >= 500) cache.delete(cache.keys().next().value!);
        cache.set(key, hit);
      }
      const out = pickSubtitles(hit.list, { ...(target.season !== undefined ? { season: target.season, episode: target.episode } : {}), ...(extras.filename ? { filename: extras.filename } : {}) });
      const pob = out.filter(s => s.lang === 'pob').length;
      // Frente AS (👤 04/12): sem legenda PT e com chave Gemini no link, oferece uma PT-BR traduzida por IA de outra língua.
      let ia = '';
      if (!out.length && ctx.gemini && ctx.base && o.ai) {
        const src = pickSource(hit.list, target.season !== undefined ? { season: target.season, episode: target.episode! } : {}, l => !!ptLang(l));
        if (src) { out.push({ id: `atlas-ia-${src.id}`, url: `${ctx.base}/ia/${o.ai.sign(src)}.srt`, lang: 'pob' }); ia = ` + IA(${src.lang})`; }
      }
      o.onLog?.(`legendas ${label} -> ${pob} pt-BR + ${out.length - pob - (ia ? 1 : 0)} pt${ia}${fromCache ? ' (cache)' : ''}${extras.videoHash ? ' hash' : ''} ${Date.now() - t0}ms`);
      return { subtitles: out };
    } catch (error) {
      o.onLog?.(`legendas:${describeFailure(error)} ${label} ${Date.now() - t0}ms`);
      return { subtitles: [] };
    }
  };
}
