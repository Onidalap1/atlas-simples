import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createSourceNetwork } from '../src/sources/network.js';

/** Medido na rede do usuário (13/11): o getaddrinfo às vezes leva ~3 s só para dizer ENOTFOUND. */
type Init = RequestInit & { dispatcher?: unknown };
const dnsError = () => new TypeError('fetch failed', { cause: Object.assign(new Error('DNS'), { code: 'ENOTFOUND', hostname: 'site.test' }) });
const uri = 'https://site.test/?s=Titulo';

describe('DNS do sistema lento não segura a busca', () => {
  it('getaddrinfo demorando mais que o limite: vai ao DoH sem esperar o ENOTFOUND', async () => {
    const normal = vi.fn();
    const systemLookup = vi.fn(() => new Promise<void>(() => {})); // nunca responde
    const resolve = vi.fn(async () => ({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => { if (!init?.dispatcher) { normal(); throw dnsError(); } return new Response('ip'); });
    const net = createSourceNetwork({ resolve, systemLookup, slowDnsMs: 20, fetch: f as typeof fetch });
    try {
      const t0 = Date.now();
      expect(await (await net.fetch(uri)).text()).toBe('ip');
      expect(Date.now() - t0).toBeLessThan(500);
      expect(normal).not.toHaveBeenCalled();
      expect(systemLookup).toHaveBeenCalledWith('site.test');
    } finally { await net.close(); }
  });

  it('getaddrinfo falhando rápido: vai ao DoH; respondendo: caminho normal, sem DoH', async () => {
    const resolve = vi.fn(async () => ({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' }));
    const f = vi.fn(async (_i: unknown, init?: Init) => new Response(init?.dispatcher ? 'ip' : 'normal'));
    const falha = createSourceNetwork({ resolve, systemLookup: async () => { throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); }, fetch: f as typeof fetch });
    const ok = createSourceNetwork({ resolve, systemLookup: async () => {}, fetch: f as typeof fetch });
    try {
      expect(await (await falha.fetch(uri)).text()).toBe('ip');
      expect(await (await ok.fetch('https://outro.test/')).text()).toBe('normal');
      expect(resolve).toHaveBeenCalledTimes(1);
    } finally { await falha.close(); await ok.close(); }
  });

  it('DNS do sistema lento e DoH fora do ar: ainda tenta o caminho normal', async () => {
    const resolve = vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'DNS_ERROR' }); });
    const f = vi.fn(async (_i: unknown, init?: Init) => new Response(init?.dispatcher ? 'ip' : 'normal'));
    const net = createSourceNetwork({ resolve, systemLookup: () => new Promise(() => {}), slowDnsMs: 10, fetch: f as typeof fetch });
    try {
      expect(await (await net.fetch(uri)).text()).toBe('normal');
    } finally { await net.close(); }
  });

  it('erro do lookup que não é de DNS: segue o caminho normal (não decide nada)', async () => {
    const resolve = vi.fn();
    const f = vi.fn(async () => new Response('normal'));
    const net = createSourceNetwork({ resolve, systemLookup: async () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); }, fetch: f as typeof fetch });
    try {
      expect(await (await net.fetch(uri)).text()).toBe('normal');
      expect(resolve).not.toHaveBeenCalled();
    } finally { await net.close(); }
  });

  it('as fontes (http.ts) ligam o limite do DNS do sistema', () => {
    const http = readFileSync(new URL('../src/sources/http.ts', import.meta.url), 'utf8');
    expect(http).toMatch(/systemLookup/);
  });
});

