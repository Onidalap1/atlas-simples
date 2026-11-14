import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Agent } from 'undici';
import { createSourceNetwork } from '../src/sources/network.js';

/**
 * Frente U (14/11): no teste do usuário, depois de ~47 min parado o host lembrado (30 min) venceu, TODAS as fontes
 * voltaram a sondar o DNS do sistema (lento: >1 s, até para quem resolve normal) e a 1ª busca levou 6,9 s.
 * 👤 14/11: lembrar 24 h sem uso; renovação só junto de uma busca (zero tráfego parado).
 */
type Init = RequestInit & { dispatcher?: unknown };
type Answer = { addresses: string[]; ttl: number; provider: string };
const dnsError = () => new TypeError('fetch failed', { cause: Object.assign(new Error('DNS'), { code: 'ENOTFOUND', hostname: 'site.test' }) });
const refused = () => new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) });
const uri = 'https://site.test/?s=Titulo';
const MIN = 60_000;

afterEach(() => { vi.useRealTimers(); });

describe('host lembrado: a 1ª busca depois de horas parado custa o mesmo que uma quente', () => {
  it('47 min sem uso: nem sonda o DNS do sistema nem espera o DoH; usa o IP antigo e renova em segundo plano', async () => {
    let now = 1_000_000;
    const systemLookup = vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); });
    let calls = 0;
    const resolve = vi.fn((): Promise<Answer> => (++calls === 1
      ? Promise.resolve({ addresses: ['104.21.76.220'], ttl: 300, provider: 'falso' })
      : new Promise(() => {}))); // a renovação nunca termina: a busca não pode esperar por ela
    const normal = vi.fn();
    const f = vi.fn(async (_i: unknown, init?: Init) => { if (!init?.dispatcher) { normal(); throw dnsError(); } return new Response('ip'); });
    const net = createSourceNetwork({ resolve, systemLookup, now: () => now, fetch: f as typeof fetch });
    try {
      expect(await (await net.fetch(uri)).text()).toBe('ip');
      expect(systemLookup).toHaveBeenCalledTimes(1);
      now += 47 * MIN;
      expect(await (await net.fetch(uri)).text()).toBe('ip');
      expect(systemLookup).toHaveBeenCalledTimes(1); // não sondou de novo
      expect(normal).not.toHaveBeenCalled();
      expect(resolve).toHaveBeenCalledTimes(2); // renovação disparada, sem esperar
    } finally { await net.close(); }
  });

  it('a renovação em segundo plano é uma só, mesmo com várias buscas juntas', async () => {
    let now = 0;
    let calls = 0;
    const resolve = vi.fn((): Promise<Answer> => (++calls === 1
      ? Promise.resolve({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' })
      : new Promise(() => {})));
    const f = vi.fn(async (_i: unknown, init?: Init) => { if (!init?.dispatcher) throw dnsError(); return new Response('ok'); });
    const net = createSourceNetwork({ resolve, now: () => now, fetch: f as typeof fetch });
    try {
      await net.fetch(uri);
      now += 2 * 60 * MIN;
      await Promise.all([net.fetch(uri), net.fetch(uri), net.fetch(uri)]);
      expect(resolve).toHaveBeenCalledTimes(2);
    } finally { await net.close(); }
  });

  it('IP antigo recusando conexão: espera o endereço novo e tenta uma vez', async () => {
    let now = 0;
    let fresh = false;
    const resolve = vi.fn(async (): Promise<Answer> => ({ addresses: [fresh ? '104.21.76.221' : '104.21.76.220'], ttl: 60, provider: 'falso' }));
    let first = true;
    const f = vi.fn(async (_i: unknown, init?: Init) => {
      if (!init?.dispatcher) throw dnsError();
      if (fresh && first) { first = false; throw refused(); } // o IP antigo saiu do ar
      return new Response('ok');
    });
    const net = createSourceNetwork({ resolve, now: () => now, fetch: f as typeof fetch });
    try {
      await net.fetch(uri);
      now += 3 * 60 * MIN; fresh = true;
      expect((await net.fetch(uri)).status).toBe(200);
      expect(resolve).toHaveBeenCalledTimes(2);
    } finally { await net.close(); }
  });

  it('24 h sem uso (👤 14/11): esquece e volta a tentar o DNS da rede primeiro', async () => {
    let now = 0;
    const normal = vi.fn();
    const resolve = vi.fn(async (): Promise<Answer> => ({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => { if (!init?.dispatcher) { normal(); throw dnsError(); } return new Response('ok'); });
    const net = createSourceNetwork({ resolve, now: () => now, fetch: f as typeof fetch });
    try {
      await net.fetch(uri);
      now += 23 * 60 * MIN; await net.fetch(uri);
      expect(normal).toHaveBeenCalledTimes(1);
      now += 24 * 60 * MIN + 1; await net.fetch(uri);
      expect(normal).toHaveBeenCalledTimes(2);
    } finally { await net.close(); }
  });

  it('parado não gera tráfego: sem buscas, nenhuma consulta DNS em segundo plano', async () => {
    vi.useFakeTimers();
    const resolve = vi.fn(async (): Promise<Answer> => ({ addresses: ['104.21.76.220'], ttl: 30, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => { if (!init?.dispatcher) throw dnsError(); return new Response('ok'); });
    const net = createSourceNetwork({ resolve, fetch: f as typeof fetch });
    try {
      await net.fetch(uri);
      await vi.advanceTimersByTimeAsync(48 * 60 * MIN);
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(f).toHaveBeenCalledTimes(2); // a tentativa normal + a do IP; nada depois
    } finally { await net.close(); }
  });
});

describe('DNS do sistema lento para todos os hosts (log do usuário, 14/11)', () => {
  it('buscas simultâneas ao mesmo host: uma sondagem e um aviso só', async () => {
    const onSlowDns = vi.fn();
    const systemLookup = vi.fn(() => new Promise<void>(() => {}));
    const resolve = vi.fn(async (): Promise<Answer> => ({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => new Response(init?.dispatcher ? 'ip' : 'normal'));
    const net = createSourceNetwork({ resolve, systemLookup, slowDnsMs: 20, onSlowDns, fetch: f as typeof fetch });
    try {
      const all = await Promise.all([1, 2, 3, 4].map(() => net.fetch(uri).then(r => r.text())));
      expect(all).toEqual(['ip', 'ip', 'ip', 'ip']);
      expect(systemLookup).toHaveBeenCalledTimes(1);
      expect(onSlowDns).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledTimes(1);
    } finally { await net.close(); }
  });

  it('o DoH fala com o resolvedor pelo IP oficial: não depende do DNS do sistema para achar dns.google', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const host = new URL(String(input)).hostname;
      if (host === 'dns.google') {
        if (!init?.dispatcher) return new Promise<Response>(() => {}); // getaddrinfo de dns.google travado
        return Response.json({ Status: 0, Answer: [{ type: 1, data: '104.21.76.220', TTL: 60 }] });
      }
      if (!init?.dispatcher) throw dnsError();
      return new Response('ok');
    });
    const net = createSourceNetwork({ fetch: f as typeof fetch });
    try {
      const t0 = Date.now();
      expect((await net.fetch(uri)).status).toBe(200);
      expect(Date.now() - t0).toBeLessThan(500);
    } finally { await net.close(); }
  });

  it('metadados e legendas também limitam o DNS do sistema (Cinemeta: metadados:TIMEOUT após reiniciar)', () => {
    for (const file of ['../src/meta.ts', '../src/subtitles.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toMatch(/systemLookup/);
    }
  });
});

describe('redirecionamento pelo agente do DoH (bateria 14/11: v3-cinemeta → cinemeta-live)', () => {
  it('o lookup só usa DoH para hosts da lista; fora dela (e TorBox sempre) vai ao DNS do sistema', async () => {
    const resolve = vi.fn(async (): Promise<Answer> => ({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' }));
    let lookup!: import('node:net').LookupFunction;
    const net = createSourceNetwork({ resolve, hosts: ['site.test'], agentFactory: l => { lookup = l; return new Agent(); } });
    const ask = (host: string) => new Promise<{ err: unknown; addr: unknown }>(done => lookup(host, {}, (err, addr) => done({ err, addr })));
    try {
      expect((await ask('site.test')).addr).toBe('104.21.76.220');
      for (const host of ['api.torbox.app', 'localhost']) {
        await ask(host);
      }
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith('site.test');
    } finally { await net.close(); }
  });
});
