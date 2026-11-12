import { createServer, type Server } from 'node:http';
import { handleStream, type Deps } from './handler.js';

const manifest = {
  id: 'org.atlas.simples', version: '0.1.0', name: 'Atlas Simples',
  description: 'Episódio certo, português primeiro.',
  resources: ['stream'], types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'kitsu'], catalogs: [],
};
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

export function createApp(deps: Deps): Server {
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
      const m = /^\/stream\/([a-z]+)\/(.+)\.json$/.exec(path);
      if (m) return send(200, await handleStream(m[1]!, m[2]!, deps));
      send(404, { error: 'não encontrado' });
    } catch (error) {
      deps.onLog?.(`erro: ${error instanceof Error ? error.message : 'desconhecido'}`);
      send(200, { streams: [] }); // o cliente nunca vê erro técnico
    }
  });
}
