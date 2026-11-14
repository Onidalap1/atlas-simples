import { describe, expect, it, vi } from 'vitest';
import { resolveQuery } from '../src/meta.js';
import { rank } from '../src/rank.js';
import { feedUrls } from '../src/sources/aniraws.js';
import { pickDetails } from '../src/sources/therarbg.js';
import type { Query, Release } from '../src/types.js';

/**
 * Frente T (14/11, teste do usuário no Nuvio): Apotecária aberta pelo IMDb (`tt26743760:3:5`, tipo série) deu 0.
 * Do 3x5 em diante não há release com áudio PT (os grupos lançam só japonês ou DUAL jpn+eng); há legendados com
 * trilha POR, que pelo Kitsu aparecem e pelo IMDb não. 👤 14/11: anime japonês aberto pelo IMDb também mostra
 * legenda PT, sempre depois do áudio PT. Anime = Cinemeta com gênero Animation e país Japan.
 */
let n = 0;
const freshId = () => `tt${String(9_200_000 + ++n)}`;
const cinemeta = (meta: Record<string, unknown>) => vi.fn(async () => Response.json({ meta })) as unknown as typeof fetch;
const H = (k: number) => k.toString(16).padStart(40, '0');
const rel = (title: string, k: number, hints?: Release['hints']): Release => ({ title, hash: H(k), magnet: `magnet:?xt=urn:btih:${H(k)}`, source: 'Aniraws', origin: 'internacional', ...(hints ? { hints } : {}) });

const apotecaria: Query = { type: 'series', id: 'tt26743760', title: 'The Apothecary Diaries', year: 2023, season: 3, episode: 5, anime: true };

describe('anime japonês pelo IMDb (Cinemeta)', () => {
  it('Animation + Japan marca a consulta como anime; série e filme', async () => {
    const meta = { name: 'The Apothecary Diaries', year: '2023–', genres: ['Animation', 'Drama', 'History'], country: 'Japan' };
    const s = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 3, episode: 5 }, AbortSignal.timeout(2000), cinemeta(meta), [500], undefined);
    expect(s).toMatchObject({ type: 'series', season: 3, episode: 5, anime: true });
    const m = await resolveQuery('movie', { kind: 'imdb', id: freshId() }, AbortSignal.timeout(2000), cinemeta({ ...meta, name: 'Spirited Away', year: '2001', country: 'Japan, United States' }), [500], undefined);
    expect(m.anime).toBe(true);
  });

  it('animação de fora do Japão (South Park, Arcane) e série japonesa que não é animação: não é anime', async () => {
    for (const meta of [
      { name: 'South Park', genres: ['Animation', 'Comedy'], country: 'United States' },
      { name: 'Arcane', genres: ['Animation', 'Action'], country: 'United States, France' },
      { name: 'Alice in Borderland', genres: ['Drama', 'Thriller'], country: 'Japan' },
      { name: 'Breaking Bad' },
    ]) {
      const q = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 1, episode: 1 }, AbortSignal.timeout(2000), cinemeta(meta), [500], undefined);
      expect(q.anime, meta.name).toBeUndefined();
    }
  });
});

describe('rank: legenda PT no anime aberto pelo IMDb', () => {
  const dual = rel('[ToonsHub] The Apothecary Diaries S03E05 1080p CR WEB-DL DUAL AAC2.0 H.264 (Dual-Audio, Multi-Subs)', 1, { audioPt: false, subPt: true, source: 'page-label' });
  const multi = rel('[VARYG] The Apothecary Diaries S03E05 1080p CR WEB-DL MULTi AAC2.0 H.264 (Multi-Subs)', 2, { audioPt: true, subPt: true, source: 'page-label' });
  const outroEp = rel('[ToonsHub] The Apothecary Diaries S03E04 1080p CR WEB-DL AAC2.0 H.264 (Multi-Subs)', 3, { audioPt: false, subPt: true, source: 'page-label' });
  const semPt = rel('[Yameii] The Apothecary Diaries - S03E05 [English Dub] [CR WEB-DL 1080p H264 AAC]', 4);

  it('sem dublado: o legendado PT aparece (antes: lista vazia)', () => {
    const out = rank([dual, outroEp, semPt], apotecaria);
    expect(out.map(c => c.hash)).toEqual([H(1)]);
    expect(out[0]).toMatchObject({ audioPt: false, subPt: true });
  });

  it('com dublado: áudio PT primeiro, legendado embaixo', () => {
    expect(rank([dual, multi], apotecaria).map(c => [c.hash, c.audioPt])).toEqual([[H(2), true], [H(1), false]]);
  });

  it('série que não é anime continua só com áudio PT', () => {
    const { anime: _, ...serie } = apotecaria;
    expect(rank([dual, multi], serie).map(c => c.hash)).toEqual([H(2)]);
  });
});

describe('fontes: o anime pelo IMDb pede os legendados', () => {
  it('Aniraws: além do áudio, legenda POR e PT-BR do episódio', () => {
    const urls = feedUrls(apotecaria).map(u => new URL(u).searchParams);
    expect(urls.map(p => p.get('audio') ?? `sub:${p.get('subtitles')}:${p.get('episode_number')}`)).toEqual(['PT-BR', 'POR', 'sub:POR:5', 'sub:PT-BR:5']);
    const { anime: _, ...serie } = apotecaria;
    expect(feedUrls(serie)).toHaveLength(2);
  });

  it('TheRARBG: abre o "Multi-Subs" do episódio (pode trazer POR na legenda)', () => {
    const links = [{ title: '[Judas] Kusuriya no Hitorigoto (The Apothecary Diaries) - S03E05 [1080p][HEVC x265 10bit][Multi-Subs] (Weekly)', url: 'https://therarbg.com/post-detail/fc10b9/x/' }];
    expect(pickDetails(links, apotecaria)).toHaveLength(1);
    const { anime: _, ...serie } = apotecaria;
    expect(pickDetails(links, serie)).toHaveLength(0);
  });
});
