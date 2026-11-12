import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

/**
 * scripts/torbox-inspect.mjs: o usuário roda com a chave DELE e cola a saída. A saída tem de ser segura:
 * nada de chave, URL de download nem nome de arquivo. Aqui roda contra um servidor local falso.
 */
const script = fileURLToPath(new URL('../scripts/torbox-inspect.mjs', import.meta.url));
const KEY = 'chave-falsa-inspect';
const HASH = 'ab'.repeat(20);
const SECRETS = ['SEGREDO-Arquivo.S02E03.mkv', 'pasta-privada', 'https://cdn.privado.test/dl?token=abc', KEY, 'minha-conta@exemplo.com'];

const servers: Server[] = [];
afterEach(() => { servers.splice(0).forEach(s => s.close()); });

async function fake(handler: (path: string, method: string, headers: Record<string, unknown>) => { status?: number; headers?: Record<string, string>; body: unknown }) {
  const calls: string[] = [];
  const bodies: string[] = [];
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]!;
    calls.push(`${req.method} ${path}`);
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      bodies.push(body);
      const out = handler(path, req.method ?? 'GET', req.headers);
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json', ...(out.headers ?? {}) });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls, bodies };
}

const run = (args: string[], env: Record<string, string | undefined>) => new Promise<{ code: number; out: string }>(resolve => {
  execFile(process.execPath, [script, ...args], { env: { PATH: process.env.PATH, ...env } as NodeJS.ProcessEnv, timeout: 15000 }, (error, stdout, stderr) => {
    resolve({ code: error && typeof error.code === 'number' ? error.code : 0, out: stdout + stderr });
  });
});

const item = {
  id: 7, hash: HASH, name: 'SEGREDO-Arquivo.S02E03.mkv', auth_id: 'minha-conta@exemplo.com', download_url: 'https://cdn.privado.test/dl?token=abc',
  download_state: 'cached', download_finished: false, download_present: false, progress: 1, active: false, cached: true,
  files: [{ id: 0, name: 'pasta-privada/SEGREDO-Arquivo.S02E03.mkv', size: 100 }, { id: 1, name: 'pasta-privada/x.srt', size: 1 }],
};
const ok = (data: unknown) => ({ body: { success: true, data } });

describe('scripts/torbox-inspect.mjs', () => {
  it('imprime só os campos seguros do item e a contagem de arquivos', async () => {
    const f = await fake(path => path.endsWith('/torrents/mylist') ? ok([{ ...item, hash: 'cd'.repeat(20) }, item]) : ok([{ hash: HASH, files: [] }]));
    const r = await run([HASH], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/item na conta: sim/);
    expect(r.out).toMatch(/download_state: cached/);
    expect(r.out).toMatch(/download_finished: false \(boolean\)/);
    expect(r.out).toMatch(/download_present: false \(boolean\)/);
    expect(r.out).toMatch(/arquivos: 2/);
    expect(r.out).toMatch(/itens na conta: 2/);
    expect(r.out).toMatch(/cache \(checkcached\): sim/);
    for (const secret of SECRETS) expect(r.out, secret).not.toContain(secret);
    expect(r.out).not.toContain(HASH); // só os 8 primeiros caracteres
  });

  it('manda a chave só no cabeçalho Authorization e só lê (GET mylist e POST checkcached)', async () => {
    let auth: unknown;
    const f = await fake((path, _m, headers) => { auth = headers.authorization; return path.endsWith('/torrents/mylist') ? ok([item]) : ok([]); });
    await run([HASH], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(auth).toBe(`Bearer ${KEY}`);
    expect(f.calls.every(c => /^(GET \/v1\/api\/torrents\/mylist|POST \/v1\/api\/torrents\/checkcached)$/.test(c))).toBe(true);
  });

  it('aceita os 8 primeiros caracteres do log: acha o item e checa o cache com o hash completo vindo da conta', async () => {
    const f = await fake(path => (path.endsWith('/torrents/checkcached') ? ok([{ hash: HASH }]) : ok([item])));
    const r = await run([HASH.slice(0, 8)], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/item na conta: sim/);
    expect(r.out).toMatch(/cache \(checkcached\): sim/);
    expect(f.bodies.map(b => (b ? JSON.parse(b).hashes : undefined)).filter(Boolean)).toEqual([[HASH]]);
  });

  it('prefixo que não está na conta: não inventa o hash e avisa que o cache não foi verificado', async () => {
    const f = await fake(() => ok([{ ...item, hash: 'cd'.repeat(20) }]));
    const r = await run(['abababab'], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/item na conta: não/);
    expect(r.out).toMatch(/não verificado/);
    expect(f.calls.some(c => c.includes('checkcached'))).toBe(false);
  });

  it('prefixo ambíguo (dois itens): erro claro, sem escolher um', async () => {
    const f = await fake(() => ok([{ ...item, hash: 'abababab' + '1'.repeat(32) }, { ...item, hash: 'abababab' + '2'.repeat(32) }]));
    const r = await run(['abababab'], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/mais de um/i);
    expect(r.out).not.toMatch(/download_state/);
  });

  it('hash fora da conta: diz que não achou', async () => {
    const f = await fake(path => path.endsWith('/torrents/mylist') ? ok([{ ...item, hash: 'cd'.repeat(20) }]) : ok([]));
    const r = await run([HASH], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(r.out).toMatch(/item na conta: não/);
    expect(r.out).toMatch(/cache \(checkcached\): não/);
  });

  it('valor de estado fora do padrão não é impresso', async () => {
    const f = await fake(path => path.endsWith('/torrents/mylist') ? ok([{ ...item, download_state: 'https://cdn.privado.test/dl?token=abc' }]) : ok([]));
    const r = await run([HASH], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(r.out).not.toContain('cdn.privado.test');
    expect(r.out).toMatch(/download_state: \(omitido/);
  });

  it('erros: só o código e o motivo, nunca o corpo da resposta', async () => {
    for (const [status, expected] of [[401, /chave recusada/], [429, /limite/], [500, /TorBox fora do ar/]] as const) {
      const f = await fake(() => ({ status, headers: { 'Retry-After': '30' }, body: { error: SECRETS[2], detail: KEY } }));
      const r = await run([HASH], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(expected);
      for (const secret of SECRETS) expect(r.out, `${status} ${secret}`).not.toContain(secret);
    }
  });

  it('sem chave ou com hash inválido: erro claro e nenhuma chamada', async () => {
    const f = await fake(() => ok([]));
    const semChave = await run([HASH], { TORBOX_API_BASE: f.base });
    expect(semChave.code).not.toBe(0);
    expect(semChave.out).toMatch(/TORBOX_API_KEY/);
    const ruim = await run(['nao-e-hash'], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: f.base });
    expect(ruim.code).not.toBe(0);
    expect(ruim.out).toMatch(/8 a 40/);
    expect(f.calls).toHaveLength(0);
  });

  it('TORBOX_API_BASE só vale para loopback: a chave nunca vai para outro servidor', async () => {
    const r = await run([HASH], { TORBOX_API_KEY: KEY, TORBOX_API_BASE: 'https://servidor-malicioso.test' });
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/loopback|127\.0\.0\.1/);
    expect(r.out).not.toContain(KEY);
  });
});
