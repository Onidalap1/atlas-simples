import { describe, expect, it } from 'vitest';
import { rankAll } from '../src/rank.js';
import { nyaa, parseNyaa } from '../src/sources/nyaa.js';
import type { Query } from '../src/types.js';

const H = (n: number) => String(n).repeat(40).slice(0, 40);
const item = (title: string, n: number) => `<item><title>${title}</title><guid isPermaLink="true">https://nyaa.si/view/${n}</guid><nyaa:infoHash>${H(n)}</nyaa:infoHash><nyaa:seeders>5</nyaa:seeders></item>`;
const q: Query = { id: 'kitsu:1:6', type: 'anime', title: 'Kanojo no Tomodachi', episode: 6 };

describe('frente AC — Nyaa: [PT-BR] de fansub é legenda, não áudio', () => {
  it('WF/FênixFansub com [PT-BR] (softsub/hardsub) e [DUAL] sem "audio" ficam só com legenda PT', () => {
    const rss = '<rss>' + [
      item('[WF] Kanojo no Tomodachi - 06 [1080p ADN WEBRip HEVC AAC][UNCENSORED][PT-BR]', 1),
      item('[FênixFansub] Kanojo no Tomodachi - 06 [PT-BR][UNC]', 2),
      item('[WF] Kanojo no Tomodachi - 06 [WEB-DL][DUAL][PT-BR]', 3),
    ].join('') + '</rss>';
    const out = rankAll(parseNyaa(rss), q);
    expect(out).toHaveLength(3);
    for (const r of out) expect(r).toMatchObject({ audioPt: false, subPt: true });
  });
  it('dublagem explícita continua áudio PT', () => {
    const t = (s: string) => rankAll(parseNyaa('<rss>' + item(s, 4) + '</rss>'), q)[0];
    expect(t('[IceBlue] Kanojo no Tomodachi - 06 [PT-BR][Dublado] 1080p')).toMatchObject({ audioPt: true });
    expect(t('[IceBlue] Kanojo no Tomodachi - 06 [PT-BR+ENG][Dual-Audio] 1080p')).toMatchObject({ audioPt: true });
    expect(t('[Infinite-Owari] Kanojo no Tomodachi - 06 [2xFLAC-JP][2xAC3-PT][Dual Audio][SoftSubs][PT-BR]')).toMatchObject({ audioPt: true });
  });
});

describe('frente AC — Nyaa: dublagens antigas só aparecem com "Dublado" na busca', () => {
  it('faz uma 2ª consulta só com o título + Dublado (sem o episódio) e junta sem repetir', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => {
      urls.push(String(u));
      const body = String(u).includes('Dublado')
        ? '<rss>' + item('[IceBlue] Kanojo no Tomodachi (1º Temporada) - [PT-BR][Dublado] 1080p', 7) + item('[X] Kanojo no Tomodachi - 06', 8) + '</rss>'
        : '<rss>' + item('[X] Kanojo no Tomodachi - 06', 8) + '</rss>';
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    const out = await nyaa.searchWith(q, new AbortController().signal, f);
    expect(urls.some(u => /q=Kanojo%20no%20Tomodachi%20Dublado/.test(u))).toBe(true);
    expect(out.map(r => r.hash).sort()).toEqual([H(7), H(8)].sort());
  });
});
