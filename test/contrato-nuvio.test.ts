import { describe, expect, it } from 'vitest';
import { toStream } from '../src/format.js';
import type { Candidate } from '../src/types.js';

/**
 * Contrato com o Nuvio (estudo em docs/ESTUDO-NUVIO.md).
 * O Nuvio resolve o torrent no debrid DELE: lê infoHash, sources, behaviorHints.filename e fileIdx.
 * Ele escolhe o arquivo por: nome exato -> S01E02/1x02 (vindo do player) -> fileIdx -> o maior.
 * Por isso o addon NÃO chuta filename nem fileIdx: um nome errado impede a escolha por episódio.
 */
const HASH = 'a'.repeat(40);
const base: Candidate = {
  title: 'Breaking Bad 2ª Temporada Dublado', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`,
  source: 'comando', audioPt: true, subPt: false, resolution: '1080p', pack: true,
};

describe('contrato com o Nuvio', () => {
  it('torrent: infoHash de 40 hex minúsculo e nenhum url http', () => {
    const s = toStream(base) as Record<string, unknown>;
    expect(s.infoHash).toMatch(/^[a-f0-9]{40}$/);
    expect(s.url).toBeUndefined();
    expect(s.externalUrl).toBeUndefined();
  });

  it('pacote de temporada: sem fileIdx e sem filename (o Nuvio acha o episódio pelo S/E do player)', () => {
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
