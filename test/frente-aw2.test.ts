import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSeal } from '../src/telegram-seal.js';
import { encodeConfig, parseConfig } from '../src/userconfig.js';
import { createTelegramLogin, type LoginConnect } from '../src/telegram-login.js';
import { API_HASH, API_ID, CHANNEL, CODE, PHONE, SESSION, fakeLogin } from './fake-telegram.js';
import { installLogScrub, scrubLog } from '../src/scrub.js';
import { randomBytes } from 'node:crypto';

/**
 * Frente AW2: correções da revisão da AW (`docs/REVISAO-FRENTE-AW.md`), cada uma com o teste que a reproduzia.
 * Telegram e TorBox falsos: nenhuma conta real.
 */
const SECRET = 'c'.repeat(64);

/** QR que o GramJS renova sozinho a cada 30 s e que ninguém escaneia (a pessoa fechou a página). */
function abandonedQr(clock: { t: number }) {
  const state = { closes: 0, refresh: (): void => undefined };
  const connect: LoginConnect = async () => ({
    phone: () => new Promise<string>(() => undefined),
    qr: p => new Promise<string>(() => {
      state.refresh = () => p.qr('tg://login?token=QR', clock.t + 30_000);
      state.refresh();
    }),
    close: async () => { state.closes++; },
  });
  return { connect, state };
}

describe('login: QR abandonado expira (revisão AW, item 1)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('o QR renovado não estica o prazo: depois de 5 min a vaga volta e o cliente fecha', async () => {
    const clock = { t: 1_000_000 };
    const qr = abandonedQr(clock);
    const login = createTelegramLogin({ connect: qr.connect, seal: createSeal(SECRET), now: () => clock.t, max: 1 });
    const input = { method: 'qr' as const, apiId: API_ID, apiHash: API_HASH, channels: [CHANNEL] };
    const first = await login.start('1.1.1.1', input);
    expect('id' in first).toBe(true);
    await new Promise(r => setTimeout(r, 0));
    // Renovações a cada 30 s por 6 min: cada uma pediria "+30 s".
    for (let i = 0; i < 12; i++) { clock.t += 30_000; qr.state.refresh(); }
    const second = await login.start('2.2.2.2', input);
    expect(second).not.toEqual({ error: 'LIMITE' });
    expect(qr.state.closes).toBeGreaterThanOrEqual(1);
  });

  it('sem nenhum pedido novo, o cliente do login fecha sozinho no prazo (timer)', async () => {
    vi.useFakeTimers();
    const qr = abandonedQr({ t: Date.now() });
    const login = createTelegramLogin({ connect: qr.connect, seal: createSeal(SECRET) });
    await login.start('1.1.1.1', { method: 'qr', apiId: API_ID, apiHash: API_HASH, channels: [CHANNEL] });
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
    expect(qr.state.closes).toBe(1);
  });

  it('login por telefone abandonado (ninguém digita o código) também fecha sozinho em 5 min (revisão AW2, achado 4)', async () => {
    vi.useFakeTimers();
    const fake = fakeLogin();
    const login = createTelegramLogin({ connect: fake.connect, seal: createSeal(SECRET) });
    await login.start('1.1.1.1', { method: 'phone', apiId: API_ID, apiHash: API_HASH, phone: PHONE, channels: [CHANNEL] });
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(fake.seen.closes).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000 + 1000);
    expect(fake.seen.closes).toBe(1);
  });
});

describe('cifra do Telegram cabe no link (revisão AW, item 7)', () => {
  it('o que o seal() aceita, o open() abre e o cfg mais longo (torbox + gemini + tg) é aceito; o que não caberia é recusado já no seal', () => {
    const seal = createSeal(SECRET);
    const channels = Array.from({ length: 8 }, (_, i) => `C${i}`.padEnd(32, 'x'));
    // Sessão real do GramJS tem ~350 caracteres: cabe com folga, mesmo com 8 canais de 32 letras.
    const normal = { apiId: API_ID, apiHash: API_HASH, session: 'A'.repeat(400), channels };
    const blob = seal.seal(normal);
    expect(seal.open(blob)).toEqual(normal);
    const cfg = encodeConfig({ torbox: 'k'.repeat(128), gemini: 'AIza' + 'x'.repeat(35), tg: blob });
    expect(parseConfig(cfg)).toBeDefined();
    // No limite do formato: ou abre, ou o seal() recusa (nunca um link que daria 404).
    const big = { ...normal, session: 'A'.repeat(1200) };
    let sealed: string | undefined;
    try { sealed = seal.seal(big); } catch { sealed = undefined; }
    if (sealed !== undefined) {
      expect(seal.open(sealed)).toEqual(big);
      expect(parseConfig(encodeConfig({ torbox: 'k'.repeat(128), gemini: 'AIza' + 'x'.repeat(35), tg: sealed }))).toBeDefined();
    }
  });
});

describe('filtro do log pega objeto e erro, não só texto (revisão AW, item 9)', () => {
  it('console.error(new Error(...)) e objetos com a sessão saem sem ela', () => {
    const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    const out: string[] = [];
    const sink = (...a: unknown[]) => { out.push(a.map(x => (typeof x === 'string' ? x : inspect(x))).join(' ')); };
    Object.assign(console, { log: sink, info: sink, warn: sink, error: sink });
    try {
      installLogScrub();
      // Como o GramJS faz em tl/api.js: console.error(new CastError(..., value)) sem condição.
      class CastError extends Error { constructor(public value: unknown) { super(`Found wrong type for session. expected string but received ${String(value)}`); } }
      console.error(new CastError(SESSION));
      console.warn({ session: SESSION, phone: PHONE });
      console.log('texto', { nested: { apiHash: API_HASH } });
    } finally { Object.assign(console, saved); }
    const all = out.join('\n');
    expect(all).not.toContain(SESSION.slice(0, 40));
    expect(all).not.toContain(PHONE);
    expect(all).not.toContain(API_HASH);
    expect(all).toContain('CastError');
  });
});

describe('login: prazos e limite (revisão AW, item 5)', () => {
  it('resultado não buscado some depois de 2 min; código depois dos 5 min = TEMPO_ESGOTADO; mais de `max` logins = LIMITE', async () => {
    const clock = { t: 1_000_000 };
    const fake = fakeLogin();
    const login = createTelegramLogin({ connect: fake.connect, seal: createSeal(SECRET), now: () => clock.t, max: 2 });
    const start = async (ip: string) => login.start(ip, { method: 'phone', apiId: API_ID, apiHash: API_HASH, phone: PHONE, channels: [CHANNEL] });
    const settle = () => new Promise(r => setTimeout(r, 5));
    const a = await start('1.1.1.1') as { id: string };
    const b = await start('2.2.2.2') as { id: string };
    expect(await start('3.3.3.3')).toEqual({ error: 'LIMITE' });
    await settle();
    // a: termina e ninguém busca o resultado por 2 min.
    login.input(a.id, { code: CODE });
    await settle();
    clock.t += 2 * 60_000 + 1;
    expect(login.status(a.id)).toBeUndefined();
    // b: o código chega depois dos 5 min.
    clock.t += 3 * 60_000;
    expect(login.input(b.id, { code: CODE })).toBeUndefined();
    expect('id' in (await start('3.3.3.3'))).toBe(true);
  });
});

describe('filtro do log com sessão real (aleatória), não só a falsa repetitiva (revisão AW2, achado 1)', () => {
  it('nenhum trecho de 12 caracteres de 500 sessões aleatórias sobra no log', () => {
    for (let i = 0; i < 500; i++) {
      const s = '1' + randomBytes(263).toString('base64');
      const out = scrubLog(`telegram: erro x ${s} y`);
      for (let j = 0; j + 12 <= s.length; j += 4) expect(out, `sessão ${i}`).not.toContain(s.slice(j, j + 12));
    }
  });
});

describe('login do Telegram com chave de acesso (revisão AW2, achado 3)', () => {
  it('com ATLAS_ACCESS_KEY a rota de login não existe (nada fora da chave)', async () => {
    const { createApp } = await import('../src/server.js');
    const seal = createSeal(SECRET);
    const app = createApp({ search: async () => ({ releases: [], reports: [], complete: true }), accessKey: 'chave-de-acesso-de-teste-123456', telegram: { seal, search: { find: async () => ({ found: [] }) }, login: createTelegramLogin({ connect: fakeLogin().connect, seal }) } } as never);
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    try {
      const port = (app.address() as { port: number }).port;
      const r = await fetch(`http://127.0.0.1:${port}/telegram/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'qr', apiId: API_ID, apiHash: API_HASH, channels: [CHANNEL] }) });
      expect(r.status).toBe(404);
    } finally { app.closeAllConnections(); app.close(); }
  });
});

describe('link mais longo possível ainda é aceito (Gemini novo "AQ.…" até 200 + TorBox 128 + Telegram no teto)', () => {
  it('parseConfig aceita', () => {
    const cfg = encodeConfig({ torbox: 'k'.repeat(128), gemini: 'AQ.' + 'x'.repeat(197), tg: 'A'.repeat(2000) });
    expect(parseConfig(cfg)).toBeDefined();
  });
});
