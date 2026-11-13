import { lookup } from 'node:dns/promises';
import { createSourceNetwork } from './network.js';

/** Falha de uma fonte com rótulo seguro para o log: BLOQUEADO (403), HTTP_503, RESPOSTA_GRANDE... */
export class SourceError extends Error {
  constructor(readonly code: string) { super(code); this.name = 'SourceError'; }
}

let log: ((line: string) => void) | undefined;
/** O cli liga o aviso "DNS recuperado" no log. */
export function setSourceLog(fn: ((line: string) => void) | undefined) { log = fn; }

// Só as fontes passam por aqui: se o DNS da operadora falhar, recupera por DNS sobre HTTPS.
// TorBox e metadados usam o fetch global e nunca entram nesse caminho.
const network = createSourceNetwork({
  onRecover: (host, provider) => log?.(`dns: ${host} recuperado via ${provider}`),
  onReset: (host, step) => log?.(`rede: ${host} ECONNRESET, tentando ${step}`),
  // getaddrinfo com limite: se a operadora demorar mais de 1 s (medido: ~3 s para dizer ENOTFOUND), vai ao DoH.
  systemLookup: host => lookup(host),
  onSlowDns: (host, ms) => log?.(`dns: ${host} lento (>${ms}ms), recuperando via DoH`),
});
export const sourceFetch: typeof fetch = network.fetch;

/**
 * Aquecimento: um HEAD na origem pelo mesmo caminho das fontes. Se o DNS da rede falhar, já recupera por DoH
 * e deixa o host lembrado (network.ts), então a 1ª busca não paga o getaddrinfo lento. Só leitura; 403 vira BLOQUEADO.
 */
export async function warmOrigin(origin: string, signal: AbortSignal, f: typeof fetch = sourceFetch): Promise<void> {
  const res = await f(new URL('/', origin), { method: 'HEAD', signal, headers: { 'User-Agent': 'AtlasSimples/0.1' } });
  await res.body?.cancel();
  if (res.status === 403) throw new SourceError('BLOQUEADO');
}

/** GET com prazo próprio e limite de tamanho. Nada de navegador nem de contornar bloqueio (403 vira BLOQUEADO). */
export async function getText(url: string, signal: AbortSignal, accept = '*/*', maxBytes = 3_000_000, f: typeof fetch = sourceFetch): Promise<string> {
  const res = await f(url, { signal, headers: { Accept: accept, 'User-Agent': 'AtlasSimples/0.1' } });
  if (!res.ok) { await res.body?.cancel(); throw new SourceError(res.status === 403 ? 'BLOQUEADO' : `HTTP_${res.status}`); }
  const text = await res.text();
  if (text.length > maxBytes) throw new SourceError('RESPOSTA_GRANDE');
  return text;
}
