import { describe, expect, it } from 'vitest';
import { episodeFit } from '../src/match.js';
import { rankAll } from '../src/rank.js';
import { parseNyaa } from '../src/sources/nyaa.js';
import type { Query } from '../src/types.js';

const aot: Query = { id: 'kitsu:7442:5', type: 'anime', title: 'Shingeki no Kyojin', episode: 5, asImdb: { id: 'tt2560140', type: 'series', title: 'Attack on Titan', season: 1, episode: 5 } };
const T1 = '[IceBlue] Shingeki no Kyojin (1º Temporada) - [PT-BR][Dublado] 1080p WEB-DL (Attack on Titan)';
const T1b = '[IceBlue] Tokyo Ghoul (1° Temporada) - [PT-BR][Dublado] 1080p WEB-DL';
const T2 = '[IceBlue] Shingeki no Kyojin (2º Temporada) - [PT-BR][Dublado] 1080p WEB-DL (Attack on Titan)';

describe('frente AD — Nyaa: "(1º/1°/2ª Temporada)" é temporada', () => {
  it('pacote da temporada certa é pack; de outra temporada é wrong', () => {
    expect(episodeFit(T1, aot)).toBe('pack');
    expect(episodeFit(T1b, { ...aot, title: 'Tokyo Ghoul' })).toBe('pack');
    expect(episodeFit(T2, aot)).toBe('wrong');
    expect(episodeFit('[AT] Tokyo Ghoul re  - 2ª Temporada 01 ~ 12 [1080] (Dublado)', { ...aot, title: 'Tokyo Ghoul' })).toBe('wrong');
  });
  it('o rank deixa o pacote dublado passar', () => {
    const rss = `<rss><item><title>${T1}</title><nyaa:infoHash>${'a'.repeat(40)}</nyaa:infoHash><nyaa:seeders>9</nyaa:seeders></item></rss>`;
    expect(rankAll(parseNyaa(rss), aot)).toHaveLength(1);
  });
});
