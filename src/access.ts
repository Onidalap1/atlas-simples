import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Chave de acesso no caminho: http://<host>:7100/<chave>/manifest.json.
 * Quem não tem a chave não recebe streams nem tokens e não usa /play nem o painel.
 * 32 bytes aleatórios em base64url (43 caracteres, sem nada que precise de escape na URL).
 */
const FORMAT = /^[A-Za-z0-9_-]{43}$/;
const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Se `path` começa por `/<chave>`, devolve o resto (`/manifest.json`…); senão `undefined`.
 * A comparação é em tempo constante (resumos de mesmo tamanho), então chave errada e chave de outro
 * tamanho custam o mesmo.
 */
export function stripAccessKey(path: string, key: string): string | undefined {
  if (!path.startsWith('/')) return undefined;
  const end = path.indexOf('/', 1);
  const given = end === -1 ? path.slice(1) : path.slice(1, end);
  if (!timingSafeEqual(digest(given), digest(key))) return undefined;
  return end === -1 ? '' : path.slice(end);
}

const BROKEN = (file: string) => new Error(`O arquivo da chave de acesso (${file}) está estragado. Apague-o para gerar outra; aí é preciso reinstalar o addon no Nuvio.`);

/** Lê a chave de acesso local; na primeira execução gera uma nova (só o dono lê) e guarda no arquivo. */
export function loadAccessKey(file: string): string {
  if (existsSync(file)) {
    let key: unknown;
    try { key = JSON.parse(readFileSync(file, 'utf8')).key; } catch { throw BROKEN(file); }
    if (typeof key !== 'string' || !FORMAT.test(key)) throw BROKEN(file);
    return key;
  }
  const key = randomBytes(32).toString('base64url');
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, JSON.stringify({ key }), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return loadAccessKey(file); // outro processo criou agora
    throw error;
  }
  return key;
}

/** IPv4 da rede local (não interno), para o Nuvio de outro aparelho. */
export function lanAddresses(nets: NodeJS.Dict<import('node:os').NetworkInterfaceInfo[]>): string[] {
  return Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n!.address);
}

/** Os links completos do manifest (este Mac e cada IP da rede). Só para o terminal do usuário, nunca para o log. */
export function manifestLinks(key: string, port: number, lan: string[]): string[] {
  return ['127.0.0.1', ...lan].map(h => `http://${h}:${port}/${key}/manifest.json`);
}
