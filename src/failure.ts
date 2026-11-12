import { dnsFailure } from './sources/network.js';

const LABEL = /^[A-Z][A-Z0-9_]{2,39}$/;

function firstCode(error: unknown, depth = 0): string | undefined {
  if (!error || typeof error !== 'object' || depth > 4) return undefined;
  const e = error as { code?: unknown; cause?: unknown; errors?: unknown[] };
  if (typeof e.code === 'string' && LABEL.test(e.code)) return e.code;
  return firstCode(e.cause, depth + 1) ?? (Array.isArray(e.errors) ? e.errors.map(x => firstCode(x, depth + 1)).find(Boolean) : undefined);
}

/**
 * A causa real de uma falha de fonte, em UM rótulo seguro para o log (DNS_ERROR, BLOQUEADO, ECONNREFUSED,
 * TIMEOUT...). Lê `error.cause.code`, mas nunca devolve mensagem, URL nem dado do usuário.
 */
export function describeFailure(error: unknown): string {
  if (!error || typeof error !== 'object') return 'erro';
  if (dnsFailure(error)) return 'DNS_ERROR';
  const code = firstCode(error);
  if (code) return code;
  const name = (error as { name?: unknown }).name;
  if (name === 'TimeoutError' || name === 'AbortError') return 'TIMEOUT';
  return typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name) ? name : 'erro';
}
