import { createServer, type Server } from 'node:http';
import { handleStream, type Deps } from './handler.js';
import { createPlay } from './play.js';
import { describeFailure } from './failure.js';

const manifest = {
  id: 'org.atlas.simples', version: '0.1.0', name: 'Atlas Simples',
  description: 'Episódio certo, português primeiro.',
  resources: ['stream'], types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'kitsu'], catalogs: [],
};
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const HOST = /^[a-z0-9.\-]+(?::\d{1,5})?$|^\[[0-9a-f:]+\](?::\d{1,5})?$/i;

export function createApp(deps: Deps): Server {
  const play = deps.torbox && createPlay({
    torbox: deps.torbox.client, tokens: deps.torbox.tokens, ...(deps.torbox.prepare ? { prepare: true } : {}),
    ...(deps.onLog ? { onLog: deps.onLog } : {}),
  });
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    try {
      if (path === '/manifest.json') return send(200, manifest);
      if (path === '/health') return send(200, { ok: true, version: manifest.version });
      const p = play && /^\/play\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(path);
      if (p) {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
        if (req.method === 'HEAD') {
          // O player pode sondar com HEAD: só o GET age. Aqui só se confere o token (conta local, sem TorBox).
          const v = deps.torbox!.tokens.verify(p[1]!);
          const status = v.ok ? 200 : v.reason === 'expired' ? 410 : 403;
          res.writeHead(status, { 'Cache-Control': 'no-store' });
          return res.end();
        }
        let out;
        try { out = await play!(p[1]!); } catch { out = { status: 500, message: 'Erro interno no addon.' }; }
        if ('location' in out) {
          res.writeHead(302, { Location: out.location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          return res.end();
        }
        res.writeHead(out.status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...(out.retryAfterS ? { 'Retry-After': String(out.retryAfterS) } : {}) });
        return res.end(out.message);
      }
      const m = /^\/stream\/([a-z]+)\/(.+)\.json$/.exec(path);
      if (m) {
        const host = req.headers.host && HOST.test(req.headers.host) ? req.headers.host : undefined;
        return send(200, await handleStream(m[1]!, m[2]!, deps, deps.publicUrl ?? (host ? `http://${host}` : undefined)));
      }
      send(404, { error: 'não encontrado' });
    } catch (error) {
      deps.onLog?.(`erro: ${describeFailure(error)}`); // só o rótulo: nunca mensagem, URL nem dado do usuário
      send(200, { streams: [] }); // o cliente nunca vê erro técnico
    }
  });
}
