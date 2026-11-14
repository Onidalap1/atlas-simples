import { describe, expect, it } from 'vitest';
import { rank } from '../src/rank.js';
import type { Query, Release } from '../src/types.js';

// 👤 14/11 (frente AB): "Dual Áudio" de site BR sem prova continua PT; com prova contrária na página
// (audioOther sem audioPt) perde o PT de todo: some, ou fica como legendado se a página der legenda PT.
const q: Query = { type: 'movie', id: 'tt0816692', title: 'Interstellar', year: 2014 };
const rel = (hash: string, hints?: Release['hints']): Release => ({
  title: 'Interstellar (2014) 1080p Dual Áudio', hash: hash.repeat(40), magnet: 'magnet:?x', source: 'comando', origin: 'brasileira', ...(hints ? { hints } : {}),
});

describe('idioma da página nega o "Dual Áudio" do título (frente AB)', () => {
  it('sem prova na página: continua PT', () => {
    expect(rank([rel('a')], q).map(c => c.audioPt)).toEqual([true]);
  });
  it('página diz só Inglês: sai da lista', () => {
    expect(rank([rel('b', { audioOther: true, source: 'page-label' })], q)).toHaveLength(0);
  });
  it('página diz Inglês + legenda Português: fica como legendado', () => {
    const [c] = rank([rel('c', { audioOther: true, subPt: true, source: 'page-label' })], q);
    expect(c).toMatchObject({ audioPt: false, subPt: true });
  });
  it('página com Português e Inglês: PT', () => {
    expect(rank([rel('d', { audioPt: true, source: 'page-label' })], q).map(c => c.audioPt)).toEqual([true]);
  });
});
