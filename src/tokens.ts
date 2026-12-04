import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Token do /play: impede que alguém monte um link para qualquer torrent.
 * Só o próprio addon assina (HMAC-SHA256 com segredo local) e cada token vence.
 */
export interface PlayClaim {
  /** infoHash em minúsculas */
  h: string;
  k: 'movie' | 'series' | 'anime';
  s?: number;
  e?: number;
  /** o release é do episódio exato (não é pacote) */
  x?: boolean;
  /** filme: ano pedido (escolhe o arquivo dentro de uma coleção) */
  y?: number;
  /** anime pedido pelo IMDb: número absoluto do Kitsu ("033.mp4") */
  a?: number;
  /**
   * Frente AW: post público do Telegram ("canal/id"), baixado pelo TorBox (webdl). Aí `h` = sha1 do link
   * (`telegramClaimHash`), só para identificar o pedido; o /play segue o ramo webdl.
   */
  t?: string;
}

/** Post do Telegram no token: canal público (5–32) / id da mensagem. */
export const TG_POST = /^[A-Za-z][A-Za-z0-9_]{3,31}\/[1-9]\d{0,11}$/;
export const telegramLink = (post: string) => `https://t.me/${post}`;
export const telegramClaimHash = (post: string) => createHash('sha1').update(telegramLink(post)).digest('hex');
export type Verified = { ok: true; claim: PlayClaim } | { ok: false; reason: 'invalid' | 'expired' };
export interface Tokens { sign(claim: PlayClaim): string; verify(token: string): Verified }

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const PART = /^[A-Za-z0-9_-]+$/;
const int = (v: unknown, max: number) => v === undefined || (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max);

export function createTokens(secret: string, opts: { ttlMs?: number; now?: () => number } = {}): Tokens {
  const ttlMs = opts.ttlMs ?? 6 * 60 * 60 * 1000;
  const now = opts.now ?? Date.now;
  const mac = (payload: string) => createHmac('sha256', secret).update(payload).digest();
  return {
    sign(claim) {
      const payload = b64(JSON.stringify({ ...claim, exp: now() + ttlMs }));
      return `${payload}.${b64(mac(payload))}`;
    },
    verify(token) {
      const parts = token.split('.');
      if (parts.length !== 2 || !parts.every(p => PART.test(p))) return { ok: false, reason: 'invalid' };
      const [payload, given] = parts as [string, string];
      const expected = mac(payload), got = Buffer.from(given, 'base64url');
      if (got.length !== expected.length || !timingSafeEqual(got, expected)) return { ok: false, reason: 'invalid' };
      let c: Record<string, unknown>;
      try { c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return { ok: false, reason: 'invalid' }; }
      if (typeof c.h !== 'string' || !/^[a-f0-9]{40}$/.test(c.h) || !['movie', 'series', 'anime'].includes(String(c.k))
        || !int(c.s, 9999) || !int(c.e, 9999) || !int(c.y, 9999) || !int(c.a, 99999) || typeof c.exp !== 'number') return { ok: false, reason: 'invalid' };
      if (c.t !== undefined && (typeof c.t !== 'string' || !TG_POST.test(c.t) || telegramClaimHash(c.t) !== c.h)) return { ok: false, reason: 'invalid' };
      if (now() > c.exp) return { ok: false, reason: 'expired' };
      return { ok: true, claim: { h: c.h, k: c.k as PlayClaim['k'], ...(c.s !== undefined ? { s: c.s as number } : {}), ...(c.e !== undefined ? { e: c.e as number } : {}), ...(c.x ? { x: true } : {}), ...(c.y !== undefined ? { y: c.y as number } : {}), ...(c.a !== undefined ? { a: c.a as number } : {}), ...(c.t !== undefined ? { t: c.t as string } : {}) } };
    },
  };
}

const BROKEN = (file: string) => new Error(`O arquivo do segredo (${file}) está estragado. Apague-o para gerar outro; os links antigos deixam de valer.`);

/** Lê o segredo local; na primeira execução gera um novo (só o dono lê) e guarda no arquivo. */
export function loadSecret(file: string): string {
  if (existsSync(file)) {
    let secret: unknown;
    try { secret = JSON.parse(readFileSync(file, 'utf8')).secret; } catch { throw BROKEN(file); }
    if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) throw BROKEN(file);
    return secret;
  }
  const secret = randomBytes(32).toString('hex');
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, JSON.stringify({ secret }), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return loadSecret(file); // outro processo criou agora
    throw error;
  }
  return secret;
}
