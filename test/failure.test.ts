import { describe, expect, it } from 'vitest';
import { describeFailure } from '../src/failure.js';
import { getText, SourceError } from '../src/sources/http.js';
import { DnsRecoveryError } from '../src/sources/network.js';
import { createSearch } from '../src/search.js';
import { handleStream } from '../src/handler.js';
import type { Query, Source } from '../src/types.js';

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
