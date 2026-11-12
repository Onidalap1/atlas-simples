import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import { Agent } from 'undici';
import { createSourceNetwork, dnsFailure, DnsRecoveryError, publicIpv4 } from '../src/sources/network.js';
import { key, cert } from './fixtures/dns-tls.js';

/**
 * DNS sobre HTTPS SÓ para as fontes. Especificação: referencia-antiga/test/source-network.test.ts.
 * O "resolvedor falso" é o próprio fetch simulado que responde como dns.google / cloudflare-dns.com.
 */
const dnsError = (hostname = 'site.test', code = 'ENOTFOUND') => new TypeError('fetch failed', { cause: Object.assign(new Error('DNS'), { code, hostname }) });
const answer = (ip = '104.21.76.220', ttl = 60) => Response.json({ Status: 0, Answer: [{ type: 1, data: ip, TTL: ttl }] });
const uri = 'https://site.test/?s=Titulo';
type Init = RequestInit & { dispatcher?: unknown };
const isDoh = (input: unknown) => /dns\.google|cloudflare-dns\.com/.test(String(input));

describe('DNS sobre HTTPS restrito às fontes', () => {
  it('conexão normal funcionando: não consulta DNS público', async () => {
    const f = vi.fn(async () => new Response('normal'));
    const resolve = vi.fn();
    const net = createSourceNetwork({ fetch: f as typeof fetch, resolve });
    try {
      expect(await (await net.fetch(uri)).text()).toBe('normal');
      expect(resolve).not.toHaveBeenCalled();
      expect(f).toHaveBeenCalledTimes(1);
    } finally { await net.close(); }
  });

  it.each(['ENOTFOUND', 'EAI_AGAIN'])('falha de DNS (%s): recupera pelo Google, mantém URL e cabeçalhos e reaproveita o cache', async code => {
    const onRecover = vi.fn();
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const url = new URL(String(input));
      if (url.hostname === 'dns.google') {
        expect(url.searchParams.get('name')).toBe('site.test');
        expect(url.searchParams.get('type')).toBe('A');
        return answer();
      }
      if (!init?.dispatcher) throw dnsError('site.test', code);
      expect(String(input)).toBe(uri); // a URL original (e portanto Host/SNI) não muda
      expect(init.headers).toEqual({ Accept: 'text/html' });
      return new Response('recuperado');
    });
    const net = createSourceNetwork({ fetch: f as typeof fetch, onRecover });
    try {
      for (let i = 0; i < 2; i++) expect(await (await net.fetch(uri, { headers: { Accept: 'text/html' } })).text()).toBe('recuperado');
      expect(f.mock.calls.filter(([u]) => isDoh(u))).toHaveLength(1); // 2ª vez usa o cache
      expect(onRecover).toHaveBeenCalledTimes(1);
      expect(onRecover).toHaveBeenCalledWith('site.test', 'Google');
    } finally { await net.close(); }
  });

  it('se o Google não devolver IP público, tenta a Cloudflare', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const host = new URL(String(input)).hostname;
      if (host === 'dns.google') return answer('127.0.0.1');
      if (host === 'cloudflare-dns.com') return answer('172.67.201.121');
      if (!init?.dispatcher) throw dnsError();
      return new Response('ok');
    });
    const onRecover = vi.fn();
    const net = createSourceNetwork({ fetch: f as typeof fetch, onRecover });
    try {
      expect((await net.fetch(uri)).status).toBe(200);
      expect(onRecover).toHaveBeenCalledWith('site.test', 'Cloudflare');
    } finally { await net.close(); }
  });

  it('IP privado, loopback e link-local são recusados: nada é conectado', async () => {
    for (const ip of ['10.0.0.5', '127.0.0.1', '192.168.1.10', '169.254.169.254', '172.16.0.1']) {
      let connected = false;
      const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
        if (isDoh(input)) return answer(ip);
        if (!init?.dispatcher) throw dnsError();
        connected = true;
        return new Response('NÃO DEVIA CONECTAR');
      });
      const net = createSourceNetwork({ fetch: f as typeof fetch });
      try {
        await expect(net.fetch(uri)).rejects.toBeInstanceOf(DnsRecoveryError);
        expect(connected, ip).toBe(false);
      } finally { await net.close(); }
    }
  });

  it('publicIpv4: só IPv4 público', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'bad']) expect(publicIpv4(ip)).toBe(false);
    for (const ip of ['8.8.8.8', '1.1.1.1', '104.21.76.220', '172.67.201.121']) expect(publicIpv4(ip)).toBe(true);
  });

  it('TTL: dentro do prazo reaproveita; depois do prazo consulta de novo', async () => {
    let now = 1_000_000;
    const resolve = vi.fn(async () => ({ addresses: ['104.21.76.220'], ttl: 30, provider: 'falso' }));
    const net = createSourceNetwork({ resolve, now: () => now, fetch: (async (_i: unknown, init?: Init) => { if (!init?.dispatcher) throw dnsError(); return new Response('ok'); }) as typeof fetch });
    try {
      await net.fetch(uri); now += 29_000; await net.fetch(uri);
      expect(resolve).toHaveBeenCalledTimes(1);
      now += 2_000; await net.fetch(uri);
      expect(resolve).toHaveBeenCalledTimes(2);
    } finally { await net.close(); }
  });

  it('TTL vindo do resolvedor é limitado entre 30 s e 10 min', async () => {
    let now = 0;
    const calls = { n: 0 };
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      if (isDoh(input)) { calls.n++; return answer('104.21.76.220', 1); } // TTL de 1 s vira 30 s
      if (!init?.dispatcher) throw dnsError();
      return new Response('ok');
    });
    const net = createSourceNetwork({ fetch: f as typeof fetch, now: () => now });
    try {
      await net.fetch(uri); now += 20_000; await net.fetch(uri);
      expect(calls.n).toBe(1);
      now += 11_000; await net.fetch(uri);
      expect(calls.n).toBe(2);
    } finally { await net.close(); }
  });

  it('resolvedores fora do ar: erro DNS_ERROR sem expor mensagem externa', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      if (isDoh(input)) throw new TypeError('fetch failed', { cause: Object.assign(new Error('mensagem-privada-do-upstream'), { code: 'ECONNREFUSED' }) });
      throw dnsError();
    });
    const net = createSourceNetwork({ fetch: f as typeof fetch });
    try {
      const error = await net.fetch(uri).catch(e => e);
      expect(error).toBeInstanceOf(DnsRecoveryError);
      expect(error.code).toBe('DNS_ERROR');
      expect(String(error.message)).not.toContain('mensagem-privada');
    } finally { await net.close(); }
  });

  it('se até o nome do resolvedor falhar no DNS da operadora, usa o IP oficial dele (bootstrap)', async () => {
    const f = vi.fn(async (input: string | URL | Request, init?: Init) => {
      const host = new URL(String(input)).hostname;
      if (host === 'dns.google') {
        if (!init?.dispatcher) throw dnsError('dns.google');
        return answer();
      }
      if (!init?.dispatcher) throw dnsError();
      return new Response('ok');
    });
    const net = createSourceNetwork({ fetch: f as typeof fetch });
    try { expect((await net.fetch(uri)).status).toBe(200); } finally { await net.close(); }
  });

  it('não usa DNS alternativo para 403 (Cloudflare), erro de certificado nem recusa de conexão', async () => {
    for (const scenario of ['403', 'certificado', 'recusada']) {
      const resolve = vi.fn();
      const error = new TypeError('fetch failed', { cause: { code: scenario === 'recusada' ? 'ECONNREFUSED' : 'CERT_HAS_EXPIRED' } });
      const net = createSourceNetwork({ resolve, fetch: (async () => { if (scenario === '403') return new Response('', { status: 403 }); throw error; }) as typeof fetch });
      try {
        if (scenario === '403') expect((await net.fetch(uri)).status).toBe(403);
        else await expect(net.fetch(uri)).rejects.toBe(error);
        expect(resolve).not.toHaveBeenCalled();
      } finally { await net.close(); }
    }
  });

  it('DNS de OUTRO host na causa não dispara a recuperação deste', () => {
    expect(dnsFailure(dnsError('outro.test'), 'site.test')).toBe(false);
    expect(dnsFailure({ cause: { errors: [{ code: 'EAI_AGAIN' }] } })).toBe(true);
  });

  it('só HTTPS e só nomes: IP literal e http seguem o caminho normal', async () => {
    const resolve = vi.fn();
    const f = vi.fn(async () => { throw dnsError('x'); });
    const net = createSourceNetwork({ fetch: f as unknown as typeof fetch, resolve });
    try {
      await expect(net.fetch('http://site.test/')).rejects.toBeInstanceOf(TypeError);
      await expect(net.fetch('https://104.21.76.220/')).rejects.toBeInstanceOf(TypeError);
      expect(resolve).not.toHaveBeenCalled();
    } finally { await net.close(); }
  });

  it('buscas simultâneas dividem a consulta DNS e o cancelamento é respeitado', async () => {
    let release!: (v: { addresses: string[]; ttl: number; provider: string }) => void;
    const resolve = vi.fn(() => new Promise<{ addresses: string[]; ttl: number; provider: string }>(done => { release = done; }));
    const net = createSourceNetwork({ resolve, fetch: (async (_i: unknown, init?: Init) => { if (!init?.dispatcher) throw dnsError(); return new Response('ok'); }) as typeof fetch });
    try {
      const controller = new AbortController();
      const cancelled = net.fetch(uri, { signal: controller.signal });
      const other = net.fetch(uri);
      await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));
      controller.abort(new Error('cancelado'));
      await expect(cancelled).rejects.toThrow('cancelado');
      release({ addresses: ['104.21.76.220'], ttl: 60, provider: 'falso' });
      expect((await other).status).toBe(200);
    } finally { await net.close(); }
  });
});

describe('HTTPS de verdade depois do DNS simulado', () => {
  let host: string | undefined, sni: string | undefined, port: number;
  const server = createServer({ key, cert }, (req, res) => { host = req.headers.host; sni = (req.socket as TLSSocket).servername || undefined; res.end('HTTPS preservado'); });
  beforeAll(async () => { await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port; });
  afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

  it('preserva Host e SNI e continua recusando certificado de outro domínio', async () => {
    const net = createSourceNetwork({
      fetch: (async (input: string | URL | Request, init?: Init) => { if (!init?.dispatcher) throw dnsError(new URL(String(input)).hostname); return fetch(input, init); }) as typeof fetch,
      // só o resolvedor dos testes devolve loopback; em produção esse IP é recusado (teste acima)
      resolve: async () => ({ addresses: ['127.0.0.1'], ttl: 60, provider: 'falso' }),
      agentFactory: lookup => new Agent({ connect: { lookup, ca: cert } }),
    });
    try {
      expect(await (await net.fetch(`https://dns-recovery.test:${port}/`)).text()).toBe('HTTPS preservado');
      expect(host).toBe(`dns-recovery.test:${port}`);
      expect(sni).toBe('dns-recovery.test');
      await expect(net.fetch(`https://wrong-dns.test:${port}/`)).rejects.toMatchObject({ cause: { code: 'ERR_TLS_CERT_ALTNAME_INVALID' } });
    } finally { await net.close(); }
  });
});

describe('o DNS alternativo não vaza para o TorBox', () => {
  it('TorBox, /play, handler e servidor continuam no fetch global', () => {
    for (const file of ['torbox.ts', 'play.ts', 'handler.ts', 'server.ts']) {
      expect(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'), file).not.toMatch(/network\.js|sourceFetch|sources\/http|metaFetch/);
    }
  });

  it('metadados usam a recuperação SÓ com a lista de hosts (Cinemeta e Kitsu)', () => {
    const meta = readFileSync(new URL('../src/meta.ts', import.meta.url), 'utf8');
    expect(meta).not.toMatch(/sources\/http|sourceFetch/);
    const calls = meta.match(/createSourceNetwork\(\{[^]*?\}\)/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('hosts: META_HOSTS');
  });
});

describe('conexão reiniciada (ECONNRESET) no IP recuperado', () => {
  // Cada conexão guarda o IP "público" que o lookup escolheu; o servidor local reseta conforme a regra do teste.
  let target = '', port: number, resetWhen: (ip: string, n: number) => boolean = () => false, requests = 0;
  const seen: string[] = [];
  const server = createServer({ key, cert }, (req, res) => {
    const ip = (req.socket as TLSSocket & { target?: string }).target ?? '';
    seen.push(ip);
    // RST de verdade no TCP por baixo do TLS: o cliente vê `read ECONNRESET`, como no log do usuário
    if (resetWhen(ip, ++requests)) { (req.socket as TLSSocket & { _parent: { resetAndDestroy(): void } })._parent.resetAndDestroy(); return; }
    res.end(`ok ${ip}`);
  });
  server.on('secureConnection', socket => { (socket as TLSSocket & { target?: string }).target = target; });
  beforeAll(async () => { await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port; });
  afterAll(async () => { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); });

  const make = (addresses: string[], onReset = vi.fn()) => createSourceNetwork({
    fetch: (async (input: string | URL | Request, init?: Init) => { if (!init?.dispatcher) throw dnsError(new URL(String(input)).hostname); return fetch(input, init); }) as typeof fetch,
    resolve: async () => ({ addresses, ttl: 60, provider: 'falso' }),
    // "IPs públicos" de mentira: o lookup anota qual foi escolhido e conecta no servidor local
    agentFactory: lookup => new Agent({ connect: { ca: cert, lookup: ((h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => lookup(h, o as never, ((err: unknown, addr: unknown, fam?: number) => {
      if (err) return cb(err, '', 0);
      const list = Array.isArray(addr) ? addr as { address: string }[] : undefined;
      target = list ? list[0]!.address : String(addr);
      if (list) cb(null, list.map(() => ({ address: '127.0.0.1', family: 4 }))); else cb(null, '127.0.0.1', fam ?? 4);
    }) as never)) as never } }),
    onReset,
  });

  it('reset na primeira tentativa: abre uma conexão nova e responde', async () => {
    requests = 0; seen.length = 0; resetWhen = (_ip, n) => n === 1;
    const onReset = vi.fn();
    const net = make(['192.0.2.1', '192.0.2.2'], onReset);
    try {
      expect(await (await net.fetch(`https://dns-recovery.test:${port}/`)).text()).toBe('ok 192.0.2.1');
      expect(onReset).toHaveBeenCalledWith('dns-recovery.test', 'nova conexão');
    } finally { await net.close(); }
  });

  it('IP que sempre reseta: tenta conexão nova e depois o outro IP', async () => {
    requests = 0; seen.length = 0; resetWhen = ip => ip === '192.0.2.1';
    const onReset = vi.fn();
    const net = make(['192.0.2.1', '192.0.2.2'], onReset);
    try {
      expect(await (await net.fetch(`https://dns-recovery.test:${port}/`)).text()).toBe('ok 192.0.2.2');
      expect(seen).toEqual(['192.0.2.1', '192.0.2.1', '192.0.2.2']);
      expect(onReset.mock.calls.map(c => c[1])).toEqual(['nova conexão', 'outro IP']);
    } finally { await net.close(); }
  });

  it('tudo resetando: devolve o erro, sem laço infinito', async () => {
    requests = 0; seen.length = 0; resetWhen = () => true;
    const net = make(['192.0.2.1', '192.0.2.2']);
    try {
      const error = await net.fetch(`https://dns-recovery.test:${port}/`).catch(e => e);
      expect(error).toBeInstanceOf(TypeError);
      expect(seen).toHaveLength(3);
    } finally { await net.close(); }
  });

  it('POST não é repetido', async () => {
    requests = 0; seen.length = 0; resetWhen = () => true;
    const net = make(['192.0.2.1', '192.0.2.2']);
    try {
      await expect(net.fetch(`https://dns-recovery.test:${port}/`, { method: 'POST', body: 'x' })).rejects.toBeInstanceOf(TypeError);
      expect(seen).toHaveLength(1);
    } finally { await net.close(); }
  });
});
