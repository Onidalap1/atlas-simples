/**
 * Instância de TESTE do addon para o simulador de Apple TV (NuvioOS) no mesmo Mac.
 * Busca e metadados reais; TorBox FALSO; o /play leva a um vídeo local com o pedido escrito na tela.
 *
 * Travas: recusa partir com TORBOX_API_KEY no ambiente; só escuta em 127.0.0.1; nunca usa a 7100;
 * não lê o Chaveiro nem os arquivos locais da instância real (atlas-acesso / atlas-secret).
 */
import { createReadStream, statSync, appendFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, manifest } from '../server.js';
import { TorBox } from '../torbox.js';
import { createTokens, type Tokens } from '../tokens.js';
import { parseExtras } from '../subtitles.js';
import type { Deps } from '../handler.js';
import { createFakeTorbox } from './torbox-falso.js';
import { createVideos, type VideoTool } from './video.js';

export const TEST_HOST = '127.0.0.1';
export const TEST_PORT = 7120;
/** Chave de acesso fixa e pública: nesta instância não há conta nenhuma para proteger. */
export const TEST_KEY = 'teste';
export const REAL_PORT = 7100;

export const testManifest = {
  ...manifest, id: 'org.atlas.simples.teste', name: 'Atlas Simples (TESTE)',
  description: 'Instância de TESTE: busca real, TorBox FALSO, o /play toca um vídeo local com o pedido na tela.',
};

/** Trava da partida: lança (com a explicação) se o ambiente não for seguro para a instância de teste. */
export function guardStart(env: NodeJS.ProcessEnv, port: number): void {
  if (Object.prototype.hasOwnProperty.call(env, 'TORBOX_API_KEY'))
    throw new Error('TORBOX_API_KEY está no ambiente: a instância de teste não parte com chave real. Abra um terminal sem ela (unset TORBOX_API_KEY).');
  if (port === REAL_PORT) throw new Error(`A porta ${REAL_PORT} é da instância real: a de teste usa ${TEST_PORT}.`);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Porta inválida.');
}

export interface TestOptions {
  port?: number;
  env?: NodeJS.ProcessEnv;
  search: Deps['search'];
  resolve?: Deps['resolve'];
  subtitles?: Deps['subtitles'];
  /** Onde ficam os vídeos (pasta ignorada pelo Git). */
  videoDir: string;
  videoTool: () => Promise<VideoTool>;
  /** Arquivo do log (zerado na partida). */
  logFile?: string;
  print?: (line: string) => void;
}

const clock = () => new Date().toISOString().slice(11, 19);

/** User-Agent resumido: só os dois primeiros "produto/versão", sem nada que não seja letra, número e pontuação simples. */
export function shortAgent(ua: string | undefined): string {
  if (!ua) return '-';
  const parts = ua.replace(/\([^)]*\)/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).join(' ');
  return parts.replace(/[^A-Za-z0-9./_ -]/g, '').slice(0, 60) || '-';
}

/** tt0903747:2:3 → "tt0903747 2x3"; kitsu:50021:1 → "kitsu:50021 ep1"; tt0245429 → "tt0245429". */
export function describeId(raw: string): string {
  const id = decodeURIComponent(raw);
  let m = /^(tt\d+):(\d+):(\d+)$/.exec(id);
  if (m) return `${m[1]} ${m[2]}x${m[3]}`;
  m = /^(kitsu:\d+):(\d+)$/.exec(id);
  if (m) return `${m[1]} ep${m[2]}`;
  return id.replace(/[^A-Za-z0-9:._-]/g, '').slice(0, 40);
}

function describeExtras(raw: string | undefined): string {
  if (!raw) return 'extras=-';
  const e = parseExtras(decodeURIComponent(raw));
  const parts = [
    e.videoHash ? `videoHash=${e.videoHash}` : 'videoHash=-',
    e.videoSize ? `videoSize=${e.videoSize}` : 'videoSize=-',
    e.filename ? `filename="${e.filename.replace(/["\r\n]/g, '').slice(0, 100)}"` : 'filename=-',
  ];
  return parts.join(' ');
}

/** Serve o MP4 com Range (o AVPlayer pede pedaços: sem 206 ele não toca). */
function serveVideo(req: IncomingMessage, res: ServerResponse, file: string): string {
  const size = statSync(file).size;
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { ...base, 'Content-Length': size });
    if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
    return 'inteiro';
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  let start = m && m[1] ? +m[1] : NaN, end = m && m[2] ? +m[2] : size - 1;
  if (m && !m[1] && m[2]) { start = Math.max(0, size - +m[2]); end = size - 1; } // bytes=-N (o fim)
  if (!m || !Number.isFinite(start) || start >= size || end < start) {
    res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` });
    res.end();
    return `range=${range.slice(0, 30)} inválido`;
  }
  end = Math.min(end, size - 1);
  res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD') res.end(); else createReadStream(file, { start, end }).pipe(res);
  return `range=${start}-${end}/${size}`;
}

export async function startTestInstance(o: TestOptions): Promise<{ server: Server; origin: string; log: (line: string) => void }> {
  const port = o.port ?? TEST_PORT;
  guardStart(o.env ?? process.env, port);

  if (o.logFile) writeFileSync(o.logFile, '');
  const log = (line: string) => {
    const full = `${clock()} ${line}`;
    (o.print ?? console.log)(full);
    if (o.logFile) appendFileSync(o.logFile, full + '\n');
  };

  // O segredo dos tokens vive só na memória: nada de atlas-secret.local.json.
  const tokens0 = createTokens(randomBytes(32).toString('hex'));
  let origin = `http://${TEST_HOST}:${port}/${TEST_KEY}`; // atualizado depois do listen (porta 0 nos testes)
  const videos = createVideos({ dir: o.videoDir, tool: o.videoTool, get origin() { return origin; } });
  const fake = createFakeTorbox({ video: r => videos.link(r) });
  const tokens: Tokens = {
    sign: c => tokens0.sign(c),
    verify: t => { const v = tokens0.verify(t); if (v.ok) fake.claimed(v.claim); return v; },
  };
  const search: Deps['search'] = async (q, opts) => {
    const result = await o.search(q, opts);
    for (const r of result.releases) fake.remember(r, q);
    return result;
  };

  const server = createApp({
    search, accessKey: TEST_KEY, onLog: line => log(`  ${line}`),
    torbox: { client: new TorBox('torbox-falso-sem-chave', fake.fetch), tokens },
    ...(o.resolve ? { resolve: o.resolve } : {}),
    ...(o.subtitles ? { subtitles: o.subtitles } : {}),
  });
  const inner = server.listeners('request')[0] as (req: IncomingMessage, res: ServerResponse) => void;
  server.removeAllListeners('request');

  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const t0 = Date.now();
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const method = req.method ?? '?';
    const ua = shortAgent(req.headers['user-agent']);
    const rest = path.startsWith(`/${TEST_KEY}/`) ? path.slice(TEST_KEY.length + 1) : undefined;
    const done = (what: string) => log(`${method} ${what} -> ${res.statusCode} ${Date.now() - t0}ms ua=${ua}`);

    if (rest === '/manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
      res.end(method === 'HEAD' ? undefined : JSON.stringify(testManifest));
      return done('manifest');
    }
    const vid = rest && /^\/video\/(\d+)\.mp4$/.exec(rest);
    if (vid) {
      const file = videos.file(+vid[1]!);
      if (!file || (method !== 'GET' && method !== 'HEAD')) { res.writeHead(file ? 405 : 404); res.end(); return done(`video ${vid[1]}`); }
      const how = serveVideo(req, res, file);
      return done(`video ${vid[1]}.mp4 ${how}`);
    }

    // Demais rotas: o addon de verdade responde; aqui só se anota o que foi pedido e o que saiu.
    let what = 'outro';
    let count: ((body: string) => string) | undefined;
    const stream = rest && /^\/stream\/([a-z]+)\/(.+)\.json$/.exec(rest);
    const sub = rest && /^\/subtitles\/([a-z]+)\/([^/]+?)(?:\/([^/]+))?\.json$/.exec(rest);
    const play = rest && /^\/play\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(rest);
    if (stream) {
      what = `stream ${stream[1]} ${describeId(stream[2]!)}`;
      count = body => { try { const s = JSON.parse(body).streams as { title?: string }[]; return `${s.length} streams (${s.filter(x => /⚡/.test(x.title ?? '')).length} ⚡)`; } catch { return '?'; } };
    } else if (sub) {
      what = `subtitles ${sub[1]} ${describeId(sub[2]!)} ${describeExtras(sub[3])}`;
      count = body => { try { return `${JSON.parse(body).subtitles.length} legendas`; } catch { return '?'; } };
    } else if (play) {
      const v = tokens0.verify(play[1]!);
      what = v.ok
        ? `play ${v.claim.h.slice(0, 8)} ${v.claim.k}${v.claim.e !== undefined ? ` ${v.claim.s ?? ''}x${v.claim.e}` : ''}${v.claim.x ? ' (release exato)' : ' (pacote)'}`
        : `play token ${v.reason}`;
    } else if (rest === '/health' || path === '/health') what = 'health';
    else if (rest?.startsWith('/painel')) what = 'painel';
    else if (rest === undefined) what = 'sem a chave /teste/';

    if (count) {
      const chunks: Buffer[] = [];
      const end = res.end.bind(res) as (...a: unknown[]) => ServerResponse;
      res.end = ((chunk?: unknown, ...more: unknown[]) => {
        if (chunk && typeof chunk !== 'function') chunks.push(Buffer.from(chunk as string));
        return end(chunk, ...more);
      }) as typeof res.end;
      res.on('finish', () => done(`${what} = ${count!(Buffer.concat(chunks).toString('utf8'))}`));
    } else if (play) {
      // O addon passa o Location no writeHead (o getHeader não vê): anota de lá, sem nunca imprimir o endereço de fora.
      let loc: unknown;
      const writeHead = res.writeHead.bind(res) as (...a: unknown[]) => ServerResponse;
      res.writeHead = ((code: number, ...more: unknown[]) => {
        const headers = more.find(h => h && typeof h === 'object') as Record<string, unknown> | undefined;
        loc = headers?.Location ?? headers?.location;
        return writeHead(code, ...more);
      }) as typeof res.writeHead;
      res.on('finish', () => {
        const where = typeof loc === 'string' ? (loc.startsWith(origin + '/video/') ? ` = vídeo local ${loc.slice(origin.length)}` : ' = outro endereço') : '';
        done(`${what}${where}`);
      });
    } else {
      res.on('finish', () => done(what));
    }
    inner(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, TEST_HOST, () => { server.off('error', reject); resolve(); });
  });
  const real = (server.address() as AddressInfo).port;
  origin = `http://${TEST_HOST}:${real}/${TEST_KEY}`;
  return { server, origin, log };
}
