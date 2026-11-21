import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 👤 21/11: segredos ficam em `dados.nosync/` (o iCloud ignora `.nosync`: só no Mac). Vale sem ATLAS_DATA_DIR. */
export const LOCAL_DATA_DIR = 'dados.nosync';

/** Configuração do servidor vinda do ambiente (frente AH). Sem nada definido, é o uso de casa de sempre. */
export interface ServerConfig {
  port: number;
  /** Interface onde escuta. Sem ATLAS_HOST: todas, IPv4 e IPv6 (uso de casa); 127.0.0.1 atrás do Caddy. */
  host: string | undefined;
  publicUrl: string | undefined;
  secretFile: string;
  accessFile: string;
  preparedFile: string;
  /** Segredos por variável (opcional): vencem o arquivo. Nunca aparecem em mensagem de erro. */
  accessKey: string | undefined;
  tokenSecret: string | undefined;
}

type Env = Record<string, string | undefined>;
const val = (v?: string) => (v?.trim() ? v.trim() : undefined);

export function serverConfig(env: Env, hasLocalDir: () => boolean = () => existsSync(LOCAL_DATA_DIR)): ServerConfig {
  const rawPort = val(env.ATLAS_PORT) ?? val(env.PORT) ?? '7100';
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) throw new Error('Porta inválida em ATLAS_PORT/PORT (use um número de 1 a 65535).');
  const publicUrl = val(env.ATLAS_PUBLIC_URL)?.replace(/\/+$/, '');
  if (publicUrl && !/^https?:\/\/[^/\s]+$/i.test(publicUrl)) throw new Error('ATLAS_PUBLIC_URL deve ser só o endereço, ex.: https://meu-atlas.duckdns.org');
  const dir = val(env.ATLAS_DATA_DIR) ?? (hasLocalDir() ? LOCAL_DATA_DIR : undefined);
  const file = (explicit: string | undefined, name: string) => val(explicit) ?? (dir ? join(dir, name) : name);
  const accessKey = val(env.ATLAS_ACCESS_KEY);
  if (accessKey && !/^[A-Za-z0-9_-]{43}$/.test(accessKey)) throw new Error('ATLAS_ACCESS_KEY com formato errado (43 caracteres base64url). Apague a linha para usar o arquivo.');
  const tokenSecret = val(env.ATLAS_TOKEN_SECRET);
  if (tokenSecret && !/^[a-f0-9]{64}$/.test(tokenSecret)) throw new Error('ATLAS_TOKEN_SECRET com formato errado (64 hex minúsculos). Apague a linha para usar o arquivo.');
  return {
    port, host: val(env.ATLAS_HOST), publicUrl,
    secretFile: file(env.ATLAS_SECRET_FILE, 'atlas-secret.local.json'),
    accessFile: file(env.ATLAS_ACCESS_FILE, 'atlas-acesso.local.json'),
    preparedFile: file(env.ATLAS_PREPARED_FILE, 'atlas-preparados.local.json'),
    accessKey, tokenSecret,
  };
}
