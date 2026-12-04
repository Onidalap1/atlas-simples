import { TgError, type TgConnect, type TgMessage } from '../src/telegram.js';
import type { LoginConnect, LoginDriver } from '../src/telegram-login.js';

/** Telegram de mentira (frente AW): nenhuma rede, nenhuma conta. Os valores abaixo são inventados e servem de "isca" no teste de log. */
export const API_ID = 1234567;
export const API_HASH = '0123456789abcdef0123456789abcdef';
export const SESSION = '1AgAOMTQ5LjE1NC4xNjcuNTEBu' + 'Qx7+/Zk9'.repeat(40) + 'SESSAOFALSA==';
export const PHONE = '+5511987654321';
export const CODE = '24680';
export const PASSWORD = 'senha-falsa-2fa';
export const CHANNEL = 'VariadosReservaRaposa';

/** Busca do Telegram simulada: todas as palavras do texto aparecem na legenda ou no nome do arquivo. */
export function fakeTelegram(posts: Record<string, TgMessage[]>, opts: { fail?: () => TgError | undefined; hang?: boolean } = {}) {
  const calls: { channel: string; text: string; limit: number }[] = [];
  const state = { connects: 0, closes: 0 };
  const connect: TgConnect = async c => {
    state.connects++;
    if (opts.hang) return new Promise<never>(() => undefined); // Telegram travado: a conexão nunca responde
    if (c.session !== SESSION) throw new TgError('AUTH_KEY_UNREGISTERED');
    return {
      async search(channel, text, limit) {
        calls.push({ channel, text, limit });
        const f = opts.fail?.();
        if (f) throw f;
        const words = text.toLowerCase().split(/\s+/).filter(Boolean);
        return (posts[channel] ?? []).filter(m => { const t = `${m.text} ${m.fileName ?? ''}`.toLowerCase(); return words.every(w => t.includes(w)); }).slice(0, limit);
      },
      async close() { state.closes++; },
    };
  };
  return { connect, calls, state };
}

export const NEVER_GIVE_UP: TgMessage[] = [
  { id: 9035, text: 'Never Give Up Ep 01', fileName: 'TALED FANSUB - Never Give Up Ep 01.mp4', size: 241_404_520, mime: 'video/mp4' },
  { id: 9036, text: 'Never Give Up Ep 02', fileName: 'TALED FANSUB - Never Give Up Ep 02.mp4', size: 250_000_000, mime: 'video/mp4' },
  { id: 11394, text: 'EP 01 - Her Private Life', fileName: 'Her Private Life EP 01.mp4', size: 300_000_000, mime: 'video/mp4' },
  { id: 9000, text: 'Never Give Up (2023) · 40 episódios · Taled Fansub' }, // card, sem arquivo
];

/** Login de mentira: telefone (código, 2FA opcional) e QR; registra o que recebeu para o teste conferir. */
export function fakeLogin(opts: { password?: boolean; qrScanAfter?: number } = {}) {
  const seen: { phone?: string; codes: string[]; passwords: string[]; closes: number } = { codes: [], passwords: [], closes: 0 };
  const connect: LoginConnect = async (apiId, apiHash) => {
    if (apiId !== API_ID || apiHash !== API_HASH) throw new TgError('API_ID_INVALID');
    const twoFa = async (p: { password: (hint?: string) => Promise<string>; onError: (l: string) => boolean }) => {
      if (!opts.password) return;
      for (;;) {
        const pw = await p.password('dica');
        seen.passwords.push(pw);
        if (pw === PASSWORD) return;
        if (p.onError('PASSWORD_HASH_INVALID')) throw new TgError('AUTH_USER_CANCEL');
      }
    };
    const d: LoginDriver = {
      async phone(p) {
        seen.phone = p.phone;
        if (!/^\+\d+$/.test(p.phone)) { p.onError('PHONE_NUMBER_INVALID'); throw new TgError('AUTH_USER_CANCEL'); }
        for (;;) {
          const code = await p.code();
          seen.codes.push(code);
          if (code === CODE) break;
          if (p.onError('PHONE_CODE_INVALID')) throw new TgError('AUTH_USER_CANCEL');
        }
        await twoFa(p);
        return SESSION;
      },
      async qr(p) {
        p.qr('tg://login?token=QRFALSO', Date.now() + 30_000);
        await new Promise(r => setTimeout(r, opts.qrScanAfter ?? 5));
        await twoFa(p);
        return SESSION;
      },
      async close() { seen.closes++; },
    };
    return d;
  };
  return { connect, seen };
}
