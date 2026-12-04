/**
 * Frente AU (04/12) — filme "Normal" (2026, Bob Odenkirk), print do Nuvio:
 * 1) "The Loud House: Um Natal Fora do Normal (2025)" (RedeTorrents) no topo: título de UMA palavra casava no FIM
 *    de outro nome, porque depois dele vinha o ano.
 * 2) "Normal (2026) CAMRip 1080p Legendado" (Torrent dos Filmes) saía como "Áudio PT (MediaInfo)": o bloco do post
 *    diz "Idioma : Portugues | Inglês" (modelo copiado), mas o post é "VERSÃO MKV LEGENDADO (LEGENDA FIXA!)"
 *    (medido pela VM, 04/12). "Legendado" no nome vence a página.
 */
import { describe, expect, it } from 'vitest';
import { matchesWork, titleMatches } from '../src/match.js';
import { rank } from '../src/rank.js';
import type { Query, Release } from '../src/types.js';

const normal: Query = { type: 'movie', id: 'tt0000001', title: 'Normal', year: 2026, altYears: [2025] };
const H = (c: string) => c.repeat(40);

describe('título de uma palavra no fim de outro nome', () => {
  it('"Normal" não casa com "The Loud House: Um Natal Fora do Normal (2025)"', () => {
    expect(matchesWork('The Loud House: Um Natal Fora do Normal (2025) 5.1', normal)).toBe(false);
    expect(matchesWork('WEB-DL.1080P.MKV.5.1.-DUBLADO-DUAL-AUDIO-.The Loud House Um Natal Fora do Normal.2025.1080p.WEB-DL.DUAL.5.1', normal)).toBe(false);
    expect(matchesWork('The Loud House: Um Natal Fora do Normal Torrent (2025) Dual Áudio 5.1 WEB-DL 1080p', normal)).toBe(false);
  });
  it('outros nomes da busca "normal" (RedeTorrents/TDF, 04/12) também ficam de fora', () => {
    for (const t of ['Fabio Porchat: Fora do Normal (2025) Nacional', 'Um Mundo Normal (2020) WEB-DL 1080p Dual Áudio',
      'Uma Vida Quase Normal (2022) WEB-DL 1080p Dual Áudio', 'Tudo Bem Não Ser Normal 1ª Temporada Legendada',
      'A Normal World 2020 1080p', 'Paraxnormal (2025) Dual Áudio CAMRip 1080p'])
      expect(matchesWork(t, normal), t).toBe(false);
  });
  it('o próprio "Normal" continua casando (começo, grupo, site, marcas antes)', () => {
    expect(matchesWork('Normal (2026) CAMRip 1080p Legendado', normal)).toBe(true);
    expect(matchesWork('Normal.2025.1080p.CAMRip.Legendado.mkv', normal)).toBe(true);
    expect(matchesWork('[Grupo] Normal 2026 1080p WEB-DL', normal)).toBe(true);
    expect(matchesWork('www.UIndex.org    -    Normal 2026 1080p WEBRip x264', normal)).toBe(true);
    expect(matchesWork('DUBLADO DUAL AUDIO 1080P · WEB-DL.1080P.MKV.-DUBLADO-.Normal.2026.1080p', normal)).toBe(true);
  });
  it('"Dark" e os casos da frente P seguem iguais', () => {
    expect(titleMatches('Dark S01E01 1080p WEB-DL Dual Audio', 'Dark')).toBe(true);
    expect(titleMatches('[Grupo] Dark - 1ª Temporada Completa (2017) Dublado', 'Dark')).toBe(true);
    expect(titleMatches('Dark.S01E01.Secrets.1080p', 'Dark')).toBe(true);
    expect(titleMatches('Into the Dark S01E01 1080p', 'Dark')).toBe(false);
    expect(titleMatches('Breaking Bad: A Química do Mal 2ª Temporada (2009)', 'Breaking Bad')).toBe(true);
  });
});

describe('"Legendado" no nome vence o idioma da página', () => {
  const rel = (over: Partial<Release>): Release => ({
    title: 'Normal (2026) CAMRip 1080p Legendado', detail: 'Normal.2025.1080p.CAMRip.Legendado.mkv', hash: H('a'), magnet: '',
    source: 'Torrent dos Filmes', origin: 'brasileira', hints: { audioPt: true, subPt: true, source: 'page-label' }, ...over,
  });
  it('post legendado com "Idioma: Português" na página sai como legenda, não áudio PT', () => {
    const [c] = rank([rel({})], normal);
    expect(c?.audioPt).toBe(false);
    expect(c?.subPt).toBe(true);
  });
  it('sem "Legendado" no nome, a página ainda soma áudio PT', () => {
    const [c] = rank([rel({ title: 'Normal (2026) CAMRip 1080p', detail: 'Normal.2026.1080p.CAMRip.mkv' })], normal);
    expect(c?.audioPt).toBe(true);
  });
});
