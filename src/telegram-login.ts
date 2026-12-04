import { randomBytes } from 'node:crypto';
import { channelName, MAX_CHANNELS, type Seal } from './telegram-seal.js';

/**
 * Frente AW (👤 04/12): "Entrar no Telegram" na página / — por telefone + código (+ senha de 2 etapas) ou por QR.
 * O servidor só REPASSA: o login fica na memória por no máximo 5 min, nada é gravado, e no fim a sessão volta
 * cifrada (`Seal`) para dentro do link. Telefone, código, senha, api_hash e sessão nunca vão para log nem erro.
 */
export interface LoginDriver {
  /** Faz o login inteiro chamando os callbacks; resolve com a StringSession. */
  phone(p: { phone: string; code: () => Promise<string>; password: (hint?: string) => Promise<string>; onError: (label: string) => boolean }): Promise<string>;
  qr(p: { qr: (url: string, expiresAt: number) => void; password: (hint?: string) => Promise<string>; onError: (label: string) => boolean }): Promise<string>;
  close(): Promise<void>;
}
export type LoginConnect = (apiId: number, apiHash: string) => Promise<LoginDriver>;

export type LoginStep = 'starting' | 'code' | 'password' | 'qr' | 'done' | 'error';
export interface LoginStatus { step: LoginStep; qr?: string; hint?: string; error?: string; tg?: string }

interface Pending {
  step: LoginStep; error?: string; qr?: string; hint?: string; tg?: string;
  driver?: LoginDriver; expires: number;
  wait?: { kind: 'code' | 'password'; resolve: (v: string) => void; reject: (e: Error) => void };
}

interface Options {
  connect: LoginConnect;
  seal: Seal;
  now?: () => number;
  ttlMs?: number;
  max?: number;
  /** Logins novos por IP numa janela (padrão 5 em 10 min). */
  perIp?: number;
  windowMs?: number;
  onLog?: (line: string) => void;
}

export interface StartInput { method: 'phone' | 'qr'; apiId: unknown; apiHash: unknown; phone?: unknown; channels: unknown }

/** Só estes rótulos voltam para a página; o resto vira ERRO. */
const KNOWN = /^(PHONE_NUMBER_INVALID|PHONE_NUMBER_BANNED|PHONE_NUMBER_FLOOD|PHONE_CODE_INVALID|PHONE_CODE_EXPIRED|PASSWORD_HASH_INVALID|API_ID_INVALID|API_ID_PUBLISHED_FLOOD|FLOOD_WAIT|AUTH_TOKEN_EXPIRED|SESSION_PASSWORD_NEEDED|SEM_CONTA|TEMPO_ESGOTADO|ERRO|CANAIS_INVALIDOS|DADOS_INVALIDOS|LIMITE)$/;
const safe = (label: string) => (KNOWN.test(label) ? label : 'ERRO');
/** Erros em que o GramJS pode pedir de novo (código ou senha errados): a página mostra e espera outra tentativa. */
const RETRY = /^(PHONE_CODE_INVALID|PASSWORD_HASH_INVALID)$/;

export interface TelegramLogin {
  start(ip: string, input: StartInput): Promise<{ id: string } | { error: string }>;
  status(id: string): LoginStatus | undefined;
  input(id: string, value: { code?: unknown; password?: unknown }): LoginStatus | undefined;
}

export function createTelegramLogin(o: Options): TelegramLogin {
  const now = o.now ?? Date.now;
  const ttlMs = o.ttlMs ?? 5 * 60_000, max = o.max ?? 10, perIp = o.perIp ?? 5, windowMs = o.windowMs ?? 10 * 60_000;
  const pending = new Map<string, Pending>();
  const recent = new Map<string, number[]>();

  function end(id: string) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    p.wait?.reject(new Error('fim'));
    void p.driver?.close().catch(() => undefined);
  }
  /** Timer (sem segurar o processo) que encerra o login no prazo, mesmo sem nenhum pedido novo (revisão AW, item 1). */
  function arm(id: string, p: Pending) {
    const t = setTimeout(() => {
      if (pending.get(id) !== p) return;
      if (p.expires <= now()) end(id); else arm(id, p);
    }, Math.max(1, p.expires - now()));
    t.unref?.();
  }
  function sweep() {
    for (const [id, p] of pending) if (p.expires <= now()) end(id);
  }
  const view = (p: Pending): LoginStatus => ({
    step: p.step, ...(p.qr && p.step === 'qr' ? { qr: p.qr } : {}), ...(p.hint && p.step === 'password' ? { hint: p.hint } : {}),
    ...(p.error ? { error: p.error } : {}), ...(p.tg ? { tg: p.tg } : {}),
  });
  function asks(p: Pending, kind: 'code' | 'password', hint?: string): Promise<string> {
    return new Promise((resolve, reject) => {
      if (p.expires <= now() || !pendingHas(p)) return reject(new Error('fim'));
      p.step = kind;
      if (kind === 'password') p.hint = typeof hint === 'string' ? hint.slice(0, 60) : undefined;
      p.wait = { kind, resolve, reject };
    });
  }
  const pendingHas = (p: Pending) => [...pending.values()].includes(p);

  return {
    async start(ip, input) {
      sweep();
      const apiId = Number(input.apiId);
      const apiHash = typeof input.apiHash === 'string' ? input.apiHash.trim().toLowerCase() : '';
      const phone = typeof input.phone === 'string' ? input.phone.replace(/[\s().-]/g, '') : '';
      const rawChannels = Array.isArray(input.channels) ? input.channels : [];
      const channels = [...new Set(rawChannels.map(c => (typeof c === 'string' ? channelName(c) : undefined)))];
      if (!Number.isSafeInteger(apiId) || apiId <= 0 || apiId >= 2 ** 31 || !/^[a-f0-9]{32}$/.test(apiHash)) return { error: 'DADOS_INVALIDOS' };
      if (!channels.length || channels.length > MAX_CHANNELS || channels.some(c => !c)) return { error: 'CANAIS_INVALIDOS' };
      if (input.method === 'phone' && !/^\+?\d{8,15}$/.test(phone)) return { error: 'PHONE_NUMBER_INVALID' };
      if (input.method !== 'phone' && input.method !== 'qr') return { error: 'DADOS_INVALIDOS' };
      const t = now();
      const times = (recent.get(ip) ?? []).filter(x => t - x < windowMs);
      if (times.length >= perIp || pending.size >= max) return { error: 'LIMITE' };
      times.push(t); recent.delete(ip); recent.set(ip, times);
      if (recent.size > 500) recent.delete(recent.keys().next().value!);

      const id = randomBytes(18).toString('base64url');
      const p: Pending = { step: 'starting', expires: t + ttlMs };
      pending.set(id, p);
      arm(id, p);
      const fail = (label: string) => {
        if (!pendingHas(p)) return;
        p.step = 'error'; p.error = safe(label); delete p.wait;
        const d = p.driver; delete p.driver;
        void d?.close().catch(() => undefined);
        o.onLog?.(`telegram login: ${p.error}`);
      };
      const onError = (label: string) => {
        if (!pendingHas(p) || p.expires <= now()) return true;
        if (RETRY.test(label)) { p.error = label; return false; }
        p.error = safe(label);
        return true;
      };
      const password = (hint?: string) => asks(p, 'password', hint);
      void (async () => {
        try {
          p.driver = await o.connect(apiId, apiHash);
          if (!pendingHas(p)) { void p.driver.close().catch(() => undefined); return; }
          // O QR renovado (a cada ~30 s) não estica o prazo de 5 min: QR abandonado expira (revisão AW, item 1).
          const session = input.method === 'phone'
            ? await p.driver.phone({ phone: phone.startsWith('+') ? phone : `+${phone}`, code: () => asks(p, 'code'), password, onError })
            : await p.driver.qr({ qr: url => { if (pendingHas(p)) { p.step = 'qr'; p.qr = url; } }, password, onError });
          if (!pendingHas(p)) return;
          p.tg = o.seal.seal({ apiId, apiHash, session, channels: channels as string[] });
          p.step = 'done'; delete p.error; delete p.wait; delete p.qr;
          // A sessão volta só cifrada; o resultado fica 2 min para a página buscar e some.
          p.expires = now() + 2 * 60_000;
          const d = p.driver; delete p.driver;
          void d.close().catch(() => undefined);
          o.onLog?.('telegram login: ok');
        } catch (e) {
          fail(p.error && p.error !== 'PHONE_CODE_INVALID' && p.error !== 'PASSWORD_HASH_INVALID' ? p.error : (e as { label?: string })?.label ?? 'ERRO');
        }
      })();
      return { id };
    },
    status(id) {
      sweep();
      const p = pending.get(id);
      if (!p) return undefined;
      const v = view(p);
      if (p.step === 'done' || p.step === 'error') end(id); // entregue uma vez
      return v;
    },
    input(id, value) {
      sweep();
      const p = pending.get(id);
      if (!p?.wait) return p ? view(p) : undefined;
      const raw = p.wait.kind === 'code' ? value.code : value.password;
      if (typeof raw !== 'string' || !raw.length || raw.length > 256) return view(p);
      const v = p.wait.kind === 'code' ? raw.replace(/\D/g, '') : raw;
      const w = p.wait;
      delete p.wait; delete p.error;
      p.step = 'starting';
      w.resolve(v);
      return view(p);
    },
  };
}
