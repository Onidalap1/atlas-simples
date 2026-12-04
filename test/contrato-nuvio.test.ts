import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { toStream } from '../src/format.js';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import type { Candidate } from '../src/types.js';
import { FAKE_KEY, PACK, fakeTorbox, newState } from './fake-torbox.js';

/**
 * Contrato com os clientes (estudo em docs/ESTUDO-NUVIO.md). O addon tem DOIS modos:
 *
 * 1) SEM TORBOX_API_KEY: stream de torrent. O cliente resolve no debrid DELE e a escolha do arquivo
 *    diverge entre clientes. Por isso o addon NÃO chuta filename nem fileIdx.
 * 2) COM TORBOX_API_KEY: o addon resolve o episódio e o stream é uma `url` http do próprio addon
 *    (/play/<token>). Sem infoHash: todos os clientes tratam `url` como vídeo direto.
 *
 * Nos dois modos o cliente instala `http://<host>:7100/<chave>/manifest.json` (frente H) e tudo vem
 * debaixo da chave; o /play leva o prefixo: `http://<host>:7100/<chave>/play/<token>`.
 */
const HASH = 'a'.repeat(40);
const base: Candidate = {
  title: 'Breaking Bad 2ª Temporada Dublado', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`,
  source: 'comando', audioPt: true, subPt: false, resolution: '1080p', pack: true,
};

describe('contrato — modo torrent (sem TORBOX_API_KEY)', () => {
  it('infoHash de 40 hex minúsculo e nenhum url http', () => {
    const s = toStream(base) as Record<string, unknown>;
    expect(s.infoHash).toMatch(/^[a-f0-9]{40}$/);
    expect(s.url).toBeUndefined();
    expect(s.externalUrl).toBeUndefined();
  });

  it('pacote de temporada: sem fileIdx e sem filename (o cliente acha o episódio)', () => {
    const s = toStream(base) as { fileIdx?: number; behaviorHints?: Record<string, unknown> };
    expect(s.fileIdx).toBeUndefined();
    expect(s.behaviorHints?.filename).toBeUndefined();
  });

  it('bingeGroup separa dublado de legendado (o Nuvio usa para o próximo episódio)', () => {
    const dub = toStream(base).behaviorHints.bingeGroup;
    const leg = toStream({ ...base, audioPt: false, subPt: true }).behaviorHints.bingeGroup;
    expect(dub).not.toBe(leg);
  });
});

describe('contrato — modo TorBox (com TORBOX_API_KEY)', () => {
  const url = `http://192.168.0.10:7100/${'k'.repeat(43)}/play/abc.def`;
  const s = () => toStream(base, { url }) as Record<string, any>;

  it('url http do addon; sem infoHash, sources, fileIdx nem filename', () => {
    expect(s().url).toBe(url);
    expect(new URL(s().url).protocol).toBe('http:');
    for (const campo of ['infoHash', 'sources', 'fileIdx', 'externalUrl']) expect(s()[campo]).toBeUndefined();
    expect(s().behaviorHints?.filename).toBeUndefined();
  });

  it('mantém o bingeGroup e o rótulo de pacote', () => {
    expect(s().behaviorHints.bingeGroup).toBe(toStream(base).behaviorHints.bingeGroup);
    expect(s().title).toContain('Pacote da temporada');
  });

  it('rótulos do cache: ⚡ só quando confirmado; aviso quando o episódio falta ou está fora do cache', () => {
    expect(toStream(base, { url, cache: 'cached' }).title).toContain('⚡');
    expect(toStream(base, { url, cache: 'missing-episode' }).title).toContain('sem o episódio');
    expect(toStream(base, { url, cache: 'uncached' }).title).toContain('fora do cache');
    expect(toStream(base, { url }).title).not.toMatch(/⚡|fora do cache|sem o episódio/);
  });

  it('a chave nunca aparece no stream', () => {
    expect(JSON.stringify(s())).not.toMatch(/api[_-]?key|token=|Bearer/i);
  });

  it('frente AW: vídeo do Telegram é url do addon como os outros; legendado (💬), nunca 🇧🇷 sem marca', () => {
    const tg: Candidate = { title: 'TALED FANSUB - Never Give Up Ep 01.mp4', hash: 'b'.repeat(40), magnet: '', source: 'telegram', audioPt: false, subPt: true, pack: false };
    const t = toStream(tg, { url }) as Record<string, any>;
    expect(t.url).toBe(url);
    for (const campo of ['infoHash', 'sources', 'fileIdx', 'externalUrl']) expect(t[campo]).toBeUndefined();
    expect(t.behaviorHints?.filename).toBeUndefined();
    expect(t.title).toContain('💬 Legendado (Telegram)');
    expect(t.title).not.toContain('🇧🇷');
    expect(t.behaviorHints.bingeGroup).toContain('leg');
  });
});

describe('contrato por HTTP, debaixo da chave de acesso', () => {
  const KEY = 'Z'.repeat(43);
  const closers: (() => void)[] = [];
  afterEach(() => { closers.splice(0).forEach(c => c()); });
  const boot = async (torbox: boolean) => {
    const state = newState();
    state.cached.set(HASH, PACK);
    const app = createApp({
      search: createSearch({ sources: [{ id: 't', search: async () => [{ title: base.title, hash: HASH, magnet: base.magnet, source: 't' }] }] }),
      resolve: async () => ({ type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 }), accessKey: KEY,
      ...(torbox ? { torbox: { client: new TorBox(FAKE_KEY, fakeTorbox(state).api), tokens: createTokens('c'.repeat(64)) } } : {}),
    });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const get = async (p: string) => fetch(origin + p);
    return { origin, get };
  };

  for (const torbox of [false, true]) {
    it(`${torbox ? 'modo TorBox' : 'modo torrent'}: manifest e stream só com a chave, e o stream cumpre o contrato do modo`, async () => {
      const t = await boot(torbox);
      expect((await t.get('/manifest.json')).status).toBe(404);
      expect((await t.get('/stream/series/tt0903747:2:3.json')).status).toBe(404);
      expect((await t.get(`/${KEY}/manifest.json`)).status).toBe(200);
      const { streams } = await (await t.get(`/${KEY}/stream/series/tt0903747:2:3.json`)).json() as { streams: Record<string, any>[] };
      const s = streams[0]!;
      if (torbox) {
        expect(s.url).toMatch(new RegExp(`^${t.origin}/${KEY}/play/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`));
        expect(s.infoHash).toBeUndefined();
      } else {
        expect(s.infoHash).toMatch(/^[a-f0-9]{40}$/);
        expect(s.url).toBeUndefined();
        expect(s.fileIdx).toBeUndefined();
        expect(s.behaviorHints?.filename).toBeUndefined();
      }
    });
  }
});

describe('contrato — /subtitles (frente J), debaixo da chave de acesso', () => {
  const KEY = 'Y'.repeat(43);
  const closers: (() => void)[] = [];
  afterEach(() => { closers.splice(0).forEach(c => c()); });

  it('manifest declara subtitles nos mesmos tipos e prefixos; a rota só responde com a chave e devolve { id, url, lang }', async () => {
    const seen: { type: string; id: string; extras?: string }[] = [];
    const app = createApp({
      search: createSearch({ sources: [] }), accessKey: KEY,
      subtitles: async (type, id, extras) => {
        seen.push({ type, id, ...(extras ? { extras } : {}) });
        return { subtitles: [{ id: 'atlas-1', url: 'https://subs5.strem.io/x.srt', lang: 'pob' }] };
      },
    });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const m = await (await fetch(`${origin}/${KEY}/manifest.json`)).json() as Record<string, any>;
    expect(m.resources).toEqual(['stream', 'subtitles']);
    expect(m.types).toEqual(['movie', 'series', 'anime']);
    expect(m.idPrefixes).toEqual(['tt', 'kitsu']);

    expect((await fetch(`${origin}/subtitles/series/tt0903747:2:3.json`)).status).toBe(404);
    const r = await fetch(`${origin}/${KEY}/subtitles/series/tt0903747%3A2%3A3.json`);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const body = await r.json() as { subtitles: Record<string, unknown>[] };
    expect(body.subtitles[0]).toEqual({ id: 'atlas-1', url: 'https://subs5.strem.io/x.srt', lang: 'pob' });
    // extras como o Nuvio Android manda: no caminho, filename codificado
    await fetch(`${origin}/${KEY}/subtitles/movie/tt0468569/videoHash=8e245d9679d31e12&videoSize=1&filename=The%20Dark%20Knight.mkv.json`);
    expect(seen).toEqual([
      { type: 'series', id: 'tt0903747:2:3' },
      { type: 'movie', id: 'tt0468569', extras: 'videoHash=8e245d9679d31e12&videoSize=1&filename=The%20Dark%20Knight.mkv' },
    ]);
  });

  it('sem provedor ligado: lista vazia, nunca erro', async () => {
    const app = createApp({ search: createSearch({ sources: [] }), accessKey: KEY });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    expect(await (await fetch(`${origin}/${KEY}/subtitles/movie/tt0468569.json`)).json()).toEqual({ subtitles: [] });
  });
});
