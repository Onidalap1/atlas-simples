import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { handleStream, runStream, type Deps } from './handler.js';
import { createPlay, createPlayCheck } from './play.js';
import { describeFailure } from './failure.js';
import { stripAccessKey } from './access.js';

export const manifest = {
  id: 'org.atlas.simples', version: '0.1.0', name: 'Atlas Simples',
  description: 'Episódio certo, português primeiro.',
  resources: ['stream', 'subtitles'], types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'kitsu'], catalogs: [],
};
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
/** Painel de teste: uma página só, sem nada de fora. A CSP só deixa falar com o próprio addon. */
const PAINEL_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
let painelHtml: string | undefined;
const painel = () => (painelHtml ??= readFileSync(new URL('./painel.html', import.meta.url), 'utf8'));
const HOST = /^[a-z0-9.\-]+(?::\d{1,5})?$|^\[[0-9a-f:]+\](?::\d{1,5})?$/i;

const originOf = (host?: string) => (host && HOST.test(host) ? `http://${host}` : undefined);

export function createApp(deps: Deps): Server {
  const play = deps.torbox && createPlay({
    torbox: deps.torbox.client, tokens: deps.torbox.tokens, ...(deps.torbox.prepare ? { prepare: true } : {}),
    ...(deps.torbox.prepareLimit ? { prepareLimit: deps.torbox.prepareLimit } : {}), ...(deps.torbox.onPrepared ? { onPrepared: deps.torbox.onPrepared } : {}),
    ...(deps.onLog ? { onLog: deps.onLog } : {}),
  });
  const check = deps.torbox && createPlayCheck({ torbox: deps.torbox.client, tokens: deps.torbox.tokens, ...(deps.torbox.prepare ? { prepare: true } : {}) });
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    let path = new URL(req.url ?? '/', 'http://x').pathname;
    // 👤 /health fica aberto (só diz que está de pé e a versão). Todo o resto exige /<chave>/… quando há chave.
    if (path === '/health') return send(200, { ok: true, version: manifest.version });
    let prefix = '';
    if (deps.accessKey) {
      const rest = stripAccessKey(path, deps.accessKey);
      if (rest === undefined) return send(404, { error: 'não encontrado' }); // genérico: não diz o motivo
      path = rest; prefix = `/${deps.accessKey}`;
    }
    /** Endereço pelo qual o cliente chegou, já com a chave: os tokens do /play levam o prefixo. */
    const base = () => { const o = deps.publicUrl ?? originOf(req.headers.host); return o && o + prefix; };
    try {
      if (path === '/manifest.json') return send(200, manifest);
      if (path === '/health') return send(200, { ok: true, version: manifest.version });
      if (path === '/painel' || path.startsWith('/painel/')) {
        // Só leitura: nada aqui muda o servidor nem a conta do TorBox.
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); return res.end(); }
        if (path === '/painel') { res.writeHead(200, PAINEL_HEADERS); return res.end(painel()); }
        if (path === '/painel/api/info') return send(200, { torbox: !!deps.torbox, prepare: !!deps.torbox?.prepare, version: manifest.version });
        const ps = /^\/painel\/api\/stream\/([a-z]+)\/([^/]+)$/.exec(path);
        if (ps) return send(200, await runStream(ps[1]!, decodeURIComponent(ps[2]!), deps, base()));
        const pc = check && /^\/painel\/api\/play\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(path);
        if (pc) return send(200, await check!(pc[1]!));
        return send(404, { error: 'não encontrado' });
      }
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
      // Legendas PT (frente J): /subtitles/<tipo>/<id>.json ou /subtitles/<tipo>/<id>/<extras>.json (videoHash, videoSize, filename).
      const sub = /^\/subtitles\/([a-z]+)\/([^/]+?)(?:\/([^/]+))?\.json$/.exec(path);
      if (sub) {
        if (!deps.subtitles) return send(200, { subtitles: [] });
        return send(200, await deps.subtitles(sub[1]!, decodeURIComponent(sub[2]!), sub[3]));
      }
      const m = /^\/stream\/([a-z]+)\/(.+)\.json$/.exec(path);
      if (m) {
        return send(200, await handleStream(m[1]!, m[2]!, deps, base()));
      }
      send(404, { error: 'não encontrado' });
    } catch (error) {
      deps.onLog?.(`erro: ${describeFailure(error)}`); // só o rótulo: nunca mensagem, URL nem dado do usuário
      send(200, { streams: [] }); // o cliente nunca vê erro técnico
    }
  });
}
