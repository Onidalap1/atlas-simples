import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

/**
 * Frente AW (👤 04/12): a sessão do Telegram vai DENTRO do link, cifrada com uma chave derivada do segredo
 * que o servidor já tem (o mesmo dos tokens do /play). A VM não grava nada; quem vê o link não tira dele a
 * sessão (a conta inteira) nem o api_hash. O mesmo link vale em todos os aparelhos (todos falam com o mesmo
 * servidor); noutro servidor (outro segredo) não abre e a pessoa faz o login de novo.
 */
export interface TelegramCreds {
  /** api_id da própria pessoa (my.telegram.org). */
  apiId: number;
  /** api_hash da própria pessoa (32 hex). */
  apiHash: string;
  /** StringSession do GramJS. É a conta inteira: nunca em log, erro, arquivo ou Git. */
  session: string;
  /** Canais públicos onde procurar (sem @). */
  channels: string[];
}

export interface Seal {
  seal(c: TelegramCreds): string;
  /** `undefined` = não abre (outro servidor, link alterado ou conteúdo inválido). Nunca lança. */
  open(blob: string): TelegramCreds | undefined;
}

export const CHANNEL = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
export const MAX_CHANNELS = 8;
const SESSION = /^[A-Za-z0-9+/=_-]{100,1200}$/;
const API_HASH = /^[a-f0-9]{32}$/;
export const BLOB = /^[A-Za-z0-9_-]{60,2000}$/;
const VERSION = 1;

/** Nome de canal como a pessoa escreve (@canal, t.me/canal, https://t.me/canal/123) → "canal", ou undefined. */
export function channelName(raw: string): string | undefined {
  const m = /^(?:https?:\/\/)?(?:t\.me\/|telegram\.me\/)?@?([A-Za-z0-9_]+)(?:\/\d+)?\/?$/.exec(raw.trim());
  return m && CHANNEL.test(m[1]!) ? m[1] : undefined;
}

export function validCreds(c: unknown): c is TelegramCreds {
  if (!c || typeof c !== 'object') return false;
  const o = c as Record<string, unknown>;
  return Number.isSafeInteger(o.apiId) && (o.apiId as number) > 0 && (o.apiId as number) < 2 ** 31
    && typeof o.apiHash === 'string' && API_HASH.test(o.apiHash)
    && typeof o.session === 'string' && SESSION.test(o.session)
    && Array.isArray(o.channels) && o.channels.length >= 1 && o.channels.length <= MAX_CHANNELS
    && o.channels.every(ch => typeof ch === 'string' && CHANNEL.test(ch));
}

export function createSeal(secret: string): Seal {
  // Chave própria para isto (não reaproveita a do HMAC dos tokens diretamente).
  const key = createHmac('sha256', secret).update('atlas-telegram-seal-v1').digest();
  return {
    seal(c) {
      if (!validCreds(c)) throw new Error('Credenciais do Telegram inválidas.');
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from([VERSION]));
      const plain = Buffer.from(JSON.stringify({ i: c.apiId, h: c.apiHash, s: c.session, c: c.channels }), 'utf8');
      const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
      const blob = Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]).toString('base64url');
      // O open() e o link só aceitam até o teto do BLOB: recusar aqui, nunca devolver um link que daria 404 (revisão AW, item 7).
      if (!BLOB.test(blob)) throw new Error('Credenciais do Telegram grandes demais para o link.');
      return blob;
    },
    open(blob) {
      try {
        if (!BLOB.test(blob)) return undefined;
        const raw = Buffer.from(blob, 'base64url');
        if (raw.length < 1 + 12 + 16 + 2 || raw[0] !== VERSION) return undefined;
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(1, 13));
        decipher.setAAD(Buffer.from([VERSION]));
        decipher.setAuthTag(raw.subarray(13, 29));
        const plain = Buffer.concat([decipher.update(raw.subarray(29)), decipher.final()]).toString('utf8');
        const o = JSON.parse(plain) as Record<string, unknown>;
        const c = { apiId: o.i, apiHash: o.h, session: o.s, channels: o.c };
        return validCreds(c) ? c : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
