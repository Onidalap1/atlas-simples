import { describeFailure } from './failure.js';
import type { Query } from './types.js';

/**
 * Frente AS (👤 04/12 "Sim, implementa"): episódio completo publicado por canal OFICIAL no YouTube.
 * O addon só acha o vídeo (página pública de resultados, sem chave) e devolve `ytId`; quem toca é o cliente
 * (estudo: docs/ESTUDO-YOUTUBE-OFICIAL-AS.md §1). Nada é baixado, nada é contornado.
 *
 * Regras medidas (§2 e §4b do estudo):
 * - canal só por id, numa lista fixa (`OFFICIAL`): o selo "verificado" aprovou canal de reaction;
 * - um episódio só no título (intervalo, prévia, resumo, reaction ficam de fora) e duração de 15 min a 2 h;
 * - a página alterna dois formatos (`videoRenderer` e `lockupViewModel`): os dois são lidos;
 * - da VM (Google Cloud) a 6ª busca seguida cai em `google.com/sorry`: no máximo 1 busca a cada 10 s no addon
 *   inteiro, e ao ver o bloqueio o YouTube fica desligado por 15 min (sem repetir, sem contornar);
 * - a página `/watch` não é lida: a VM está nos EUA e vê "indisponível" o que toca no Brasil.
 */

/** Idioma do canal: `pt` publica para o Brasil (o título diz se é dublado ou legendado). */
export interface Channel { name: string; pt?: true }
export const OFFICIAL: Record<string, Channel> = {
  'UCUhpu5MJQ_bjPkXO00jyxsw': { name: 'iQIYI' },
  'UC0HGAvtBGdvD9fKG_hH-uqA': { name: 'iQIYI Philippines' },
  'UCgWD0gHPDM_lCf0PSYDnTIg': { name: 'iQIYI TW' },
  'UCvNzI_xPIHhB3Vfstj4PMWw': { name: '爱奇艺华语剧场' },
  'UCQe8YEJaNoqWQCiw0p6XjXg': { name: 'iQIYI Animation' },
  'UCWLVZijmLOoNaxwEu1_m9Mw': { name: 'iQIYI Portuguese', pt: true },
  'UCiu3bj4rR8KOYcUA4KNkOAA': { name: 'WeTV English' },
  'UCQatgKoA7lylp_UzvsLCgcw': { name: '腾讯视频' },
  'UCRABdhiBHX4Bie-jfPCd2pg': { name: '腾讯视频 古装剧场' },
  'UCkL4o7ICEGyo047Zohhf7FA': { name: 'WeTV Portuguese', pt: true },
  'UCI70JGG0hJS306Q-hGWfB7Q': { name: 'YOUKU English' },
  'UCzWUqYV4pst04ekfnJq0AOQ': { name: 'YOUKU ROMANCE' },
  'UCDM0sqD_9Ri2I-8GHv3A2SA': { name: 'MangoTV Portuguese', pt: true },
  'UCAMrnDQlsPnrScHun5PgrXw': { name: 'Huace TV' },
  'UCcLEMsxL1UYqz_CI8Y6Wrvg': { name: 'Huace Croton TV English' },
  'UCtQXuz6TyNYEbm2RPMj6qtg': { name: 'Huace Croton TV Português', pt: true },
  'UC6pGDc4bFGD1_36IKv3FnYg': { name: 'Crunchyroll' },
  'UCVc-JLY3Db6-O48y7TS4N7Q': { name: 'Crunchyroll Brasil', pt: true },
  'UCeFzTMpr7ik6oU5MT_YAYzg': { name: 'HIDIVE' },
};

export interface YtVideo { id: string; title: string; channelId?: string; seconds?: number }

const ID = /^[A-Za-z0-9_-]{11}$/;
const secondsOf = (s: unknown) => typeof s === 'string' && /^\d{1,2}(:\d{2}){1,2}$/.test(s.trim()) ? s.trim().split(':').reduce((a, b) => a * 60 + Number(b), 0) : undefined;
const textOf = (t: unknown): string => {
  if (!t || typeof t !== 'object') return '';
  const o = t as { simpleText?: unknown; runs?: { text?: unknown }[]; content?: unknown };
  if (typeof o.simpleText === 'string') return o.simpleText;
  if (typeof o.content === 'string') return o.content;
  return Array.isArray(o.runs) ? o.runs.map(r => (typeof r.text === 'string' ? r.text : '')).join('') : '';
};

/** O JSON que começa em `marker` (contando chaves, respeitando strings). Não usa eval. */
export function jsonAfter(html: string, marker: string): unknown {
  const i = html.indexOf(marker);
  if (i < 0) return undefined;
  const s = html.indexOf('{', i);
  if (s < 0) return undefined;
  let depth = 0, str = false, esc = false;
  for (let j = s; j < html.length; j++) {
    const c = html[j];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(s, j + 1)); } catch { return undefined; } }
  }
  return undefined;
}

function* walk(o: unknown, key: string, depth = 0): Generator<Record<string, unknown>> {
  if (!o || typeof o !== 'object' || depth > 40) return;
  const v = (o as Record<string, unknown>)[key];
  if (v && typeof v === 'object') yield v as Record<string, unknown>;
  for (const x of Object.values(o as Record<string, unknown>)) if (x && typeof x === 'object') yield* walk(x, key, depth + 1);
}

/** Vídeos da página de resultados, nos dois formatos que o YouTube alterna. `undefined` = página sem `ytInitialData`. */
export function parseResults(html: string): YtVideo[] | undefined {
  const data = jsonAfter(html, 'ytInitialData = ');
  if (!data) return undefined;
  const out: YtVideo[] = [];
  const seen = new Set<string>();
  const add = (v: YtVideo) => { if (ID.test(v.id) && !seen.has(v.id)) { seen.add(v.id); out.push(v); } };
  for (const v of walk(data, 'videoRenderer')) {
    const owner = v.ownerText as { runs?: { navigationEndpoint?: { browseEndpoint?: { browseId?: unknown } } }[] } | undefined;
    const ch = owner?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;
    const sec = secondsOf(textOf(v.lengthText));
    add({ id: String(v.videoId ?? ''), title: textOf(v.title), ...(typeof ch === 'string' ? { channelId: ch } : {}), ...(sec !== undefined ? { seconds: sec } : {}) });
  }
  for (const l of walk(data, 'lockupViewModel')) {
    if (l.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') continue;
    const meta = (l.metadata as { lockupMetadataViewModel?: Record<string, unknown> } | undefined)?.lockupMetadataViewModel;
    const json = JSON.stringify(meta ?? {});
    const ch = /"browseId":"(UC[\w-]{22})"/.exec(json)?.[1];
    const badge = /"thumbnailBadgeViewModel":\{"text":"([0-9:]+)"/.exec(JSON.stringify(l.contentImage ?? {}))?.[1];
    const sec = secondsOf(badge);
    add({ id: String(l.contentId ?? ''), title: textOf(meta?.title), ...(ch ? { channelId: ch } : {}), ...(sec !== undefined ? { seconds: sec } : {}) });
  }
  return out;
}

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Resumo, prévia, trecho, reação, coletânea: não é o episódio. */
const NOT_EPISODE = /\b(preview|trailer|teaser|highlights?|clip|recap|reaction|react|explained|sp(?:ec|ce)ial edition|behind the scenes|bts|making of|collection|compilation|shorts?)\b|精華|精华|预告|預告|花絮|cut\b|\bmv\b/i;
/** Um número de episódio: "EP01", "EP.1", "Episode 1", "Episódio 01", "Capítulo 10", "第1集". Intervalo fica de fora. */
const EP = /(?:\bep(?:isode|is[oó]dio)?\.?\s*|\bepis[oó]dio\s*|\bcap[ií]tulo\s*|第\s*)0*(\d{1,4})(?!\s*[-~–]\s*\d)(?!\d)/giu;

export function episodeOf(title: string): number | undefined {
  const nums = new Set<number>();
  for (const m of title.matchAll(EP)) nums.add(Number(m[1]));
  if (/\b(?:ep(?:isode)?|epis[oó]dio|cap[ií]tulo)s?\.?\s*\d{1,4}\s*[-~–]\s*\d{1,4}/iu.test(title)) return undefined; // "EP15-16", "Episódio 01-10"
  return nums.size === 1 ? [...nums][0] : undefined;
}

/** Temporada escrita no título ("Season 2", "2ª Temporada", "S2"); sem nada = undefined. */
export function seasonOf(title: string): number | undefined {
  const m = /\bseason\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:ª|a|º)?\s*temporada\b|\btemporada\s*(\d{1,2})\b|\bS(\d{1,2})(?=\s|E\d|\b)/i.exec(title);
  const n = m ? Number(m[1] ?? m[2] ?? m[3] ?? m[4]) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export type YtLanguage = 'audio' | 'sub' | 'none';
/** Idioma pelo TÍTULO (regra do produto: áudio PT só com marca explícita). Canal PT sem marca = legenda PT na imagem. */
export function languageOf(title: string, channel: Channel): YtLanguage {
  if (/\bdublad[oa]s?\b|\bdub(?:bed)?\b[^|]{0,12}\b(?:pt|portugu[eê]s|br)\b|\b(?:pt|portugu[eê]s|pt-br)\b[^|]{0,6}\bdub(?:bed)?\b|portuguese dub/iu.test(title)) return 'audio';
  if (/\blegendad[oa]\b[^|]{0,8}\b(?:pt|pt-br|portugu[eê]s)\b|\[pt-br\]|【pt-br】|legenda(?:s)? em portugu[eê]s/iu.test(title)) return 'sub';
  if (channel.pt && /\blegendad[oa]\b|\bcompleto\b|\bepis[oó]dio\b|\bcap[ií]tulo\b/iu.test(title)) return 'sub';
  return 'none';
}

export interface YtFound extends YtVideo { channel: Channel; language: YtLanguage }

/** Nomes da obra que valem para casar (título, títulos PT do TMDB e apelidos), dobrados. */
export function namesOf(q: Query): string[] {
  const all = [q.title, ...(q.altTitles ?? []), ...(q.aliases ?? [])].map(fold).filter(n => n.length >= 4);
  return [...new Set(all)];
}

/** O vídeo é o episódio pedido, num canal oficial? */
export function matchVideo(v: YtVideo, q: Pick<Query, 'season' | 'episode'>, names: string[]): YtFound | undefined {
  const channel = v.channelId ? OFFICIAL[v.channelId] : undefined;
  if (!channel || q.episode === undefined) return undefined;
  if (v.seconds === undefined || v.seconds < 15 * 60 || v.seconds > 2 * 3600) return undefined;
  if (NOT_EPISODE.test(v.title)) return undefined;
  const t = ` ${fold(v.title)} `;
  if (!names.some(n => t.includes(` ${n} `))) return undefined;
  if (episodeOf(v.title) !== q.episode) return undefined;
  const s = seasonOf(v.title);
  // Sem temporada no título só vale para a 1ª temporada; com temporada, tem de bater.
  if (s !== undefined ? s !== (q.season ?? 1) : (q.season ?? 1) !== 1) return undefined;
  return { ...v, channel, language: languageOf(v.title, channel) };
}

const RANK: Record<YtLanguage, number> = { audio: 0, sub: 1, none: 2 };
/** Melhor vídeo por canal: áudio PT > legenda PT > sem PT; no máximo 3 (um por canal). */
export function pickVideos(found: YtFound[]): YtFound[] {
  const byChannel = new Map<string, YtFound>();
  for (const f of found) {
    const prev = byChannel.get(f.channelId!);
    if (!prev || RANK[f.language] < RANK[prev.language]) byChannel.set(f.channelId!, f);
  }
  return [...byChannel.values()].sort((a, b) => RANK[a.language] - RANK[b.language]).slice(0, 3);
}

/**
 * Uma consulta por episódio (a fila é de 1 busca a cada 10 s): "EP01" acha os canais internacionais e "Episódio 01"
 * os brasileiros na mesma página (medido 04/12: The Untamed, Go Ahead, Never Give Up, Fairy and Devil, Jujutsu).
 */
export function queriesOf(q: Query): string[] {
  const nn = String(q.episode).padStart(2, '0');
  return [`${q.title} EP${nn} Episódio ${nn}`];
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const HOUR = 3600_000;

export interface YouTubeOptions {
  fetch?: typeof fetch;
  now?: () => number;
  onLog?: (line: string) => void;
  /** Intervalo mínimo entre duas buscas no addon inteiro (padrão 10 s, medido na VM). */
  gapMs?: number;
  /** Desligado depois de ver o bloqueio (padrão 15 min). */
  pauseMs?: number;
  /** Cache de quem achou (padrão 24 h) e de quem não achou (padrão 6 h). */
  ttlMs?: number;
  emptyTtlMs?: number;
  /** Fila máxima de buscas esperando a vez (padrão 20); cheia = não busca agora. */
  maxQueue?: number;
  /** Prazo de cada busca (padrão 4 s). */
  timeoutMs?: number;
  maxCache?: number;
}

export interface YouTube {
  /** Vídeos oficiais do episódio. Espera no máximo `waitMs`; o que não coube completa o cache em segundo plano. */
  find(q: Query, waitMs: number): Promise<YtFound[]>;
}

/** Só série/anime com episódio, e nunca o anime do Kitsu sem a série do IMDb (o número do Kitsu não é o do canal). */
export function youtubeQuery(q: Query): Query | undefined {
  const s = q.type === 'anime' ? q.asImdb : q;
  return s && s.type === 'series' && s.episode !== undefined ? s : undefined;
}

export function createYouTube(o: YouTubeOptions = {}): YouTube {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const gap = o.gapMs ?? 10_000, pause = o.pauseMs ?? 15 * 60_000, ttl = o.ttlMs ?? 24 * HOUR, emptyTtl = o.emptyTtlMs ?? 6 * HOUR;
  const maxQueue = o.maxQueue ?? 20, timeoutMs = o.timeoutMs ?? 4000, maxCache = o.maxCache ?? 500;
  const cache = new Map<string, { list: YtFound[]; until: number }>();
  const running = new Map<string, Promise<YtFound[]>>();
  let nextAt = 0, pausedUntil = 0, queued = 0;

  /** Vez na fila global: resolve quando passa o intervalo; `false` = fila cheia ou YouTube desligado. */
  async function turn(): Promise<boolean> {
    if (now() < pausedUntil || queued >= maxQueue) return false;
    const at = Math.max(now(), nextAt);
    nextAt = at + gap;
    const wait = at - now();
    if (wait > 0) { queued++; await new Promise(r => setTimeout(r, wait)); queued--; }
    return now() >= pausedUntil;
  }

  async function searchOnce(text: string): Promise<YtVideo[] | undefined> {
    if (!(await turn())) return undefined;
    const res = await f(`https://www.youtube.com/results?search_query=${encodeURIComponent(text)}&hl=en`, {
      redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html' },
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const where = res.headers.get('location') ?? '';
      if (/google\.[a-z.]+\/sorry|consent\./i.test(where) || res.status === 429) { pausedUntil = now() + pause; throw Object.assign(new Error('yt'), { code: 'BLOQUEADO' }); }
      throw Object.assign(new Error('yt'), { code: `HTTP_${res.status}` });
    }
    if (res.status === 429) { await res.body?.cancel(); pausedUntil = now() + pause; throw Object.assign(new Error('yt'), { code: 'BLOQUEADO' }); }
    if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error('yt'), { code: `HTTP_${res.status}` }); }
    const html = await res.text();
    const list = parseResults(html);
    if (!list) throw Object.assign(new Error('yt'), { code: 'FORMATO' });
    return list;
  }

  /** Cada consulta que termina atualiza `partial` (a resposta espera só pela 1ª; a 2ª completa o cache depois). */
  async function run(q: Query, key: string, label: string, partial: (list: YtFound[]) => void): Promise<YtFound[]> {
    const t0 = now();
    const names = namesOf(q);
    const found: YtFound[] = [];
    let searched = 0, error: string | undefined;
    const texts = queriesOf(q);
    for (const text of texts) {
      try {
        const list = await searchOnce(text);
        if (!list) break; // fila cheia ou desligado: não guarda nada, tenta na próxima abertura
        searched++;
        for (const v of list) { const m = matchVideo(v, q, names); if (m) found.push(m); }
        partial(pickVideos(found));
      } catch (e) { error = describeFailure(e); break; }
    }
    const list = pickVideos(found);
    const complete = searched === texts.length;
    if (complete || list.length) {
      if (cache.size >= maxCache) cache.delete(cache.keys().next().value!);
      cache.set(key, { list, until: now() + (complete ? (list.length ? ttl : emptyTtl) : Math.min(emptyTtl, HOUR)) });
    }
    o.onLog?.(`youtube ${label} -> ${list.length}${error ? ` youtube:${error}` : ''}${!complete && !error ? ' (fila/pausa)' : ''} ${now() - t0}ms`);
    return list;
  }

  return {
    async find(query, waitMs) {
      const q = youtubeQuery(query);
      if (!q) return [];
      const key = `${q.id}:${q.season ?? 1}:${q.episode}:${namesOf(q).join('|')}`;
      const hit = cache.get(key);
      if (hit && hit.until > now()) return hit.list;
      let job = running.get(key);
      if (!job) {
        let first!: (l: YtFound[]) => void;
        const firstDone = new Promise<YtFound[]>(r => { first = r; });
        const all = run(q, key, `${q.id}:${q.season ?? 1}:${q.episode}`, l => first(l)).catch(() => [] as YtFound[]);
        void all.then(l => first(l)).finally(() => running.delete(key));
        job = firstDone;
        running.set(key, job);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<YtFound[]>(r => { timer = setTimeout(() => r([]), Math.max(0, waitMs)); });
      try { return await Promise.race([job, late]); } finally { clearTimeout(timer); }
    },
  };
}
