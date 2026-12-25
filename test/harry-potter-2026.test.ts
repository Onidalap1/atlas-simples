import { describe, expect, it } from 'vitest';
import { matchesWork } from '../src/match.js';
import { pickDetails, type Listing } from '../src/sources/therarbg.js';
import type { Query } from '../src/types.js';

/** 25/12/2026: estreia da série (tt13918446). Vinham o reality de 2021 e nenhum release de verdade. */
const hp: Query = { type: 'series', id: 'tt13918446', title: 'Harry Potter', altTitles: ['Harry Potter e a Pedra Filosofal'], year: 2026, season: 1, episode: 1 };

describe('Harry Potter 2026: outros programas com o mesmo começo de nome', () => {
  it.each([
    'Harry Potter: O Campeonato das Casas de Hogwarts 1ª Temporada Completa Torrent (2021) Dual Áudio',
    'Harry Potter - O Campeonato das Casas de Hogwarts 1ª Temporada (2021)',
    'Harry.Potter.O.Campeonato.Das.Casas.De.Hogwarts.S01E01.720p.WEB-DL.DUAL',
    'Harry Potter Hogwarts Tournament of Houses S01E01 1080p WEB',
    'Harry Potter Wizards of Baking S01E01 1080p AMZN WEB-DL',
  ])('não é a série: %s', name => expect(matchesWork(name, hp)).toBe(false));

  it.each([
    'Harry Potter S01E01 720p x264-FENiX',
    'Harry.Potter.S01E01.2160p.HMAX.WEB-DL.DDP5.1.ENG.Atmos.ITA.H265-TBK',
    'Harry Potter and the Philosophers Stone S01E01 1080p WEB H264-CAKES',
    'Harry Potter 1ª Temporada (2026) Dual Áudio',
  ])('é a série: %s', name => expect(matchesWork(name, hp)).toBe(true));

  it('ano anterior à estreia da série é outra obra; ano no próprio título não conta', () => {
    expect(matchesWork('Harry Potter 1ª Temporada (2021) Dual Áudio', hp)).toBe(false);
    const q1923: Query = { type: 'series', id: 'tt', title: '1923', year: 2022, season: 1, episode: 1 };
    expect(matchesWork('1923 S01E01 1080p WEB', q1923)).toBe(true);
    const got: Query = { type: 'series', id: 'tt', title: 'Doctor Who', year: 2005, season: 1, episode: 1 };
    expect(matchesWork('Doctor Who (2005) S01E01', got)).toBe(true);
  });
});

describe('TheRARBG: release sem marca no nome, com legenda PT só no MediaInfo', () => {
  const link = (title: string, seeders: number): Listing => ({ url: `https://therarbg.com/post-detail/${seeders}/x/`, title, seeders });
  it('abre os sem marca com mais seeders quando nenhum nome diz PT', () => {
    const picked = pickDetails([
      link('Harry Potter and the Philosophers Stone S01E01 XviD-AFG', 1),
      link('Harry Potter and the Philosophers Stone S01E01 1080p WEB H264-CAKES', 20853),
      link('Harry.Potter.S01E01.2160p.HMAX.WEB-DL.ENG.ITA.H265-TBK', 856),
      link('Harry Potter Wizards of Baking S01E01 1080p AMZN WEB-DL', 99999),
      link('Harry.Potter.S01E01.1080p.DUAL.ESP.ENG-ALBON', 1),
    ], hp).map(l => l.seeders);
    expect(picked).toEqual([1, 20853, 856, 1]); // o DUAL (marca no nome) e os sem marca, do mais compartilhado; o reality fica fora
  });
});
