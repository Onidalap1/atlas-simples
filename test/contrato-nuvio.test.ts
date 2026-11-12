import { describe, expect, it } from 'vitest';
import { toStream } from '../src/format.js';
import type { Candidate } from '../src/types.js';

/**
 * Contrato com os clientes (estudo em docs/ESTUDO-NUVIO.md). O addon tem DOIS modos:
 *
 * 1) SEM TORBOX_API_KEY: stream de torrent. O cliente resolve no debrid DELE e a escolha do arquivo
 *    diverge entre clientes. Por isso o addon NÃO chuta filename nem fileIdx.
 * 2) COM TORBOX_API_KEY: o addon resolve o episódio e o stream é uma `url` http do próprio addon
 *    (/play/<token>). Sem infoHash: todos os clientes tratam `url` como vídeo direto.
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
  const url = 'http://192.168.0.10:7100/play/abc.def';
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
});
