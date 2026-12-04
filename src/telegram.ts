import { createHash } from 'node:crypto';
import type { Query } from './types.js';
import { matchesWork } from './match.js';
import type { TelegramCreds } from './telegram-seal.js';

/**
 * Frente AW: busca nos canais públicos do Telegram com a sessão da própria pessoa (vem cifrada no link).
 * Só lê (messages.search): não entra em canal, não manda mensagem, não marca como lido. O vídeo NÃO passa
 * por aqui: o /play pede ao TorBox (webdl) o post `t.me/<canal>/<id>`.
 * Caminho medido na frente AT: buscar "<título> Ep NN" no canal (~0,2 s), não seguir o link da moderação.
 * Log: só contagens e rótulos (FLOOD_WAIT, AUTH_KEY_UNREGISTERED…), nunca sessão, canal, texto nem erro cru.
 */
export interface TgMessage { id: number; text: string; fileName?: string; size?: number; mime?: string }
export interface TgApi {
  search(channel: string, text: string, limit: number): Promise<TgMessage[]>;
  close(): Promise<void>;
}
export type TgConnect = (c: TelegramCreds) => Promise<TgApi>;

/** Erro do Telegram já reduzido a rótulo seguro. `seconds` no FLOOD_WAIT. */
export class TgError extends Error {
  constructor(readonly label: string, readonly seconds?: number) { super(label); }
}
/** Rótulo seguro de um erro do GramJS: só o código em MAIÚSCULAS do Telegram, nunca a mensagem. */
export function tgLabel(error: unknown): string {
  if (error instanceof TgError) return error.label;
  const m = (error as { errorMessage?: unknown })?.errorMessage;
  if (typeof m === 'string') { const base = m.replace(/_\d+$/, ''); if (/^[A-Z][A-Z0-9_]{2,40}$/.test(base)) return base; }
  if ((error as { name?: string })?.name === 'AbortError' || (error as { name?: string })?.name === 'TimeoutError') return 'TIMEOUT';
  return 'ERRO';
}

/** Um vídeo achado. `post` = "canal/id" (vai no token do /play). */
export interface TgFound { post: string; name: string; size?: number }

// ---------- casamento (puro, testado) ----------
const low = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[._]+/g, ' ');
const words = (s: string) => low(s).replace(/[^a-z0-9]+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const titlesOf = (q: Query) => [...new Set([q.title, ...(q.altTitles ?? []), ...(q.aliases ?? [])].map(t => t.trim()).filter(t => words(t).length >= 2))];

/** O nome traz a obra (título original, PT ou apelido) como palavras inteiras. */
function hasTitle(text: string, q: Query): boolean {
  // Mesma regra das fontes (`match.ts`): título no começo (depois de grupo/fansub), obra derivada fora, título de uma
  // palavra só com marca de release depois ("Dark Matter" não é "Dark"; "LEGO One Piece" não é "One Piece"). Revisão AW, item 4.
  return matchesWork(text, q);
}

const EP = /\b(?:ep|eps|episodio|capitulo|cap)\s*\.?\s*(\d{1,4})\b/g;
const SXE = /\bs(\d{1,2})\s*e(\d{1,4})\b/g;
const NXN = /\b(\d{1,2})x(\d{1,4})\b/g;
const RANGE = /\b(?:ep|eps|episodios?|capitulos?)\s*\.?\s*\d{1,4}\s*(?:-|~|a|ao|ate|to|e)\s*\d{1,4}\b/;
const SEASON = [/\b(?:season|temporada|temp)\s*(\d{1,2})\b/g, /\b(\d{1,2})\s*(?:a|o|ª|º|°)?\s*temporada\b/g, /\bs(\d{1,2})(?=\s*e\d|\b)/g];

/** Mensagem do canal casa com o pedido? Série/anime: título + "Ep NN" exato (sem faixa) + temporada coerente. Filme: título + ano. */
export function matchTelegram(text: string, q: Query, fileName?: string): boolean {
  if (!hasTitle(text, q) && !(fileName && hasTitle(fileName, q))) return false;
  if (fileName) text = `${text} ${fileName}`;
  const t = low(text);
  const all = (re: RegExp, g: number) => [...t.matchAll(re)].map(m => Number(m[g]));
  const eps = [...all(EP, 1), ...all(SXE, 2), ...all(NXN, 2)];
  if (q.type === 'movie') {
    if (eps.length) return false;
    const years = [q.year, ...(q.altYears ?? [])].filter((y): y is number => y !== undefined);
    if (!years.length) return true;
    const found = [...t.matchAll(/\b(19\d\d|20\d\d)\b/g)].map(m => Number(m[1]));
    return found.some(y => years.some(w => Math.abs(w - y) <= 1));
  }
  if (q.episode === undefined || !eps.length || RANGE.test(t)) return false;
  if (!eps.every(e => e === q.episode)) return false;
  if (q.season !== undefined) {
    const seasons = [...SEASON.flatMap(re => all(re, 1)), ...all(SXE, 1), ...all(NXN, 1)];
    if (seasons.length ? !seasons.every(s => s === q.season) : q.season !== 1) return false;
  }
  return true;
}

/** O que se pede ao Telegram: "<título> Ep NN" (série/anime) ou o título (filme). */
export function searchTexts(q: Query): string[] {
  const ts = titlesOf(q).slice(0, 3);
  if (q.type === 'movie') return ts;
  if (q.episode === undefined) return [];
  return ts.map(t => `${t} Ep ${String(q.episode).padStart(2, '0')}`);
}

// ---------- contas, conexões e cache ----------
interface Options {
  connect: TgConnect;
  onLog?: (line: string) => void;
  now?: () => number;
  /** Conexão parada fecha depois disto (padrão 15 min). */
  idleMs?: number;
  /** Cache da busca por conta (padrão 10 min; vazio 2 min). */
  ttlMs?: number;
  maxClients?: number;
  /** Buscas ao mesmo tempo por conta (anti-FloodWait; padrão 3). */
  perClient?: number;
}

interface Client { api: Promise<TgApi>; timer?: NodeJS.Timeout; pausedUntil: number; active: number; waiting: (() => void)[] }

export interface TelegramSearch {
  /** Nunca lança por causa do Telegram: devolve o que achou e o rótulo do que falhou. */
  find(creds: TelegramCreds, q: Query, signal: AbortSignal): Promise<{ found: TgFound[]; error?: string; fromCache?: boolean }>;
}

/** Descanso da conta depois de um TIMEOUT (revisão AW2, achado 2). */
const SLOW_MS = 90_000;

export function createTelegram(o: Options): TelegramSearch {
  const now = o.now ?? Date.now;
  const idleMs = o.idleMs ?? 15 * 60_000, ttlMs = o.ttlMs ?? 10 * 60_000, maxClients = o.maxClients ?? 8, perClient = o.perClient ?? 3;
  const clients = new Map<string, Client>();
  /** Sessão recusada pelo Telegram (encerrada no app): não tenta de novo por 6 h. Só o resumo sha256. */
  const dead = new Map<string, number>();
  /** Conta (id) que deu TIMEOUT: até quando a lista não espera o Telegram. */
  const slow = new Map<string, number>();
  const cache = new Map<string, { until: number; found: TgFound[] }>();
  const running = new Map<string, Promise<{ found: TgFound[]; error?: string }>>();

  const idOf = (c: TelegramCreds) => createHash('sha256').update(`${c.apiId}:${c.session}`).digest('hex');

  function drop(id: string) {
    const cl = clients.get(id);
    if (!cl) return;
    clients.delete(id);
    if (cl.timer) clearTimeout(cl.timer);
    void cl.api.then(a => a.close()).catch(() => undefined);
  }
  function touch(id: string, cl: Client) {
    if (cl.timer) clearTimeout(cl.timer);
    cl.timer = setTimeout(() => drop(id), idleMs);
    cl.timer.unref?.();
  }
  function client(id: string, creds: TelegramCreds): Client {
    let cl = clients.get(id);
    if (cl) { clients.delete(id); clients.set(id, cl); }
    else {
      cl = { api: o.connect(creds), pausedUntil: 0, active: 0, waiting: [] };
      cl.api.catch(() => clients.get(id) === cl && drop(id));
      clients.set(id, cl);
      if (clients.size > maxClients) drop(clients.keys().next().value!);
    }
    touch(id, cl);
    return cl;
  }
  async function slot<T>(cl: Client, fn: () => Promise<T>): Promise<T> {
    if (cl.active >= perClient) await new Promise<void>(r => cl.waiting.push(r));
    else cl.active++;
    try { return await fn(); } finally { const next = cl.waiting.shift(); if (next) next(); else cl.active--; }
  }

  async function run(id: string, creds: TelegramCreds, q: Query, signal: AbortSignal): Promise<{ found: TgFound[]; error?: string }> {
    const texts = searchTexts(q);
    if (!texts.length) return { found: [] };
    const cl = client(id, creds);
    if (cl.pausedUntil > now()) return { found: [], error: 'FLOOD_WAIT' };
    const found = new Map<string, TgFound>();
    let error: string | undefined;
    const aborted = new Promise<never>((_, rej) => {
      if (signal.aborted) rej(new TgError('TIMEOUT'));
      signal.addEventListener('abort', () => rej(new TgError('TIMEOUT')), { once: true });
    });
    aborted.catch(() => undefined);
    const one = async (channel: string, text: string, limit: number) => {
      try {
        const api = await Promise.race([cl.api, aborted]);
        const msgs = await Promise.race([slot(cl, () => api.search(channel, text, limit)), aborted]);
        for (const m of msgs) {
          const name = m.fileName || m.text.split('\n')[0]!.slice(0, 200);
          if (!m.fileName && !m.size) continue; // só post com arquivo
          if (m.mime && !/^video\//.test(m.mime) && !/\.(mp4|mkv|m4v|webm|avi|mov)$/i.test(m.fileName ?? '')) continue;
          if (!matchTelegram(m.text, q, m.fileName)) continue;
          const post = `${channel}/${m.id}`;
          if (!found.has(post)) found.set(post, { post, name, ...(m.size ? { size: m.size } : {}) });
        }
      } catch (e) {
        const label = tgLabel(e);
        error ??= label;
        if (label === 'FLOOD_WAIT') cl.pausedUntil = now() + Math.min(3600, Math.max(30, (e as TgError).seconds ?? (e as { seconds?: number }).seconds ?? 60)) * 1000;
        if (/^(AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED.*)$/.test(label)) { dead.set(id, now()); drop(id); }
      }
    };
    await Promise.all(creds.channels.flatMap(ch => texts.map(t => one(ch, t, 20))));
    // Nada com "Ep NN" na busca: o canal pode escrever diferente ("EP01", "Episódio 1"). Busca o título e filtra aqui.
    if (!found.size && q.type !== 'movie' && !signal.aborted && cl.pausedUntil <= now() && !dead.has(id)) {
      await Promise.all(creds.channels.map(ch => one(ch, titlesOf(q)[0]!, 50)));
    }
    return { found: [...found.values()].slice(0, 6), ...(error ? { error } : {}) };
  }

  return {
    async find(creds, q, signal) {
      const id = idOf(creds);
      const at = dead.get(id);
      if (at !== undefined) { if (now() - at < 6 * 3600_000) return { found: [], error: 'SESSAO_ENCERRADA' }; dead.delete(id); }
      // Telegram fora do ar ou lento: depois de um TIMEOUT a conta descansa SLOW_MS e a lista não espera os ~6 s de novo
      // a cada abertura (revisão AW2, achado 2).
      if ((slow.get(id) ?? 0) > now()) return { found: [], error: 'PAUSADO' };
      const key = `${id}:${q.id}:${q.season ?? ''}:${q.episode ?? ''}:${titlesOf(q).join('|')}:${creds.channels.join(',')}`;
      const hit = cache.get(key);
      if (hit && hit.until > now()) return { found: hit.found, fromCache: true };
      let job = running.get(key);
      if (!job) {
        job = run(id, creds, q, signal).then(r => {
          if (!r.error) {
            cache.delete(key);
            if (cache.size >= 300) cache.delete(cache.keys().next().value!);
            cache.set(key, { until: now() + (r.found.length ? ttlMs : 2 * 60_000), found: r.found });
          }
          return r;
        }).finally(() => running.delete(key));
        running.set(key, job);
      }
      // Busca igual já em andamento (outro pedido): espera só até o prazo DESTE pedido (revisão AW2, achado 5).
      const mine = new Promise<{ found: TgFound[]; error: string }>(res => {
        const done = () => res({ found: [], error: 'TIMEOUT' });
        if (signal.aborted) done(); else signal.addEventListener('abort', done, { once: true });
      });
      const r = await Promise.race([job, mine]);
      if (r.error === 'TIMEOUT') {
        if (slow.size >= 500) slow.delete(slow.keys().next().value!);
        slow.set(id, now() + SLOW_MS);
      }
      if (r.error && r.error !== 'TIMEOUT') o.onLog?.(`telegram: ${r.error}`);
      return r;
    },
  };
}
