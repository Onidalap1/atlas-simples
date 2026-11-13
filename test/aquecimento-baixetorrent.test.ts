import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { warmSources } from '../src/search.js';
import { baixetorrent } from '../src/sources/baixetorrent.js';

/**
 * Frente L: a Baixe Torrent se aquece na partida como o Comando (HEAD na origem pelo caminho das fontes),
 * para a 1ª busca não pagar DNS/DoH/TLS frio. Servidor HTTP local de verdade, apontado por BAIXETORRENT_URL.
 */
const saved = process.env.BAIXETORRENT_URL;
let server: Server | undefined;
afterEach(async () => {
  if (saved === undefined) delete process.env.BAIXETORRENT_URL; else process.env.BAIXETORRENT_URL = saved;
  await new Promise<void>(r => (server ? server.close(() => r()) : r()));
  server = undefined;
});

async function listen(status: number): Promise<{ origin: string; hits: string[] }> {
  const hits: string[] = [];
  server = createServer((req, res) => { hits.push(`${req.method} ${req.url}`); res.writeHead(status).end(); });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', () => r()));
  return { origin: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, hits };
}

describe('aquecimento da Baixe Torrent na partida', () => {
  it('a partida chama warmSources com a lista de fontes, que inclui a Baixe Torrent', () => {
    const cli = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
    const list = /const sources = \[([^\]]+)\]/.exec(cli)?.[1] ?? '';
    expect(list.split(',').map(s => s.trim())).toContain('baixetorrent');
    expect(cli).toMatch(/warmSources\(sources, log\)/);
  });

  it('faz um único HEAD na origem e loga só rótulo + tempo (sem URL)', async () => {
    const { origin, hits } = await listen(200);
    process.env.BAIXETORRENT_URL = `${origin}/`;
    const lines: string[] = [];
    await warmSources([baixetorrent], l => lines.push(l));
    expect(hits).toEqual(['HEAD /']);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^aquecimento: baixetorrent \d+ms$/);
  });

  it('rede falhando (conexão recusada) vira rótulo no log e não lança', async () => {
    const { origin } = await listen(200);
    await new Promise<void>(r => server!.close(() => r())); // porta agora fechada
    server = undefined;
    process.env.BAIXETORRENT_URL = origin;
    const lines: string[] = [];
    await expect(warmSources([baixetorrent], l => lines.push(l), { timeoutMs: 3000 })).resolves.toBeUndefined();
    expect(lines).toEqual(['aquecimento: baixetorrent:ECONNREFUSED']);
  });

  it('403 do site vira BLOQUEADO (não contorna) e não lança', async () => {
    const { origin } = await listen(403);
    process.env.BAIXETORRENT_URL = origin;
    const lines: string[] = [];
    await warmSources([baixetorrent], l => lines.push(l));
    expect(lines).toEqual(['aquecimento: baixetorrent:BLOQUEADO']);
  });
});
