import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import { Agent } from 'undici';
import { createSourceNetwork, dnsFailure, DnsRecoveryError, publicIpv4 } from '../src/source-network.js';
import { key, cert } from './fixtures/dns-tls.js';
import {newTrace,traces} from '../src/trace.js';

const dnsError = (hostname = 'site.test', code = 'ENOTFOUND') => new TypeError('fetch failed', { cause: Object.assign(new Error('DNS'), { code, hostname }) });
const answer = (ip = '104.21.91.97') => Response.json({ Status: 0, Answer: [{ type: 1, data: ip, TTL: 60 }] });
const uri = 'https://site.test/index.php?busca=Titulo';
type Init = RequestInit & { dispatcher?: unknown };

describe('DNS sobre HTTPS restrito aos sites', () => {
  it('expiração é nova resolução e não reutilização antiga no diagnóstico',async()=>{
    let now=1000;const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
    const resolve=vi.fn(async()=>({addresses:['104.21.91.97'],ttl:30,provider:'fixture'}));
    const network=createSourceNetwork({resolve,fetch:async(_input,init?:Init)=>{if(!init?.dispatcher)throw dnsError();return new Response('ok');}});
    try{const t=newTrace();await traces.run(t,async()=>{await network.fetch(uri);now+=31000;await network.fetch(uri);});
      expect(resolve).toHaveBeenCalledTimes(2);expect(t.decisions.filter(d=>d.code==='DNS_HTTPS_RESOLVED')).toHaveLength(2);expect(t.decisions.some(d=>d.code==='DNS_HTTPS_REUSED')).toBe(false);
    }finally{clock.mockRestore();await network.close();}
  });
  it('usa a conexão normal quando funciona e não consulta DNS público', async () => {
    const f = vi.fn(async () => new Response('normal'));
    const resolve = vi.fn();
    const network = createSourceNetwork({ fetch: f, resolve });
    try {
      expect(await (await network.fetch(uri)).text()).toBe('normal');
      expect(resolve).not.toHaveBeenCalled();
      expect(f).toHaveBeenCalledTimes(1);
      expect(network.recovery('site.test')).toBeUndefined();
    } finally { await network.close(); }
  });

  it('recupera ENOTFOUND pelo Google, mantém a URL original e reutiliza o cache', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const url = new URL(String(input));
      if (url.hostname === 'dns.google') {
        expect(url.searchParams.get('name')).toBe('site.test');
        expect(url.searchParams.get('type')).toBe('A');
        expect(init?.headers).toEqual({ Accept: 'application/dns-json' });
        return answer();
      }
      if (!init?.dispatcher) throw dnsError();
      expect(String(input)).toBe(uri);
      expect(init.headers).toEqual({ Accept: 'text/html' });
      return new Response('recuperado');
    });
    const network = createSourceNetwork({ fetch: f as typeof fetch });
    try {
      for (let i = 0; i < 2; i++) expect(await (await network.fetch(uri, { headers: { Accept: 'text/html' } })).text()).toBe('recuperado');
      expect(f.mock.calls.filter(([url]) => String(url).includes('dns.google'))).toHaveLength(1);
      expect(network.recovery('site.test')).toMatchObject({ provider: 'Google' });
      expect(f).toHaveBeenCalledTimes(4); // normal falhou, DNS, retry, nova página por conexão recuperada
    } finally { await network.close(); }
  });

  it('tenta Cloudflare se Google não devolver endereço público', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const host = new URL(String(input)).hostname;
      if (host === 'dns.google') return answer('127.0.0.1');
      if (host === 'cloudflare-dns.com') return answer();
      if (!init?.dispatcher) throw dnsError();
      return new Response('ok');
    });
    const network = createSourceNetwork({ fetch: f as typeof fetch });
    try {
      expect((await network.fetch(uri)).status).toBe(200);
      expect(network.recovery('site.test')?.provider).toBe('Cloudflare');
    } finally { await network.close(); }
  });

  it('faz bootstrap HTTPS se o nome do próprio resolvedor também falhar', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const host = new URL(String(input)).hostname;
      if (host === 'dns.google') {
        if (!init?.dispatcher) throw dnsError('dns.google');
        expect(String(input)).toContain('https://dns.google/resolve');
        return answer();
      }
      if (!init?.dispatcher) throw dnsError();
      return new Response('ok');
    });
    const network = createSourceNetwork({ fetch: f as typeof fetch });
    try { expect((await network.fetch(uri)).status).toBe(200); expect(network.recovery('site.test')?.provider).toBe('Google'); }
    finally { await network.close(); }
  });

  it('não usa DNS alternativo para HTTP 403, erro de certificado ou falha de proxy', async () => {
    for (const scenario of ['403', 'certificate', 'proxy']) {
      const resolve = vi.fn();
      const error = scenario === 'proxy' ? dnsError('proxy.test') : new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } });
      const network = createSourceNetwork({ fetch: vi.fn(async () => { if (scenario === '403') return new Response('', { status: 403 }); throw error; }), resolve });
      try {
        if (scenario === '403') expect((await network.fetch(uri)).status).toBe(403);
        else await expect(network.fetch(uri)).rejects.toBe(error);
        expect(resolve).not.toHaveBeenCalled();
      } finally { await network.close(); }
    }
  });

  it('informa falha dos dois resolvedores sem expor mensagens externas', async () => {
    const network = createSourceNetwork({ fetch: vi.fn(async input => {
      if (new URL(String(input)).hostname === 'site.test') throw dnsError();
      return Response.json({ Status: 3, text: 'private-upstream-message' });
    }) });
    try {
      await expect(network.fetch(uri)).rejects.toBeInstanceOf(DnsRecoveryError);
      await expect(network.fetch(uri)).rejects.not.toThrow('private-upstream-message');
    } finally { await network.close(); }
  });

  it('compartilha a consulta DNS entre buscas simultâneas e respeita cancelamento', async () => {
    let release!: (value: { addresses: string[]; ttl: number; provider: string }) => void;
    const resolve = vi.fn(() => new Promise<{ addresses: string[]; ttl: number; provider: string }>(done => { release = done; }));
    const f = vi.fn(async (_input: unknown, init?: Init) => { if (!init?.dispatcher) throw dnsError(); return new Response('ok'); });
    const network = createSourceNetwork({ fetch: f as typeof fetch, resolve });
    try {
      const controller = new AbortController();
      const cancelled = network.fetch(uri, { signal: controller.signal });
      const other = network.fetch(uri);
      await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
      controller.abort(new Error('cancelled'));
      await expect(cancelled).rejects.toThrow('cancelled');
      release({ addresses: ['104.21.91.97'], ttl: 60, provider: 'fixture' });
      expect((await other).status).toBe(200);
    } finally { await network.close(); }
  });

  it('rejeita endereços privados, reservados e IPv6 no fallback IPv4', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1', '::1', 'bad']) expect(publicIpv4(ip)).toBe(false);
    for (const ip of ['8.8.8.8', '1.1.1.1', '104.21.91.97', '172.67.214.237']) expect(publicIpv4(ip)).toBe(true);
    expect(dnsFailure({ cause: { errors: [{ code: 'EAI_AGAIN' }] } })).toBe(true);
  });
});

describe('conexão HTTPS real após DNS simulado', () => {
  let host: string | undefined;
  let sni: string | undefined;
  const server = createServer({ key, cert }, (req, res) => {
    host = req.headers.host;
    sni = (req.socket as TLSSocket).servername || undefined;
    res.end('HTTPS preservado');
  });
  let port: number;
  beforeAll(async () => { await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port; });
  afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

  it('preserva Host e SNI e continua recusando certificado de outro domínio', async () => {
    const network = createSourceNetwork({
      fetch: async (input, init?: Init) => {
        if (!init?.dispatcher) throw dnsError(new URL(String(input)).hostname);
        return fetch(input, init);
      },
      // Somente o resolvedor dos testes devolve loopback; produção rejeita esse endereço.
      resolve: async () => ({ addresses: ['127.0.0.1'], ttl: 60, provider: 'fixture' }),
      agentFactory: lookup => new Agent({ connect: { lookup, ca: cert } }),
    });
    try {
      const response = await network.fetch(`https://dns-recovery.test:${port}/`);
      expect(await response.text()).toBe('HTTPS preservado');
      expect(host).toBe(`dns-recovery.test:${port}`);
      expect(sni).toBe('dns-recovery.test');
      await expect(network.fetch(`https://wrong-dns.test:${port}/`)).rejects.toMatchObject({ cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } });
    } finally { await network.close(); }
  });
});
