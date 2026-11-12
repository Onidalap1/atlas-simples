import { Agent } from 'undici';
import { event } from './trace.js';
import { isIP, type LookupFunction } from 'node:net';

type Fetch = typeof fetch;
interface DnsAnswer { addresses: string[]; ttl: number; provider: string; }
export interface DnsRecovery { provider: string; checkedAt: string; }
interface Options {
  fetch?: Fetch;
  resolve?: (hostname: string) => Promise<DnsAnswer>;
  agentFactory?: (lookup: LookupFunction) => Agent;
}
const RESOLVERS = [
  { name: 'Google', host: 'dns.google', ip: '8.8.8.8', path: '/resolve' },
  { name: 'Cloudflare', host: 'cloudflare-dns.com', ip: '1.1.1.1', path: '/dns-query' },
];

export class DnsRecoveryError extends Error {
  constructor() { super('O DNS da rede falhou e não foi possível recuperar o domínio via DNS sobre HTTPS (Google/Cloudflare).');this.name='DnsRecoveryError'; }
}

/** Só conecta a endereços IPv4 públicos retornados pelos resolvedores HTTPS. */
export function publicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a = 0, b = 0, c = 0] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99)
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
    || (a === 203 && b === 0 && c === 113));
}

export function dnsFailure(error: unknown, hostname?: string): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as { code?: string; hostname?: string; cause?: unknown; errors?: unknown[] };
  if ((failure.code === 'ENOTFOUND' || failure.code === 'EAI_AGAIN') && (!hostname || !failure.hostname || failure.hostname === hostname)) return true;
  return dnsFailure(failure.cause, hostname) || (Array.isArray(failure.errors) && failure.errors.some(item => dnsFailure(item, hostname)));
}

function withAbort<T>(job: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return job;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    job.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Recuperação restrita às consultas dos sites; não muda DNS global, TLS, TMDB ou TorBox. */
export function createSourceNetwork(options: Options = {}) {
  const request = options.fetch ?? fetch;
  const cache = new Map<string, DnsAnswer & { until: number }>();
  const pending = new Map<string, Promise<DnsAnswer>>();
  const recovered = new Map<string, DnsRecovery & { until: number }>();
  let bootstrap: Agent | undefined;

  const lookup: LookupFunction = (hostname, settings, callback) => {
    resolve(hostname).then(answer => {
      if (settings.family === 6) return callback(Object.assign(new Error('DNS IPv4 indisponível para uma conexão IPv6.'), { code: 'ENOTFOUND' }), '');
      if (settings.all) callback(null, answer.addresses.map(address => ({ address, family: 4 })));
      else callback(null, answer.addresses[0]!, 4);
    }, error => callback(error, ''));
  };
  const agent = options.agentFactory?.(lookup) ?? new Agent({ connect: { lookup }, connections: 6 });

  // Se até o nome do resolvedor falhar, seus IPs oficiais servem de bootstrap.
  // A URL, Host, SNI e validação do certificado continuam usando o domínio HTTPS.
  function bootstrapAgent(): Agent {
    bootstrap ??= new Agent({ connect: { lookup: (hostname, settings, callback) => {
      const resolver = RESOLVERS.find(value => value.host === hostname);
      if (!resolver) return callback(Object.assign(new Error('Resolvedor desconhecido.'), { code: 'ENOTFOUND' }), '');
      if (settings.all) callback(null, [{ address: resolver.ip, family: 4 }]);
      else callback(null, resolver.ip, 4);
    } } });
    return bootstrap;
  }

  async function queryDns(hostname: string): Promise<DnsAnswer> {
    if (!/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]+$/i.test(hostname) || hostname.length > 253) throw new DnsRecoveryError();
    for (const resolver of RESOLVERS) {
      try {
        const url = new URL(`https://${resolver.host}${resolver.path}`);
        url.searchParams.set('name', hostname); url.searchParams.set('type', 'A');
        const init: RequestInit = { signal: AbortSignal.timeout(2500), headers: { Accept: 'application/dns-json' }, redirect: 'error' };
        let response: Response;
        try { response = await request(url, init); }
        catch (error) {
          if (!dnsFailure(error, resolver.host)) throw error;
          response = await request(url, { ...init, dispatcher: bootstrapAgent() } as RequestInit);
        }
        if (!response.ok) { await response.body?.cancel(); continue; }
        const data = await response.json() as { Status?: number; Answer?: { type?: number; data?: string; TTL?: number }[] };
        if (data.Status !== 0 || !Array.isArray(data.Answer)) continue;
        const records = data.Answer.filter(value => value.type === 1 && typeof value.data === 'string' && publicIpv4(value.data));
        if (!records.length) continue;
        const ttl = Math.max(30, Math.min(600, ...records.map(value => Number.isFinite(value.TTL) ? Number(value.TTL) : 60)));
        return { addresses: [...new Set(records.map(value => value.data!))], ttl, provider: resolver.name };
      } catch { /* tenta o próximo resolvedor; não expõe erros ou URLs externas */ }
    }
    throw new DnsRecoveryError();
  }

  async function resolve(hostname: string): Promise<DnsAnswer> {
    const cached = cache.get(hostname);
    if (cached && cached.until > Date.now()) return cached;
    let job = pending.get(hostname);
    if (!job) {
      job = (options.resolve ?? queryDns)(hostname).then(answer => {
        if (cache.size >= 256) cache.delete(cache.keys().next().value!);
        cache.set(hostname, { ...answer, until: Date.now() + answer.ttl * 1000 });
        return answer;
      }).finally(() => pending.delete(hostname));
      pending.set(hostname, job);
    }
    return job;
  }

  const sourceFetch: Fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.protocol !== 'https:' || isIP(url.hostname)) return request(input, init);
    const previous = recovered.get(url.hostname);
    const reused=!!previous && previous.until>Date.now();
    if (!previous || previous.until <= Date.now()) {
      try { return await request(input, init); }
      catch (error) { if (!dnsFailure(error, url.hostname)) throw error; }
    }
    init?.signal?.throwIfAborted();
    const answer = await withAbort(resolve(url.hostname), init?.signal);
    event('dns',reused?'DNS_HTTPS_REUSED':'DNS_HTTPS_RESOLVED','accepted');
    init?.signal?.throwIfAborted();
    if (recovered.size >= 256) recovered.delete(recovered.keys().next().value!);
    recovered.set(url.hostname, { provider: answer.provider, checkedAt: new Date().toISOString(), until: Date.now() + answer.ttl * 1000 });
    // Agent apenas resolve o IP: a URL original e a validação HTTPS são preservadas.
    return request(input, { ...init, dispatcher: agent } as RequestInit);
  };

  return {
    fetch: sourceFetch,
    recovery(hostname: string): DnsRecovery | undefined {
      const value = recovered.get(hostname);
      return value && value.until > Date.now() ? { provider: value.provider, checkedAt: value.checkedAt } : undefined;
    },
    async close() { await Promise.all([agent.close(), bootstrap?.close()]); },
  };
}

const sourceNetwork = createSourceNetwork();
export const sourceFetch = sourceNetwork.fetch;
export const sourceDnsRecovery = sourceNetwork.recovery;
