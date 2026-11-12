import { describe, expect, it } from 'vitest';
import { describeFailure } from '../src/failure.js';
import { getText, SourceError } from '../src/sources/http.js';
import { DnsRecoveryError } from '../src/sources/network.js';
import { createSearch } from '../src/search.js';
import { handleStream } from '../src/handler.js';
import type { Query, Source } from '../src/types.js';
import { createApp } from '../src/server.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import type { AddressInfo } from 'node:net';

const fetchFailed = (code: string, extra: object = {}) => new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code, ...extra }) });

describe('causa real da falha, em rótulo seguro', () => {
  it('DNS (ENOTFOUND, EAI_AGAIN, EAI_FAIL e a recuperação que falhou) vira DNS_ERROR', () => {
    for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL']) expect(describeFailure(fetchFailed(code, { hostname: 'comando1.com' }))).toBe('DNS_ERROR');
    expect(describeFailure(new DnsRecoveryError())).toBe('DNS_ERROR');
  });

  it('usa error.cause.code (inclusive dentro de AggregateError)', () => {
    expect(describeFailure(fetchFailed('ECONNREFUSED'))).toBe('ECONNREFUSED');
    expect(describeFailure(fetchFailed('CERT_HAS_EXPIRED'))).toBe('CERT_HAS_EXPIRED');
    expect(describeFailure(new TypeError('fetch failed', { cause: new AggregateError([Object.assign(new Error(), { code: 'ETIMEDOUT' })]) }))).toBe('ETIMEDOUT');
  });

  it('prazo estourado vira TIMEOUT; 403 vira BLOQUEADO; outros HTTP mostram o número', () => {
    expect(describeFailure(new DOMException('x', 'TimeoutError'))).toBe('TIMEOUT');
    expect(describeFailure(new DOMException('x', 'AbortError'))).toBe('TIMEOUT');
    expect(describeFailure(new SourceError('BLOQUEADO'))).toBe('BLOQUEADO');
    expect(describeFailure(new SourceError('HTTP_503'))).toBe('HTTP_503');
  });

  it('nunca devolve URL, mensagem ou dados: só rótulo', () => {
    const error = new Error('falhou em https://site.test/?token=segredo&email=a@b.c');
    expect(describeFailure(error)).toBe('Error');
    const odd = new TypeError('x', { cause: { code: 'tem espaço https://x' } });
    expect(describeFailure(odd)).toBe('TypeError');
    expect(describeFailure('texto solto com https://x')).toBe('erro');
  });
});

describe('getText: erros viram rótulos', () => {
  const ctl = () => AbortSignal.timeout(1000);
  it('403 → BLOQUEADO (sem tentar contornar), 503 → HTTP_503, corpo grande → RESPOSTA_GRANDE', async () => {
    await expect(getText('https://s.test/', ctl(), '*/*', 10, async () => new Response('', { status: 403 }))).rejects.toMatchObject({ code: 'BLOQUEADO' });
    await expect(getText('https://s.test/', ctl(), '*/*', 10, async () => new Response('', { status: 503 }))).rejects.toMatchObject({ code: 'HTTP_503' });
    await expect(getText('https://s.test/', ctl(), '*/*', 3, async () => new Response('muito grande'))).rejects.toMatchObject({ code: 'RESPOSTA_GRANDE' });
    expect(await getText('https://s.test/', ctl(), '*/*', 100, async () => new Response('ok'))).toBe('ok');
  });
});

describe('o log por fonte mostra a causa', () => {
  const q: Query = { type: 'series', id: 'tt1', title: 'Breaking Bad', season: 2, episode: 3 };
  const run = async (error: unknown) => {
    const failing: Source = { id: 'comando', search: async () => { throw error; } };
    const lines: string[] = [];
    await handleStream('series', 'tt0903747:2:3', { search: createSearch({ sources: [failing] }), resolve: async () => q, onLog: l => lines.push(l) });
    return lines.join('\n');
  };

  it('comando:DNS_ERROR em vez de comando:TypeError', async () => {
    const log = await run(fetchFailed('ENOTFOUND', { hostname: 'comando1.com' }));
    expect(log).toContain('comando:DNS_ERROR');
    expect(log).not.toContain('TypeError');
    expect(log).not.toContain('comando1.com');
  });

  it('comando:BLOQUEADO para 403', async () => {
    expect(await run(new SourceError('BLOQUEADO'))).toContain('comando:BLOQUEADO');
  });
});

describe('log por etapa: metadados, fontes e TorBox, com rótulo e tempo', () => {
  const q: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
  const logOf = async (deps: Partial<Parameters<typeof handleStream>[2]>) => {
    const lines: string[] = [];
    const out = await handleStream('series', 'tt0903747:2:3', { search: createSearch({ sources: [] }), resolve: async () => q, ...deps, onLog: l => lines.push(l) });
    return { out, log: lines.join('\n') };
  };

  it('metadados falharam: resposta vazia COM motivo e tempo no log, sem buscar nas fontes', async () => {
    let searched = false;
    const { out, log } = await logOf({
      resolve: async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); },
      search: async () => { searched = true; return { releases: [], reports: [], complete: true, fromCache: false }; },
    });
    expect(out).toEqual({ streams: [] });
    expect(searched).toBe(false);
    expect(log).toMatch(/metadados:TIMEOUT \d+ms/);
    expect(log).not.toContain('aborted');
  });

  it('metadados ok: o tempo aparece; cada fonte mostra rótulo e tempo; todas falhando é dito', async () => {
    const failing: Source = { id: 'comando', search: async () => { throw fetchFailed('ECONNRESET'); } };
    const other: Source = { id: 'knaben', search: async () => { throw fetchFailed('ENOTFOUND', { hostname: 'x.test' }); } };
    const { out, log } = await logOf({ search: createSearch({ sources: [failing, other] }) });
    expect(out).toEqual({ streams: [] });
    expect(log).toMatch(/metadados:\d+ms/);
    expect(log).toMatch(/comando:ECONNRESET \d+ms/);
    expect(log).toMatch(/knaben:DNS_ERROR \d+ms/);
    expect(log).toContain('todas as fontes falharam');
  });

  it('a busca recebe o que sobra do prazo total de 8 s', async () => {
    let deadline = 0;
    await logOf({
      resolve: async () => { await new Promise(r => setTimeout(r, 300)); return q; },
      search: async (_q, opts) => { deadline = opts?.deadlineMs ?? Infinity; return { releases: [], reports: [], complete: true, fromCache: false }; },
    });
    expect(deadline).toBeGreaterThan(6000);
    expect(deadline).toBeLessThanOrEqual(8000 - 300);
  });

  it('TorBox: falha do checkcached aparece no log com o rótulo (sem chave, sem URL)', async () => {
    const release = { title: 'Breaking Bad S02E03 Dublado 1080p', hash: 'a'.repeat(40), magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}`, source: 'm' };
    const down = (async () => new Response('', { status: 502 })) as typeof fetch;
    const { out, log } = await logOf({
      search: createSearch({ sources: [{ id: 'm', search: async () => [release] }] }),
      torbox: { client: new TorBox('chave-falsa', down), tokens: createTokens('c'.repeat(64)) },
      publicUrl: 'http://addon.test',
    });
    expect(out.streams).toHaveLength(1);
    expect(log).toMatch(/torbox:service-unavailable \d+ms/);
    expect(log).not.toContain('chave-falsa');
    expect(log).not.toContain('api.torbox.app');
  });
});

describe('erro inesperado no servidor: só rótulo no log', () => {
  it('nunca a mensagem da exceção', async () => {
    const lines: string[] = [];
    const app = createApp({ search: async () => { throw new Error('mensagem com https://site.test/?token=segredo'); }, resolve: async () => ({ type: 'movie', id: 'tt1', title: 'X' }), onLog: l => lines.push(l) });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/stream/movie/tt0111161.json`);
      expect(await res.json()).toEqual({ streams: [] });
      expect(lines.join('\n')).not.toContain('segredo');
      expect(lines.join('\n')).toContain('erro:');
    } finally { app.closeAllConnections(); app.close(); }
  });
});
