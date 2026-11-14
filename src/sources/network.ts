import { lookup as systemDns } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { Agent } from 'undici';

/**
 * DNS sobre HTTPS quando o DNS da operadora não resolve o nome:
 * pergunta ao Google/Cloudflare por HTTPS e conecta ao IP público devolvido. A URL, o cabeçalho Host,
 * o SNI e a validação do certificado continuam sendo os do domínio original: só o `lookup` muda.
 * Usado pelas fontes (sources/http.ts) e pelos metadados (meta.ts, só Cinemeta, Kitsu e TMDB via `hosts`). TorBox nunca.
 * Especificação: referencia-antiga/src/source-network.ts.
 */
type Fetch = typeof fetch;
interface DnsAnswer { addresses: string[]; ttl: number; provider: string }
interface Options {
  fetch?: Fetch;
  resolve?: (hostname: string) => Promise<DnsAnswer>;
  agentFactory?: (lookup: LookupFunction) => Agent;
  now?: () => number;
  /** Avisado quando uma consulta DoH deu certo (não a cada uso do cache). */
  onRecover?: (hostname: string, provider: string) => void;
  /** Avisado quando a conexão pelo IP recuperado foi reiniciada (ECONNRESET) e vai tentar de novo. */
  onReset?: (hostname: string, step: 'nova conexão' | 'outro IP') => void;
  /**
   * DNS do sistema, consultado antes do fetch com limite de `slowDnsMs` (padrão 1 s). Se falhar por DNS ou
   * demorar mais que isso, vai direto ao DoH (o getaddrinfo da operadora às vezes leva ~3 s para dizer ENOTFOUND).
   * Sem isso, o próprio fetch descobre a falha (metadados).
   */
  systemLookup?: (hostname: string) => Promise<unknown>;
  slowDnsMs?: number;
  /** Avisado quando o DNS do sistema passou do limite e a recuperação começou sem esperá-lo. */
  onSlowDns?: (hostname: string, ms: number) => void;
  /** Só estes nomes podem ser recuperados (metadados). Sem a lista: qualquer nome (fontes). */
  hosts?: readonly string[];
}

/** TorBox nunca passa por aqui, nem se alguém o puser em `hosts`. */
const NEVER = /(^|\.)torbox\.app$/i;
const RESET_CODES = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);
/**
 * Host que já precisou de DoH fica lembrado por 24 h desde o último uso (👤 14/11; antes 30 min), não só pelo TTL:
 * medido na rede do usuário, o getaddrinfo às vezes leva ~3 s só para dizer ENOTFOUND, e depois de ~47 min parado
 * todas as fontes voltaram a pagar a sondagem (1ª busca 6,9 s). Dentro da janela, com o TTL vencido, a busca usa o
 * IP antigo e renova em segundo plano (uma consulta por host). Nada roda sem busca: parado, zero tráfego.
 */
const KNOWN_MS = 24 * 60 * 60_000;
/** Erros de conexão que podem significar "o IP antigo saiu do ar": aí vale esperar o endereço novo e tentar uma vez. */
const STALE_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_TLS_CERT_ALTNAME_INVALID']);
function connectFailure(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 4) return false;
  const e = error as { code?: unknown; cause?: unknown; errors?: unknown[] };
  if (typeof e.code === 'string' && STALE_CODES.has(e.code)) return true;
  return connectFailure(e.cause, depth + 1) || (Array.isArray(e.errors) && e.errors.some(x => connectFailure(x, depth + 1)));
}

/** A conexão caiu antes da resposta (reset, socket fechado do outro lado)? Olha dentro de `cause` e de `errors`. */
export function connectionReset(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 4) return false;
  const e = error as { code?: unknown; cause?: unknown; errors?: unknown[] };
  if (typeof e.code === 'string' && RESET_CODES.has(e.code)) return true;
  return connectionReset(e.cause, depth + 1) || (Array.isArray(e.errors) && e.errors.some(x => connectionReset(x, depth + 1)));
}

/** lookup que devolve sempre o mesmo IP: para a nova tentativa num IP escolhido. */
const pinned = (ip: string): LookupFunction => (_hostname, settings, callback) => {
  if (settings.all) callback(null, [{ address: ip, family: 4 }]); else callback(null, ip, 4);
};

const RESOLVERS = [
  { name: 'Google', host: 'dns.google', ip: '8.8.8.8', path: '/resolve' },
  { name: 'Cloudflare', host: 'cloudflare-dns.com', ip: '1.1.1.1', path: '/dns-query' },
];
const DNS_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL']);

export class DnsRecoveryError extends Error {
  readonly code = 'DNS_ERROR';
  constructor() { super('O DNS da rede falhou e não foi possível recuperar o domínio via DNS sobre HTTPS.'); this.name = 'DnsRecoveryError'; }
}

/** Só IPv4 público: recusa privado, loopback, link-local, CGNAT, multicast e blocos de documentação. */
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

/** A falha é de DNS (de `hostname`, se informado)? Olha dentro de `cause` e de `errors`. */
export function dnsFailure(error: unknown, hostname?: string, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 4) return false;
  const e = error as { code?: unknown; hostname?: unknown; cause?: unknown; errors?: unknown[] };
  if (typeof e.code === 'string' && DNS_CODES.has(e.code) && (!hostname || typeof e.hostname !== 'string' || e.hostname === hostname)) return true;
  return dnsFailure(e.cause, hostname, depth + 1) || (Array.isArray(e.errors) && e.errors.some(x => dnsFailure(x, hostname, depth + 1)));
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

export function createSourceNetwork(options: Options = {}) {
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const cache = new Map<string, DnsAnswer & { until: number }>();
  const pending = new Map<string, Promise<DnsAnswer>>();
  const probing = new Map<string, Promise<'ok' | 'doh'>>();
  const recoveredUntil = new Map<string, number>();
  let bootstrap: Agent | undefined;

  // Um redirecionamento seguido por este agente (v3-cinemeta → cinemeta-live, bateria 14/11) chega aqui com OUTRO nome:
  // fora da lista (e TorBox sempre) vai ao DNS do sistema, nunca ao DoH.
  const allowed = (hostname: string) => !NEVER.test(hostname) && (!options.hosts || options.hosts.includes(hostname));
  const lookup: LookupFunction = (hostname, settings, callback) => {
    if (!allowed(hostname)) return systemDns(hostname, settings, callback);
    resolve(hostname).then(answer => {
      if (settings.family === 6) return callback(Object.assign(new Error('Sem IPv6 na recuperação.'), { code: 'ENOTFOUND' }), '');
      if (settings.all) callback(null, answer.addresses.map(address => ({ address, family: 4 })));
      else callback(null, answer.addresses[0]!, 4);
    }, error => callback(error, ''));
  };
  const agent = options.agentFactory?.(lookup) ?? new Agent({ connect: { lookup }, connections: 6 });

  // Se até o NOME do resolvedor falhar (operadora quebrada), usa o IP oficial dele; o certificado segue valendo para o nome.
  const bootstrapAgent = () => (bootstrap ??= new Agent({ connect: { lookup: (hostname, settings, callback) => {
    const r = RESOLVERS.find(v => v.host === hostname);
    if (!r) return callback(Object.assign(new Error('Resolvedor desconhecido.'), { code: 'ENOTFOUND' }), '');
    if (settings.all) callback(null, [{ address: r.ip, family: 4 }]); else callback(null, r.ip, 4);
  } } }));

  async function queryDns(hostname: string): Promise<DnsAnswer> {
    if (!/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d-]+$/i.test(hostname) || hostname.length > 253) throw new DnsRecoveryError();
    for (const r of RESOLVERS) {
      try {
        const url = new URL(`https://${r.host}${r.path}`);
        url.searchParams.set('name', hostname); url.searchParams.set('type', 'A');
        const init: RequestInit = { signal: AbortSignal.timeout(2500), headers: { Accept: 'application/dns-json' }, redirect: 'error' };
        // Pelo IP oficial primeiro: o DNS do sistema pode estar lento para TUDO (log de 14/11), inclusive dns.google.
        // Se o IP fixo não conectar (rede que o bloqueia), tenta pelo nome.
        let res: Response;
        try { res = await request(url, { ...init, dispatcher: bootstrapAgent() } as RequestInit); }
        catch (error) { if (init.signal?.aborted) throw error; res = await request(url, { ...init, signal: AbortSignal.timeout(2500) }); }
        if (!res.ok) { await res.body?.cancel(); continue; }
        const data = await res.json() as { Status?: number; Answer?: { type?: number; data?: string; TTL?: number }[] };
        if (data.Status !== 0 || !Array.isArray(data.Answer)) continue;
        const records = data.Answer.filter(v => v.type === 1 && typeof v.data === 'string' && publicIpv4(v.data));
        if (!records.length) continue;
        const ttl = Math.max(30, Math.min(600, ...records.map(v => (Number.isFinite(v.TTL) ? Number(v.TTL) : 60))));
        options.onRecover?.(hostname, r.name);
        return { addresses: [...new Set(records.map(v => v.data!))], ttl, provider: r.name };
      } catch { /* tenta o próximo resolvedor; nada do upstream sai daqui */ }
    }
    throw new DnsRecoveryError();
  }

  /** Host lembrado com TTL vencido: devolve o endereço antigo e renova em segundo plano (stale-while-revalidate). */
  function resolve(hostname: string): Promise<DnsAnswer> {
    const hit = cache.get(hostname);
    if (hit && hit.until > now()) return Promise.resolve(hit);
    if (hit && (recoveredUntil.get(hostname) ?? 0) > now()) { void refresh(hostname).catch(() => {}); return Promise.resolve(hit); }
    return refresh(hostname);
  }

  /** Uma consulta DoH por host de cada vez, juntando quem chegar enquanto ela roda. */
  function refresh(hostname: string): Promise<DnsAnswer> {
    let job = pending.get(hostname);
    if (!job) {
      job = (options.resolve ?? queryDns)(hostname).then(answer => {
        if (cache.size >= 256) cache.delete(cache.keys().next().value!);
        cache.set(hostname, { ...answer, until: now() + answer.ttl * 1000 });
        return answer;
      }).finally(() => pending.delete(hostname));
      pending.set(hostname, job);
    }
    return job;
  }

  /** 'ok' = siga o caminho normal; 'doh' = o DNS do sistema falhou ou está lento demais. */
  // Uma sondagem por host de cada vez (o log de 14/11 tinha o mesmo aviso várias vezes por fonte, em paralelo).
  function probeSystem(hostname: string, signal?: AbortSignal | null): Promise<'ok' | 'doh'> {
    const lookupSystem = options.systemLookup;
    if (!lookupSystem) return Promise.resolve('ok');
    let job = probing.get(hostname);
    if (!job) {
      const limit = options.slowDnsMs ?? 1000;
      let timer: NodeJS.Timeout | undefined;
      const slow = new Promise<'slow'>(done => { timer = setTimeout(done, limit, 'slow'); });
      const probe = lookupSystem(hostname).then(() => 'ok' as const, error => (dnsFailure(error, hostname) ? 'doh' as const : 'ok' as const));
      job = Promise.race([probe, slow]).then(result => {
        if (result === 'slow') { options.onSlowDns?.(hostname, limit); return 'doh' as const; }
        return result;
      }).finally(() => { clearTimeout(timer); probing.delete(hostname); });
      probing.set(hostname, job);
    }
    return withAbort(job, signal);
  }

  const sourceFetch: Fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.protocol !== 'https:' || isIP(url.hostname) || !allowed(url.hostname)) return request(input, init);
    const known = (recoveredUntil.get(url.hostname) ?? 0) > now();
    // O caminho normal só é pulado se o host é conhecido ou o DNS do sistema falhou/está lento.
    const triedNormal = !known && await probeSystem(url.hostname, init?.signal) === 'ok';
    if (triedNormal) {
      try { return await request(input, init); }
      catch (error) { if (!dnsFailure(error, url.hostname)) throw error; } // só DNS; 403, certificado e recusa passam direto
    }
    init?.signal?.throwIfAborted();
    let answer: DnsAnswer;
    const cached = cache.get(url.hostname);
    const stale = known && !!cached && cached.until <= now();
    try { answer = await withAbort(resolve(url.hostname), init?.signal); }
    catch (error) {
      // DoH fora do ar e o caminho normal foi pulado (host conhecido ou DNS lento): a rede pode responder, tenta.
      if (triedNormal || init?.signal?.aborted) throw error;
      recoveredUntil.delete(url.hostname);
      return request(input, init);
    }
    recoveredUntil.delete(url.hostname); // reinsere no fim: o limite de 256 descarta o menos usado
    if (recoveredUntil.size >= 256) recoveredUntil.delete(recoveredUntil.keys().next().value!);
    recoveredUntil.set(url.hostname, now() + Math.max(answer.ttl * 1000, KNOWN_MS));
    const send = (dispatcher: Agent) => request(input, { ...init, dispatcher } as RequestInit);
    try { return await send(agent); }
    catch (error) {
      if (stale && connectFailure(error)) {
        // O IP antigo pode ter saído do ar: espera a renovação (já em andamento) e tenta uma vez pelo endereço novo.
        const now0 = cache.get(url.hostname);
        const fresh = now0 && now0.until > now() ? now0 : await withAbort(refresh(url.hostname), init?.signal).catch(() => undefined);
        init?.signal?.throwIfAborted();
        if (!fresh) { recoveredUntil.delete(url.hostname); return request(input, init); } // DoH fora do ar: a rede pode ter voltado
        return send(agent);
      }
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (!connectionReset(error) || (method !== 'GET' && method !== 'HEAD')) throw error;
      // Reset antes da resposta: 1) conexão nova no mesmo IP (nada de socket reaproveitado); 2) o outro IP.
      // Cada tentativa usa um Agent próprio, fechado depois; nenhuma repete a si mesma.
      const [first, ...others] = answer.addresses;
      const steps: ['nova conexão' | 'outro IP', string][] = [['nova conexão', first!], ...others.slice(0, 1).map(ip => ['outro IP', ip] as ['outro IP', string])];
      let last = error;
      for (const [step, ip] of steps) {
        init?.signal?.throwIfAborted();
        options.onReset?.(url.hostname, step);
        const once = options.agentFactory?.(pinned(ip)) ?? new Agent({ connect: { lookup: pinned(ip) }, connections: 1 });
        try {
          const res = await send(once);
          void once.close().catch(() => {}); // fecha quando o corpo terminar de ser lido
          return res;
        } catch (retryError) {
          void once.destroy().catch(() => {});
          if (!connectionReset(retryError)) throw retryError;
          last = retryError;
        }
      }
      throw last;
    }
  };

  return { fetch: sourceFetch, async close() { await Promise.all([agent.close(), bootstrap?.close()]); } };
}
