import { createHash } from 'node:crypto';
import { TorBox, TorBoxError } from './torbox.js';
import { createPlay, createPlayCheck, type PlayCheck, type PlayOutcome } from './play.js';
import type { TorBoxDeps } from './handler.js';
import type { Tokens } from './tokens.js';
import { BLOB } from './telegram-seal.js';

/**
 * Frente AL (👤 01/12): configuração DENTRO DO LINK, como Torrentio/Comet: /<cfg>/manifest.json,
 * cfg = base64url(JSON {"torbox":"<chave>"}). A página pública monta no navegador; o servidor não guarda nada.
 * O link É a chave: nunca vai para log, mensagem nem arquivo.
 */
export interface UserConfig {
  torbox?: string;
  /** Frente AS: chave do Gemini (legenda PT por IA). */
  gemini?: string;
  /** Frente AW: credenciais do Telegram CIFRADAS pelo servidor (`telegram-seal.ts`); opacas aqui. */
  tg?: string;
}

// Frente AW: o Telegram cifrado deixa o link maior (~1 KB).
const SEGMENT = /^eyJ[A-Za-z0-9_-]{8,3400}$/; // teto: TorBox 128 + Gemini 200 + Telegram 2000 ≈ 3200
const KEY = /^[A-Za-z0-9-]{8,128}$/;
/** Frente AS (👤 04/12): chave do Gemini (Google AI Studio) para a legenda PT por IA. Antiga "AIza"+35; a nova do AI Studio é mais longa e tem ponto ("AQ.…"). Mesma regra na página `/`. */
const GEMINI = /^[A-Za-z0-9][A-Za-z0-9._-]{29,199}$/;

/** Forma canônica: chaves sempre nesta ordem (torbox, gemini, tg). */
export function encodeConfig(c: UserConfig): string {
  // Ordem fixa (torbox, gemini, tg): a mesma config dá sempre o mesmo link. A página monta igual.
  return Buffer.from(JSON.stringify({ ...(c.torbox ? { torbox: c.torbox } : {}), ...(c.gemini ? { gemini: c.gemini } : {}), ...(c.tg ? { tg: c.tg } : {}) }), 'utf8').toString('base64url');
}

/** Segmento do caminho → config; `undefined` se não for config válida e canônica (mesma config = um só link). */
export function parseConfig(segment: string): UserConfig | undefined {
  if (!SEGMENT.test(segment)) return undefined;
  let o: unknown;
  try { o = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')); } catch { return undefined; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
  const rec = o as Record<string, unknown>;
  const own = (k: string) => (Object.prototype.hasOwnProperty.call(rec, k) ? rec[k] : undefined);
  const t = own('torbox'), g = own('gemini'), tg = own('tg');
  if (t !== undefined && (typeof t !== 'string' || !KEY.test(t))) return undefined;
  if (g !== undefined && (typeof g !== 'string' || !GEMINI.test(g))) return undefined;
  if (tg !== undefined && (typeof tg !== 'string' || !BLOB.test(tg))) return undefined;
  const c: UserConfig = { ...(typeof t === 'string' ? { torbox: t } : {}), ...(typeof g === 'string' ? { gemini: g } : {}), ...(typeof tg === 'string' ? { tg } : {}) };
  return encodeConfig(c) === segment ? c : undefined;
}

export interface Account { torbox: TorBoxDeps; play: (token: string) => Promise<PlayOutcome>; check: (token: string) => Promise<PlayCheck> }
export interface Accounts { get(key: string, ip: string): Account | undefined }

interface Options {
  tokens: Tokens;
  /** Fábrica do cliente (testes passam o fake). */
  client?: (key: string) => TorBox;
  onLog?: (line: string) => void;
  max?: number;
  /** Chaves novas por IP numa janela (padrão 10 em 10 min): o link é aberto, mas não vira canhão contra o TorBox. */
  newPerIp?: number;
  windowMs?: number;
  /** Chave recusada pelo TorBox fica lembrada (só o resumo) e nem é tentada (padrão 6 h). */
  deniedMs?: number;
  now?: () => number;
  /** 👤 17/12: ATLAS_PREPARE também no modo por link: clicar num ⏳ manda o TorBox DA PESSOA baixar (limite por conta). */
  prepare?: boolean;
  prepareLimit?: number;
  /** Frente AW: ajustes do /play (testes encurtam a espera do webdl). */
  play?: { webWaitMs?: number; webPollMs?: number; sleep?: (ms: number) => Promise<void> };
}

/**
 * Uma conta por chave (resumo sha256 no mapa, nunca a chave), cada uma com o SEU TorBox, /play e checagem:
 * o link de download, o job em andamento e o 429 de uma conta nunca servem para outra. LRU de verdade.
 * Prepare (ATLAS_PREPARE): desligado por padrão (👤 01/12); 👤 17/12 o dono liga na VM por `prepare` (cli.ts).
 */
export function createAccounts(o: Options): Accounts {
  const now = o.now ?? Date.now;
  const max = o.max ?? 64, perIp = o.newPerIp ?? 10, windowMs = o.windowMs ?? 10 * 60_000, deniedMs = o.deniedMs ?? 6 * 3600_000;
  const live = new Map<string, Account>();
  const denied = new Map<string, number>();
  const fresh = new Map<string, number[]>();
  const make = o.client ?? ((k: string) => new TorBox(k));

  function guard(client: TorBox, id: string): TorBox {
    // Marca a chave recusada (access-denied) sem tocar no resto do cliente.
    return new Proxy(client, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv);
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) => {
          let r: unknown;
          try { r = v.apply(target, args); } catch (e) { note(e); throw e; }
          return r instanceof Promise ? r.catch(e => { note(e); throw e; }) : r;
        };
      },
    });
    function note(e: unknown) {
      if (e instanceof TorBoxError && e.reason === 'access-denied') {
        live.delete(id);
        if (denied.size >= 1000) denied.delete(denied.keys().next().value!);
        denied.set(id, now());
      }
    }
  }

  return {
    get(key, ip) {
      const id = createHash('sha256').update(key).digest('hex');
      const at = denied.get(id);
      if (at !== undefined) { if (now() - at < deniedMs) return undefined; denied.delete(id); }
      const hit = live.get(id);
      if (hit) { live.delete(id); live.set(id, hit); return hit; }
      const t = now();
      const times = (fresh.get(ip) ?? []).filter(x => t - x < windowMs);
      if (times.length >= perIp) { o.onLog?.('conta: limite de chaves novas por IP'); return undefined; }
      times.push(t);
      fresh.delete(ip); fresh.set(ip, times);
      if (fresh.size > 1000) fresh.delete(fresh.keys().next().value!);
      const client = guard(make(key), id);
      const torbox: TorBoxDeps = { client, tokens: o.tokens, ...(o.prepare ? { prepare: true } : {}), ...(o.prepareLimit ? { prepareLimit: o.prepareLimit } : {}) };
      const prep = { ...(o.prepare ? { prepare: true } : {}), ...(o.prepareLimit ? { prepareLimit: o.prepareLimit } : {}) };
      const acc: Account = {
        torbox,
        play: createPlay({ torbox: client, tokens: o.tokens, ...prep, ...(o.onLog ? { onLog: o.onLog } : {}), ...(o.play ?? {}) }),
        check: createPlayCheck({ torbox: client, tokens: o.tokens, ...prep }),
      };
      live.set(id, acc);
      if (live.size > max) live.delete(live.keys().next().value!);
      return acc;
    },
  };
}
