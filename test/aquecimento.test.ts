import { describe, expect, it, vi } from 'vitest';
import { createSourceNetwork } from '../src/sources/network.js';
import { warmOrigin } from '../src/sources/http.js';
import { warmSources } from '../src/search.js';
import { comando } from '../src/sources/comando.js';
import type { Source } from '../src/types.js';

/**
 * Aquecimento da 1ª busca. Medido na rede do usuário (13/11): o getaddrinfo do Comando às vezes leva ~3 s
 * só para dizer ENOTFOUND; somado a DoH + página lenta, a 1ª busca estourava os 8 s.
 */
type Init = RequestInit & { dispatcher?: unknown };
const dnsError = () => new TypeError('fetch failed', { cause: Object.assign(new Error('DNS'), { code: 'ENOTFOUND', hostname: 'site.test' }) });
const uri = 'https://site.test/?s=Titulo';

describe('host recuperado por DoH fica lembrado além do TTL', () => {
  it('depois do TTL do DNS vai direto ao DoH, sem esperar o getaddrinfo de novo', async () => {
    let now = 1_000_000;
    const normal = vi.fn();
    const resolve = vi.fn(async () => ({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => { if (!init?.dispatcher) { normal(); throw dnsError(); } return new Response('ok'); });
    const net = createSourceNetwork({ resolve, now: () => now, fetch: f as typeof fetch });
    try {
      await net.fetch(uri);
      expect(normal).toHaveBeenCalledTimes(1);
      now += 5 * 60_000; // TTL de 60 s vencido, mas o host continua sabidamente quebrado no DNS da rede
      await net.fetch(uri);
      expect(normal).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledTimes(2); // o endereço é renovado pelo TTL
      now += 24 * 60 * 60_000 + 1; // 24 h sem uso (👤 14/11; antes 30 min): volta a tentar o DNS da rede primeiro
      await net.fetch(uri);
      expect(normal).toHaveBeenCalledTimes(2);
    } finally { await net.close(); }
  });

  it('se o DoH falhar dentro da janela, tenta o DNS normal (a rede pode ter voltado)', async () => {
    let now = 0;
    let doh = true;
    const resolve = vi.fn(async () => {
      if (!doh) throw Object.assign(new Error('x'), { code: 'DNS_ERROR' });
      return { addresses: ['104.21.76.220'], ttl: 30, provider: 'falso' };
    });
    let dnsOk = false;
    let ipOk = true;
    const f = vi.fn(async (_i: unknown, init?: Init) => {
      if (!init?.dispatcher && !dnsOk) throw dnsError();
      if (init?.dispatcher && !ipOk) throw new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) });
      return new Response(init?.dispatcher ? 'ip' : 'normal');
    });
    const net = createSourceNetwork({ resolve, now: () => now, fetch: f as typeof fetch });
    try {
      expect(await (await net.fetch(uri)).text()).toBe('ip');
      now += 60_000; doh = false; dnsOk = true;
      // Frente U: o IP antigo ainda responde → é usado (a renovação falha em segundo plano, sem atrasar).
      expect(await (await net.fetch(uri)).text()).toBe('ip');
      ipOk = false; // o IP antigo saiu do ar e o DoH segue fora: tenta o DNS normal
      expect(await (await net.fetch(uri)).text()).toBe('normal');
    } finally { await net.close(); }
  });
});

describe('warmOrigin: um HEAD leve, só leitura', () => {
  it('faz HEAD na origem com prazo e descarta o corpo', async () => {
    const f = vi.fn(async (_i: unknown, _init?: RequestInit) => new Response(null, { status: 200 }));
    await warmOrigin('https://site.test', AbortSignal.timeout(1000), f as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(String(url)).toBe('https://site.test/');
    expect(init?.method).toBe('HEAD');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('403 vira BLOQUEADO; outro status não é erro (a conexão já esquentou)', async () => {
    await expect(warmOrigin('https://site.test', AbortSignal.timeout(1000), (async () => new Response(null, { status: 403 })) as typeof fetch)).rejects.toMatchObject({ code: 'BLOQUEADO' });
    await expect(warmOrigin('https://site.test', AbortSignal.timeout(1000), (async () => new Response(null, { status: 405 })) as typeof fetch)).resolves.toBeUndefined();
  });

  it('o Comando sabe se aquecer', () => {
    expect(typeof comando.warm).toBe('function');
  });
});

describe('warmSources: na partida, sem bloquear e sem derrubar nada', () => {
  const src = (id: string, warm?: Source['warm']): Source => ({ id, search: async () => [], ...(warm ? { warm } : {}) });

  it('loga só rótulo + tempo; falha vira rótulo; fonte sem warm é ignorada; nunca lança', async () => {
    let t = 0;
    const lines: string[] = [];
    const ok = vi.fn(async () => { t += 812; });
    const dns = vi.fn(async () => { throw new TypeError('fetch failed https://segredo.example/?q=x', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND segredo.example'), { code: 'ENOTFOUND' }) }); });
    await expect(warmSources([src('comando', ok), src('knaben'), src('outra', dns)], l => lines.push(l), { now: () => t })).resolves.toBeUndefined();
    expect(ok).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(lines.sort()).toEqual(['aquecimento: comando 812ms', 'aquecimento: outra:DNS_ERROR']);
    expect(lines.join()).not.toMatch(/segredo|https?:/);
  });

  it('respeita o prazo: fonte travada vira TIMEOUT', async () => {
    const lines: string[] = [];
    const stuck: Source['warm'] = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    await warmSources([src('lenta', stuck)], l => lines.push(l), { timeoutMs: 20 });
    expect(lines).toEqual(['aquecimento: lenta:TIMEOUT']);
  });
});
