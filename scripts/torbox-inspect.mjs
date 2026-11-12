#!/usr/bin/env node
// Diagnóstico SOMENTE LEITURA de UM torrent na sua conta do TorBox. Uso:
//   TORBOX_API_KEY=<sua chave> node scripts/torbox-inspect.mjs <infoHash>
// O argumento pode ser o hash inteiro (40) ou só o começo (8 a 39 caracteres, como mostra o log do /play).
// Imprime só campos seguros do item (estado, flags, contagem de arquivos). Nunca imprime chave,
// URL de download, nome de arquivo, nem o corpo de qualquer resposta. Não adiciona, apaga nem pede link.

const fail = text => { console.error(`erro: ${text}`); process.exit(1); };

const key = process.env.TORBOX_API_KEY?.trim();
if (!key) fail('defina TORBOX_API_KEY no ambiente (não cole a chave no chat).');
const wanted = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[a-f0-9]{8,40}$/.test(wanted)) fail('passe o infoHash (ou o começo dele, de 8 a 40 caracteres hexadecimais) como argumento.');

// TORBOX_API_BASE existe só para os testes e só aceita loopback: a chave nunca vai para outro servidor.
let base = 'https://api.torbox.app';
if (process.env.TORBOX_API_BASE) {
  const u = new URL(process.env.TORBOX_API_BASE);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) fail('TORBOX_API_BASE só aceita loopback (127.0.0.1).');
  base = u.origin;
}

async function call(path, init = {}) {
  let res;
  try {
    res = await fetch(`${base}/v1/api${path}`, { ...init, signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) } });
  } catch { fail('falha de rede ao falar com o TorBox.'); }
  if (res.status === 401 || res.status === 403) fail(`HTTP ${res.status}: chave recusada.`);
  if (res.status === 429) fail(`HTTP 429: limite de requisições (Retry-After: ${/^\d{1,5}$/.test(res.headers.get('retry-after') ?? '') ? res.headers.get('retry-after') : '?'} s).`);
  if (res.status >= 500) fail(`HTTP ${res.status}: TorBox fora do ar.`);
  if (!res.ok) fail(`HTTP ${res.status}: pedido recusado.`);
  let body;
  try { body = await res.json(); } catch { fail('resposta ilegível do TorBox.'); }
  if (!body || typeof body !== 'object' || body.success === false) fail('o TorBox recusou o pedido.');
  return body.data;
}

const flag = v => (typeof v === 'boolean' ? `${v} (boolean)` : v === undefined || v === null ? '(ausente)' : `(tipo inesperado: ${typeof v})`);
const state = v => (typeof v === 'string' && /^[A-Za-z0-9 ()_.-]{1,40}$/.test(v) ? v : v === undefined || v === null ? '(ausente)' : '(omitido: fora do padrão)');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '(ausente)');

const list = await call('/torrents/mylist?bypass_cache=true');
if (!Array.isArray(list)) fail('a lista da conta veio em formato inesperado.');
const matches = list.filter(t => t && typeof t === 'object' && String(t.hash).toLowerCase().startsWith(wanted));
if (matches.length > 1) fail('o começo do hash bate com mais de um item da conta; passe mais caracteres.');
const item = matches[0];
// O hash completo vem da conta quando só o começo foi informado.
const hash = item ? String(item.hash).toLowerCase() : wanted;

const lines = [`hash: ${hash.slice(0, 8)}…`, `itens na conta: ${list.length}`, `item na conta: ${item ? 'sim' : 'não'}`];
if (item) {
  lines.push(
    `download_state: ${state(item.download_state)}`,
    `download_finished: ${flag(item.download_finished)}`,
    `download_present: ${flag(item.download_present)}`,
    `active: ${flag(item.active)}`,
    `cached: ${flag(item.cached)}`,
    `progress: ${num(item.progress)}`,
    `arquivos: ${Array.isArray(item.files) ? item.files.length : '(ausente)'}`,
  );
}
if (hash.length < 40) {
  lines.push('cache (checkcached): não verificado (informe o hash completo de 40 caracteres)');
} else {
  // Só leitura: o checkcached não adiciona nada.
  const cached = await call('/torrents/checkcached?format=list&list_files=false', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [hash] }),
  });
  lines.push(`cache (checkcached): ${Array.isArray(cached) && cached.some(c => c && String(c.hash).toLowerCase() === hash) ? 'sim' : 'não'}`);
}
console.log(lines.join('\n'));
