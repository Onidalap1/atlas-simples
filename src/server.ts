import { createServer, type Server } from 'node:http';
import { readFileSync, statSync, createReadStream } from 'node:fs';
import { handleStream, runStream, type Deps } from './handler.js';
import { createPlay, createPlayCheck, NOTICES, type Notice } from './play.js';
import { describeFailure } from './failure.js';
import { stripAccessKey } from './access.js';
import { parseConfig, type Account } from './userconfig.js';
import type { Seal } from './telegram-seal.js';
import type { TelegramSearch } from './telegram.js';
import type { TelegramLogin } from './telegram-login.js';

/** Frente AW: Telegram (busca pela sessão do link, login na página). Sem isso, link com `tg` dá 404 (o servidor não abre a cifra). */
export interface TelegramDeps {
  seal: Seal;
  search: TelegramSearch;
  login?: TelegramLogin;
  /** QR do login como SVG (texto). */
  qrSvg?: (text: string) => Promise<string>;
}
import type { createAiSubtitles, Signer } from './ai-subtitles.js';

export const manifest = {
  id: 'org.atlas.simples', version: '0.1.0', name: 'Atlas',
  description: 'Episódio certo, português primeiro.',
  resources: ['stream', 'subtitles'], types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'kitsu'], catalogs: [],
};
// Referrer-Policy em tudo: debaixo de /<cfg>/ o caminho leva a chave do TorBox (frente AL).
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Referrer-Policy': 'no-referrer' };
/** Painel de teste: uma página só, sem nada de fora. A CSP só deixa falar com o próprio addon. */
const PAINEL_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
let painelHtml: string | undefined;
const painel = () => (painelHtml ??= readFileSync(new URL('./painel.html', import.meta.url), 'utf8'));
/** Vitrine pública em / (frente AK) com a configuração (frente AL): o script monta o link no navegador e não fala com nada (connect-src 'none'). */
const VITRINE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  // Frente AW: connect-src 'self' para o login do Telegram (só fala com o próprio addon); o QR vem como data: SVG.
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/** Corpo JSON pequeno (login do Telegram). Nunca vai para log. */
async function readJson(req: import('node:http').IncomingMessage, max = 4096): Promise<Record<string, unknown> | undefined> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) return undefined;
    chunks.push(chunk as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch { return undefined; }
}
const SITE = new URL('./site/', import.meta.url);
const WAIFU_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg' };
const waifuExt = () => Object.keys(WAIFU_TYPES).find(e => { try { return statSync(new URL(`waifu.${e}`, SITE)).isFile(); } catch { return false; } });
function vitrine() {
  const ext = waifuExt();
  const img = ext ? `<img class="waifu" src="waifu.${ext}" alt="Atlas, a mascote">` : `<div class="waifu" aria-hidden="true">sua waifu aqui</div>`;
  return readFileSync(new URL('index.html', SITE), 'utf8').replace('<!--WAIFU-->', img);
}
const HOST = /^[a-z0-9.\-]+(?::\d{1,5})?$|^\[[0-9a-f:]+\](?::\d{1,5})?$/i;

/** Vídeo de aviso (frente Y): o Nuvio não mostra o texto de um 503, então o /play manda para um vídeo de 12 s. */
const AVISOS = new URL('../avisos/', import.meta.url);
function sendNotice(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, name: Notice) {
  const file = new URL(`${name}.mp4`, AVISOS);
  let size: number;
  try { size = statSync(file).size; } catch { res.writeHead(404); return res.end(); }
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (r && (r[1] || r[2])) {
    let start = r[1] ? +r[1] : Math.max(0, size - +r[2]!);
    let end = r[1] && r[2] ? Math.min(+r[2], size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
/**
 * IP de quem pediu. Atrás do Caddy (VM) o socket é sempre 127.0.0.1: aí vale o último X-Forwarded-For, que é o que o
 * próprio Caddy acrescentou (o resto pode ser inventado pelo cliente). Fora do loopback, o cabeçalho é ignorado
 * (revisão AW, item 2: o limite "por IP" do login e das chaves novas era um só para a VM inteira).
 */
export function clientIp(req: import('node:http').IncomingMessage): string {
  const sock = req.socket.remoteAddress ?? '';
  if (!LOOPBACK.has(sock)) return sock;
  const xff = req.headers['x-forwarded-for'];
  const last = (Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map(x => x.trim()).filter(Boolean).pop();
  return last && /^[0-9a-fA-F.:]{2,45}$/.test(last) ? last : sock;
}
/**
 * Origem pelo Host. Atrás de proxy (Caddy na mesma máquina), o esquema vem de X-Forwarded-Proto, mas só
 * se a conexão veio de 127.0.0.1: de fora, o cabeçalho é forjável e é ignorado.
 */
const originOf = (host: string | undefined, fromLoopback: boolean, proto: unknown) => {
  if (!host || !HOST.test(host)) return undefined;
  const scheme = fromLoopback && typeof proto === 'string' && proto.split(',')[0]!.trim().toLowerCase() === 'https' ? 'https' : 'http';
  return `${scheme}://${host}`;
};

/** Frente AS: rota da legenda por IA (/<cfg>/ia/<token>.srt). Sem isso, 404. */
export interface AiRoute { signer: Signer; ai: ReturnType<typeof createAiSubtitles> }

export function createApp(deps: Deps, aiRoute?: AiRoute): Server {
  const fixed = deps.torbox && createPlay({
    torbox: deps.torbox.client, tokens: deps.torbox.tokens, ...(deps.torbox.prepare ? { prepare: true } : {}),
    ...(deps.torbox.prepareLimit ? { prepareLimit: deps.torbox.prepareLimit } : {}), ...(deps.torbox.onPrepared ? { onPrepared: deps.torbox.onPrepared } : {}),
    ...(deps.torbox.onAccount ? { onAccount: deps.torbox.onAccount } : {}),
    ...(deps.onLog ? { onLog: deps.onLog } : {}),
  });
  const fixedCheck = deps.torbox && createPlayCheck({ torbox: deps.torbox.client, tokens: deps.torbox.tokens, ...(deps.torbox.prepare ? { prepare: true } : {}) });
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    let path = new URL(req.url ?? '/', 'http://x').pathname;
    // O login do Telegram é só da própria página: sem preflight aberto (revisão AW, item 6).
    if (req.method === 'OPTIONS') { if (path.startsWith('/telegram/')) { res.writeHead(405, { Allow: 'POST' }); return res.end(); } res.writeHead(204, CORS); return res.end(); }
    // 👤 /health fica aberto (só diz que está de pé e a versão). Todo o resto exige /<chave>/… quando há chave.
    if (path === '/health') return send(200, { ok: true, version: manifest.version });
    const pub = /^\/(?:(waifu|icone)\.(webp|png|jpg))?$/.exec(path);
    if (pub) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (pub[1]) {
        const file = new URL(`${pub[1]}.${pub[2]}`, SITE);
        if (pub[1] === 'waifu' ? waifuExt() !== pub[2] : !(() => { try { return statSync(file).isFile(); } catch { return false; } })()) return send(404, { error: 'não encontrado' });
        res.writeHead(200, { 'Content-Type': WAIFU_TYPES[pub[2]!]!, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
        return req.method === 'HEAD' ? res.end() : createReadStream(file).pipe(res);
      }
      res.writeHead(200, VITRINE_HEADERS);
      return res.end(req.method === 'HEAD' ? undefined : vitrine());
    }
    // Frente AW: login do Telegram da página / (mesma origem: sem CORS e Origin de outro site recusada). O servidor só repassa e não grava nada.
    const tl = /^\/telegram\/login(?:\/(status|input))?$/.exec(path);
    if (tl) {
      const login = deps.telegram?.login;
      const json = (code: number, body: unknown) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
        res.end(JSON.stringify(body));
      };
      // Com chave de acesso (modo antigo), nada fica fora dela: o login do Telegram não é servido (revisão AW2, achado 3).
      if (!login || deps.accessKey) return json(404, { error: 'não encontrado' });
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
      const origin = req.headers.origin;
      if (origin !== undefined && (() => { try { return new URL(origin).host !== req.headers.host; } catch { return true; } })()) return json(403, { error: 'DADOS_INVALIDOS' });
      const body = await readJson(req);
      if (!body) return json(400, { error: 'DADOS_INVALIDOS' });
      if (!tl[1]) {
        const r = await login.start(clientIp(req), { method: body.method as 'phone' | 'qr', apiId: body.apiId, apiHash: body.apiHash, phone: body.phone, channels: body.channels });
        return json('error' in r ? 400 : 200, r);
      }
      const id = typeof body.id === 'string' && /^[A-Za-z0-9_-]{20,40}$/.test(body.id) ? body.id : '';
      const st = tl[1] === 'input' ? login.input(id, { code: body.code, password: body.password }) : login.status(id);
      if (!st) return json(404, { step: 'error', error: 'TEMPO_ESGOTADO' });
      if (st.qr && deps.telegram?.qrSvg) {
        const svg = await deps.telegram.qrSvg(st.qr).catch(() => undefined);
        const { qr: _url, ...rest } = st;
        return json(200, { ...rest, ...(svg ? { qrSvg: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` } : {}) });
      }
      return json(200, st);
    }
    let prefix = '';
    if (deps.accessKey) {
      const rest = stripAccessKey(path, deps.accessKey);
      if (rest === undefined) return send(404, { error: 'não encontrado' }); // genérico: não diz o motivo
      path = rest; prefix = `/${deps.accessKey}`;
    }
    // Frente AL: /<cfg>/… = config da pessoa (a chave do TorBox dela). Só o 1º segmento depois do acesso.
    let d: Deps = deps, play = fixed, check = fixedCheck;
    let gemini: string | undefined;
    const seg = /^\/(eyJ[^/]*)(\/.*)?$/.exec(path);
    if (seg) {
      const cfg = parseConfig(seg[1]!);
      if (!cfg || !seg[2]) return send(404, { error: 'não encontrado' });
      path = seg[2]; prefix += `/${seg[1]}`;
      // Frente AW: Telegram cifrado que este servidor não abre (outro servidor, link alterado) = 404, como config inválida.
      const tgCreds = cfg.tg ? deps.telegram?.seal.open(cfg.tg) : undefined;
      if (cfg.tg && !tgCreds) return send(404, { error: 'não encontrado' });
      const acc: Account | undefined = cfg.torbox ? deps.accounts?.get(cfg.torbox, clientIp(req)) : undefined;
      // Chave recusada, limite de chaves novas ou sem contas: segue sem TorBox (infoHash puro).
      d = { ...deps }; delete d.torbox; delete d.tgFind;
      if (acc) d.torbox = acc.torbox;
      if (acc && tgCreds && deps.telegram) { const search = deps.telegram.search; d.tgFind = (q, signal) => search.find(tgCreds, q, signal); }
      gemini = cfg.gemini;
      if (gemini && aiRoute) d.aiSubtitles = true;
      play = acc?.play; check = acc?.check;
    }
    /** Endereço pelo qual o cliente chegou, já com a chave: os tokens do /play levam o prefixo. */
    const base = () => { const o = deps.publicUrl ?? originOf(req.headers.host, LOOPBACK.has(req.socket.remoteAddress ?? ''), req.headers['x-forwarded-proto']); return o && o + prefix; };
    try {
      if (path === '/manifest.json') {
        // Frente AO: ícone do addon = a waifu em PNG 256 do próprio host (URL pública sem chave: a imagem não leva config).
        const o = deps.publicUrl ?? originOf(req.headers.host, LOOPBACK.has(req.socket.remoteAddress ?? ''), req.headers['x-forwarded-proto']);
        const m = { ...manifest, ...(o ? { logo: `${o}/icone.png` } : {}) };
        return send(200, deps.label
          ? { ...m, id: `${manifest.id}.${deps.label.toLowerCase().replace(/[^a-z0-9]+/g, '')}`, name: `${manifest.name} (${deps.label})` }
          : m);
      }
      if (path === '/health') return send(200, { ok: true, version: manifest.version });
      if (path === '/painel' || path.startsWith('/painel/')) {
        // Só leitura: nada aqui muda o servidor nem a conta do TorBox.
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); return res.end(); }
        if (path === '/painel') { res.writeHead(200, PAINEL_HEADERS); return res.end(painel()); }
        if (path === '/painel/api/info') return send(200, { torbox: !!d.torbox, prepare: !!d.torbox?.prepare, version: manifest.version });
        const ps = /^\/painel\/api\/stream\/([a-z]+)\/([^/]+)$/.exec(path);
        if (ps) return send(200, await runStream(ps[1]!, decodeURIComponent(ps[2]!), d, base()));
        const pc = check && /^\/painel\/api\/play\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(path);
        if (pc) return send(200, await check!(pc[1]!));
        return send(404, { error: 'não encontrado' });
      }
      const av = /^\/aviso\/([a-z-]+)\.mp4$/.exec(path);
      if (av && (NOTICES as readonly string[]).includes(av[1]!) && (req.method === 'GET' || req.method === 'HEAD')) return sendNotice(req, res, av[1] as Notice);
      const p = play && /^\/play\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(path);
      if (p) {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
        if (req.method === 'HEAD') {
          // O player pode sondar com HEAD: só o GET age. Aqui só se confere o token (conta local, sem TorBox).
          const v = d.torbox!.tokens.verify(p[1]!);
          const status = v.ok ? 200 : v.reason === 'expired' ? 410 : 403;
          res.writeHead(status, { 'Cache-Control': 'no-store' });
          return res.end();
        }
        let out;
        try { out = await play!(p[1]!); } catch { out = { status: 500, message: 'Erro interno no addon.' }; }
        // Aviso em vídeo no lugar do 503/404 (o Nuvio só mostra "HTTP error 503"). Caminho relativo: a chave não sai daqui.
        if (deps.noticeVideo && !('location' in out) && out.notice) {
          res.writeHead(302, { Location: `../aviso/${out.notice}.mp4`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Atlas-Status': String(out.status) });
          return res.end();
        }
        if ('location' in out) {
          res.writeHead(302, { Location: out.location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          return res.end();
        }
        res.writeHead(out.status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(out.retryAfterS ? { 'Retry-After': String(out.retryAfterS) } : {}) });
        return res.end(out.message);
      }
      // Legendas PT (frente J): /subtitles/<tipo>/<id>.json ou /subtitles/<tipo>/<id>/<extras>.json (videoHash, videoSize, filename).
      const sub = /^\/subtitles\/([a-z]+)\/([^/]+?)(?:\/([^/]+))?\.json$/.exec(path);
      if (sub) {
        if (!d.subtitles) return send(200, { subtitles: [] });
        let id: string;
        try { id = decodeURIComponent(sub[2]!); } catch { return send(200, { subtitles: [] }); } // %-escape malformado: vazio, sem erro
        return send(200, await d.subtitles(sub[1]!, id, sub[3], gemini ? { gemini, ...(base() ? { base: base()! } : {}) } : {}));
      }
      // Frente AS: legenda PT por IA. Só com a chave Gemini no link; o token diz qual legenda fonte (assinado).
      const ia = /^\/ia\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\.srt$/.exec(path);
      if (ia) {
        const src = gemini && aiRoute ? aiRoute.signer.verify(ia[1]!) : undefined;
        if (!src || (req.method !== 'GET' && req.method !== 'HEAD')) return send(404, { error: 'não encontrado' });
        const head = { ...CORS, 'Content-Type': 'application/x-subrip; charset=utf-8', 'Cache-Control': 'no-store' };
        if (req.method === 'HEAD') { res.writeHead(200, head); return res.end(); } // sonda: não traduz
        const srt = await aiRoute!.ai.serve(src, gemini!);
        res.writeHead(200, head);
        return res.end(srt);
      }
      const m = /^\/stream\/([a-z]+)\/(.+)\.json$/.exec(path);
      if (m) {
        return send(200, await handleStream(m[1]!, m[2]!, d, base()));
      }
      send(404, { error: 'não encontrado' });
    } catch (error) {
      deps.onLog?.(`erro: ${describeFailure(error)}`); // só o rótulo: nunca mensagem, URL nem dado do usuário
      send(200, { streams: [] }); // o cliente nunca vê erro técnico
    }
  });
}
