import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createSearch } from '../src/search.js';
import { guardStart, shortAgent, describeId, startTestInstance, testManifest, TEST_PORT } from '../src/teste/instancia.js';
import { filesFor, isCached } from '../src/teste/torbox-falso.js';
import { screenLines, type VideoTool } from '../src/teste/video.js';
import { pickFile } from '../src/episode-file.js';
import type { Query, Release } from '../src/types.js';

const servers: Server[] = [];
afterEach(() => { servers.splice(0).forEach(s => { s.closeAllConnections(); s.close(); }); });

const bb: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
// Dois hashes: um "em cache" e um fora (a regra do falso é fixa por hash).
const cachedHash = 'ab'.repeat(19) + '01';
const uncachedHash = 'cd'.repeat(19) + '03';
const rel = (hash: string, title: string): Release => ({ title, hash, magnet: `magnet:?xt=urn:btih:${hash}`, source: 't', origin: 'brasileira' });

/** Gerador de vídeo de mentira: grava bytes e anota as linhas pedidas. */
function fakeTool(made: string[][]): () => Promise<VideoTool> {
  return async () => ({
    async make(file, lines) { made.push(lines); writeFileSync(file, Buffer.alloc(5000, 7)); },
    async probe() { return { codec: 'avc1' }; },
  });
}

async function boot(env: NodeJS.ProcessEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teste-nuvio-'));
  const made: string[][] = [];
  const lines: string[] = [];
  const search = createSearch({ sources: [{ id: 't', origin: 'brasileira', search: async () => [
    rel(cachedHash, 'Breaking Bad 2ª Temporada Completa Dublado 720p'),
    rel(uncachedHash, 'Breaking Bad S02 Dublado 1080p'),
  ] }] });
  const { server, origin } = await startTestInstance({
    port: 0, env, search, resolve: async () => bb, videoDir: dir, videoTool: fakeTool(made),
    logFile: join(dir, 'teste-nuvio.log'), print: l => lines.push(l),
    subtitles: async () => ({ subtitles: [] }),
  });
  servers.push(server);
  return { server, origin, made, lines, logFile: join(dir, 'teste-nuvio.log') };
}

describe('travas da instância de teste', () => {
  it('recusa partir com TORBOX_API_KEY no ambiente (até vazia)', () => {
    expect(() => guardStart({ TORBOX_API_KEY: 'x' }, TEST_PORT)).toThrow(/TORBOX_API_KEY/);
    expect(() => guardStart({ TORBOX_API_KEY: '' }, TEST_PORT)).toThrow(/TORBOX_API_KEY/);
    expect(() => guardStart({}, TEST_PORT)).not.toThrow();
  });
  it('nunca usa a porta 7100', () => {
    expect(() => guardStart({}, 7100)).toThrow(/7100/);
  });
  it('a partida inteira falha com a chave no ambiente (nada escuta)', async () => {
    await expect(boot({ TORBOX_API_KEY: 'x' })).rejects.toThrow(/TORBOX_API_KEY/);
  });
  it('escuta só em 127.0.0.1', async () => {
    const t = await boot();
    expect((t.server.address() as AddressInfo).address).toBe('127.0.0.1');
  });
  it('não lê o Chaveiro nem os arquivos da instância real', () => {
    for (const f of ['src/teste-nuvio.ts', 'src/teste/instancia.ts', 'src/teste/torbox-falso.ts', 'src/teste/video.ts']) {
      const code = readFileSync(f, 'utf8').split('\n').filter(l => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
      expect(code, f).not.toMatch(/security|find-generic-password|iniciar\.sh|atlas-acesso|atlas-secret|loadAccessKey|loadSecret|process\.env\.TORBOX|process\.env\.TMDB/);
    }
    expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts['teste-nuvio']).toBe('tsx src/teste-nuvio.ts');
  });
});

describe('instância de teste: Nuvio → Atlas → /play → vídeo local', () => {
  it('manifest com nome e id de teste', async () => {
    const t = await boot();
    const m = await (await fetch(`${t.origin}/manifest.json`)).json();
    expect(m.name).toBe('Atlas Simples (TESTE)');
    expect(m.id).toBe('org.atlas.simples.teste');
    expect(testManifest.id).not.toBe('org.atlas.simples');
    expect((await fetch(t.origin.replace('/teste', '/outra') + '/manifest.json')).status).toBe(404);
  });

  it('stream com url /play; parte em cache (⚡); HEAD não age; GET → vídeo local com o pedido na tela; Range 206', async () => {
    const t = await boot();
    const res = await fetch(`${t.origin}/stream/series/tt0903747:2:3.json`, { headers: { 'User-Agent': 'NuvioOS/1.0 (Apple TV; tvOS 26) CFNetwork/1' } });
    const streams = (await res.json()).streams as { url: string; title: string; infoHash?: string }[];
    expect(streams).toHaveLength(2);
    expect(streams.every(s => s.url.startsWith(`${t.origin}/play/`) && !s.infoHash)).toBe(true);
    const fast = streams.filter(s => s.title.includes('⚡'));
    expect(fast).toHaveLength(1);

    const head = await fetch(fast[0]!.url, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(t.made).toHaveLength(0); // HEAD não gera nada

    const get = await fetch(fast[0]!.url, { redirect: 'manual' });
    expect(get.status).toBe(302);
    const loc = get.headers.get('location')!;
    expect(loc).toBe(`${t.origin}/video/1.mp4`);
    expect(t.made[0]!.join(' | ')).toMatch(/Breaking Bad.*Temporada 2 · Episódio 3.*Breaking Bad S02E03\.mkv/);

    const part = await fetch(loc, { headers: { Range: 'bytes=0-99' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 0-99/5000');
    expect(part.headers.get('content-type')).toBe('video/mp4');
    expect((await part.arrayBuffer()).byteLength).toBe(100);
    expect((await fetch(loc, { method: 'HEAD' })).headers.get('content-length')).toBe('5000');

    // Fora do cache: vídeo de aviso (frente Y) e nada gerado.
    const slow = streams.find(s => !s.title.includes('⚡'))!;
    const aviso = await fetch(slow.url, { redirect: 'manual' });
    expect([aviso.status, aviso.headers.get('location')]).toEqual([302, '../aviso/fora-do-cache.mp4']);
    expect(t.made).toHaveLength(1);

    const log = readFileSync(t.logFile, 'utf8');
    expect(log).toMatch(/GET stream series tt0903747 2x3 = 2 streams \(1 ⚡\) -> 200 \d+ms ua=NuvioOS\/1.0 CFNetwork\/1/);
    expect(log).toMatch(/HEAD play abababab series 2x3 \(pacote\) -> 200/);
    expect(log).toMatch(/GET play abababab series 2x3 \(pacote\) = vídeo local \/video\/1\.mp4 -> 302/);
    expect(log).toMatch(/GET video 1\.mp4 range=0-99\/5000 -> 206/);
    expect(log).toMatch(/GET play cdcdcdcd series 2x3 \(pacote\) = outro endereço -> 302/); // aviso em vídeo (frente Y)
    expect(log).not.toMatch(/\/play\/[A-Za-z0-9_-]{20,}/); // token não vai para o log
  });

  it('subtitles: anota videoHash/videoSize/filename quando vêm', async () => {
    const t = await boot();
    await fetch(`${t.origin}/subtitles/series/tt0903747:2:3/videoHash=0123456789abcdef&videoSize=12345&filename=Breaking.Bad.S02E03.mkv.json`);
    await fetch(`${t.origin}/subtitles/movie/tt0245429.json`);
    const log = readFileSync(t.logFile, 'utf8');
    expect(log).toMatch(/GET subtitles series tt0903747 2x3 videoHash=0123456789abcdef videoSize=12345 filename="Breaking.Bad.S02E03.mkv" = 0 legendas -> 200/);
    expect(log).toMatch(/GET subtitles movie tt0245429 extras=- = 0 legendas -> 200/);
  });
});

describe('peças do TorBox falso', () => {
  it('cache fixo por hash: uns sim, outros não', () => {
    expect(isCached(cachedHash)).toBe(true);
    expect(isCached(uncachedHash)).toBe(false);
  });
  it('arquivos inventados: o pickFile real acha o episódio do pacote, do episódio único, do anime e do filme', () => {
    const want = { type: 'series' as const, season: 2, episode: 3 };
    expect(pickFile(filesFor(rel(cachedHash, 'Breaking Bad 2ª Temporada'), bb), want)?.name).toMatch(/S02E03/);
    expect(pickFile(filesFor(rel(cachedHash, 'Breaking.Bad.S02E03.720p'), bb), { ...want, exactRelease: true })?.name).toBe('Breaking.Bad.S02E03.720p.mkv');
    const anime: Query = { type: 'anime', id: 'kitsu:50021', title: 'Kusuriya no Hitorigoto 3rd Season', episode: 1 };
    expect(pickFile(filesFor(rel(cachedHash, '[Grupo] Kusuriya no Hitorigoto 3rd Season (pacote)'), anime), { type: 'anime', episode: 1 })?.name).toMatch(/ - 01\.mkv$/);
    const movie: Query = { type: 'movie', id: 'tt0245429', title: 'Spirited Away', year: 2001 };
    expect(pickFile(filesFor(rel(cachedHash, 'A Viagem de Chihiro'), movie), { type: 'movie' })?.name).toBe('Spirited Away (2001) [ATLAS TESTE].mp4');
  });
  it('a tela do vídeo diz obra, pedido e arquivo', () => {
    expect(screenLines({ title: 'Breaking Bad', file: 'Pack/Breaking Bad S02E03.mkv', hash: cachedHash, claim: { h: cachedHash, k: 'series', s: 2, e: 3 } }))
      .toEqual(expect.arrayContaining(['Obra: Breaking Bad (série)', 'Pedido: Temporada 2 · Episódio 3', 'Arquivo escolhido: Breaking Bad S02E03.mkv']));
  });
  it('resumos do log', () => {
    expect(shortAgent('AppleCoreMedia/1.0.0.23J (Apple TV; U; CPU OS 26_0 like Mac OS X; pt_br)')).toBe('AppleCoreMedia/1.0.0.23J');
    expect(shortAgent(undefined)).toBe('-');
    expect(describeId('kitsu:50021:1')).toBe('kitsu:50021 ep1');
    expect(describeId('tt0245429')).toBe('tt0245429');
  });
});
