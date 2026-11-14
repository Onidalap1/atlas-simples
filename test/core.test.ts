import { describe, expect, it } from 'vitest';
import { parseId } from '../src/ids.js';
import { detectLanguage } from '../src/language.js';
import { episodeFit, titleMatches } from '../src/match.js';
import { rank } from '../src/rank.js';
import { createSearch } from '../src/search.js';
import { parseKnaben } from '../src/sources/knaben.js';
import { parseApibay } from '../src/sources/apibay.js';
import { parseNyaa } from '../src/sources/nyaa.js';
import { handleStream } from '../src/handler.js';
import type { Query, Release, Source } from '../src/types.js';

const H = (n: number) => n.toString(16).padStart(40, '0');
const rel = (title: string, n = 1, extra: Partial<Release> = {}): Release => ({ title, hash: H(n), magnet: 'magnet:?xt=urn:btih:' + H(n), source: 't', ...extra });
const series: Query = { type: 'series', id: 'tt1', title: 'Breaking Bad', season: 2, episode: 3 };
const anime: Query = { type: 'anime', id: 'kitsu:1', title: 'Overgeared', episode: 4 };

describe('ids', () => {
  it('entende filme, série e anime', () => {
    expect(parseId('tt0111161')).toEqual({ kind: 'imdb', id: 'tt0111161' });
    expect(parseId('tt0903747:2:3.json')).toEqual({ kind: 'imdb', id: 'tt0903747', season: 2, episode: 3 });
    expect(parseId('kitsu:1376:5')).toEqual({ kind: 'kitsu', id: '1376', episode: 5 });
    expect(parseId('lixo')).toBeUndefined();
  });
});

describe('idioma', () => {
  it('só marcas explícitas contam como áudio português', () => {
    expect(detectLanguage('Show S01E01 1080p Dual Audio', 'brasileira').audioPt).toBe(true);
    expect(detectLanguage('Show.S01E01.Dublado.720p').audioPt).toBe(true);
    expect(detectLanguage('Show S01E01 MULTi 1080p').audioPt).toBe(false);
    expect(detectLanguage('Show S01E01 1080p WEB-DL').audioPt).toBe(false);
  });
  it('PT-BR com a palavra legenda é legenda, não áudio', () => {
    const l = detectLanguage('Anime - 04 [Legendado PT-BR]');
    expect(l.audioPt).toBe(false);
    expect(l.subPt).toBe(true);
  });
});

describe('idioma: "dual" só prova português em fonte brasileira ou com marca PT', () => {
  // slugs reais de fontes internacionais (TheRARBG / Nyaa)
  it('dual-audio com outro par de idiomas NÃO é português', () => {
    for (const t of [
      'toonshub-show-s01e01-1080p-web-dl-dual-audio-jap-eng',
      'Show.S01E01.1080p.WEB-DL.Dual-Audio-SpanishLat-Eng',
      'show-s01e01-720p-dual-audio-kor-eng',
      'Show S01E01 Dual Audio',
      'Show S01E01 DUAL 1080p',
      'Show S01E01 Dual Audio PT JAP',
    ]) expect(detectLanguage(t, 'internacional').audioPt, t).toBe(false);
  });
  it('dual com marca PT explícita conta mesmo em fonte internacional', () => {
    for (const t of ['show-s01e01-1080p-dual-audio-por-eng', 'Show S01E01 Dual Audio PT-BR ENG', 'Show.S01E01.DUAL.Portuguese.English.1080p'])
      expect(detectLanguage(t, 'internacional').audioPt, t).toBe(true);
  });
  it('sem origem declarada vale a regra internacional (mais estrita)', () => {
    expect(detectLanguage('Show S01E01 Dual Audio').audioPt).toBe(false);
  });
  it('fonte brasileira: "Dual Áudio" basta (casos do Comando)', () => {
    expect(detectLanguage('Breaking Bad – 1ª Temporada Completa Torrent 4K WEB-DL 2160p 5.1 Dual Áudio (2008)', 'brasileira').audioPt).toBe(true);
    expect(detectLanguage('Alien 1979 Dual Áudio', 'brasileira').audioPt).toBe(true);
  });
  it('dublado e nacional continuam valendo em qualquer fonte', () => {
    expect(detectLanguage('Show S01E01 Dublado 1080p', 'internacional').audioPt).toBe(true);
    expect(detectLanguage('Filme 2020 Nacional 720p', 'internacional').audioPt).toBe(true);
  });
  it('rank usa a origem do release', () => {
    const base = { hash: 'a'.repeat(40), magnet: 'm', source: 'X' };
    expect(rank([{ ...base, title: 'Breaking Bad S02E03 Dual Audio', origin: 'internacional' }], series)).toHaveLength(0);
    expect(rank([{ ...base, title: 'Breaking Bad S02E03 Dual Audio', origin: 'brasileira' }], series)).toHaveLength(1);
  });
});

describe('episódio', () => {
  it('aceita o certo e recusa o errado', () => {
    expect(episodeFit('Breaking Bad S02E03 1080p', series)).toBe('exact');
    expect(episodeFit('Breaking Bad S02E04 1080p', series)).toBe('wrong');
    expect(episodeFit('Breaking Bad S03E03 1080p', series)).toBe('wrong');
    expect(episodeFit('Breaking Bad S02 Complete', series)).toBe('pack');
    expect(episodeFit('Breaking Bad 1080p', series)).toBe('unknown');
  });
  it('anime usa número solto', () => {
    expect(episodeFit('[Grupo] Overgeared - 04 [1080p]', anime)).toBe('exact');
    expect(episodeFit('[Grupo] Overgeared - 05 [1080p]', anime)).toBe('wrong');
  });
  it('título precisa bater', () => {
    expect(titleMatches('Breaking.Bad.S02E03', 'Breaking Bad')).toBe(true);
    expect(titleMatches('Better Call Saul S02E03', 'Breaking Bad')).toBe(false);
  });
});

describe('ranking', () => {
  it('esconde sem português, remove duplicados e põe dublado primeiro', () => {
    const out = rank([
      rel('Breaking Bad S02E03 1080p WEB-DL', 1),
      rel('Breaking Bad S02E03 720p Dual Audio', 2, { seeders: 5, origin: 'brasileira' }),
      rel('Breaking Bad S02E03 1080p Dublado', 3, { seeders: 9 }),
      rel('Breaking Bad S02E03 1080p Dublado', 3),
      rel('Breaking Bad S02E04 1080p Dublado', 4),
    ], series);
    expect(out.map(c => c.hash)).toEqual([H(3), H(2)]);
  });
  it('anime aceita legenda portuguesa; série também, como legenda e nunca como áudio (frente W)', () => {
    const leg = rel('[G] Overgeared - 04 [1080p] Legendado PT-BR', 7);
    expect(rank([leg], anime)).toHaveLength(1);
    const serie = rank([{ ...leg, title: 'Breaking Bad S02E03 Legendado PT-BR' }], series);
    expect(serie.map(c => [c.audioPt, c.subPt])).toEqual([[false, true]]);
  });
});

describe('fontes', () => {
  it('lê Knaben, ApiBay e Nyaa', () => {
    expect(parseKnaben(JSON.stringify({ hits: [{ title: 'A S01E01', hash: H(9).toUpperCase(), seeders: 3, bytes: 10 }, { title: 'sem hash' }] }))).toHaveLength(1);
    expect(parseApibay(JSON.stringify([{ name: 'No results returned', info_hash: H(0) }]))).toHaveLength(0);
    expect(parseApibay(JSON.stringify([{ name: 'B', info_hash: H(8), seeders: '4', size: '9' }]))[0]?.seeders).toBe(4);
    const rss = `<rss><channel><item><title><![CDATA[X &amp; Y - 01]]></title><nyaa:infoHash>${H(7)}</nyaa:infoHash><nyaa:seeders>12</nyaa:seeders></item></channel></rss>`;
    expect(parseNyaa(rss)[0]).toMatchObject({ title: 'X & Y - 01', seeders: 12 });
  });
});

describe('busca com prazo total', () => {
  const slow = (ms: number, items: Release[]): Source => ({ id: 'lenta', search: () => new Promise(r => setTimeout(() => r(items), ms)) });
  const fast = (items: Release[]): Source => ({ id: 'rapida', search: async () => items });
  const broken: Source = { id: 'quebrada', search: async () => { throw new Error('x'); } };

  it('responde no prazo com o parcial e completa o cache depois', async () => {
    const search = createSearch({ sources: [fast([rel('a', 1)]), slow(150, [rel('b', 2)]), broken], deadlineMs: 30 });
    const first = await search(series);
    expect(first.complete).toBe(false);
    expect(first.releases.map(r => r.hash)).toEqual([H(1)]);
    await new Promise(r => setTimeout(r, 250));
    const second = await search(series);
    expect(second.fromCache).toBe(true);
    expect(second.releases).toHaveLength(2);
  });

  it('falha geral não vira vazio no cache', async () => {
    let calls = 0;
    const flaky: Source = { id: 'f', search: async () => { calls++; throw new Error('x'); } };
    const search = createSearch({ sources: [flaky], deadlineMs: 50 });
    await search(series); await search(series);
    expect(calls).toBe(2);
  });

  it('consultas iguais ao mesmo tempo dividem o trabalho', async () => {
    let calls = 0;
    const s: Source = { id: 's', search: async () => { calls++; await new Promise(r => setTimeout(r, 20)); return []; } };
    const search = createSearch({ sources: [s], deadlineMs: 200 });
    await Promise.all([search(series), search(series), search(series)]);
    expect(calls).toBe(1);
  });
});

describe('handler', () => {
  it('ponta a ponta com metadados simulados', async () => {
    const search = createSearch({ sources: [{ id: 'm', search: async () => [rel('Breaking Bad S02E03 1080p Dublado', 5, { seeders: 3 })] }] });
    const out = await handleStream('series', 'tt0903747:2:3', { search, resolve: async () => series });
    expect(out.streams).toHaveLength(1);
    expect(out.streams[0]).toMatchObject({ infoHash: H(5) });
    expect(await handleStream('series', 'lixo', { search })).toEqual({ streams: [] });
  });
});

describe('título com temporada do Kitsu', () => {
  it('"X 3rd Season" casa com o nome base + temporada 3, não com outra temporada', () => {
    expect(titleMatches('[ToonsHub] The Apothecary Diaries S03E01 (Kusuriya no Hitorigoto, Multi-Audio)', 'Kusuriya no Hitorigoto 3rd Season')).toBe(true);
    expect(titleMatches('Kusuriya no Hitorigoto S01E01', 'Kusuriya no Hitorigoto 3rd Season')).toBe(false);
    expect(titleMatches('Kusuriya no Hitorigoto - 01', 'Kusuriya no Hitorigoto 3rd Season')).toBe(false);
    expect(titleMatches('[Trix] Kusuriya no Hitorigoto Season 3 - 01', 'Kusuriya no Hitorigoto 3rd Season')).toBe(true);
    expect(titleMatches('Kusuriya no Hitorigoto 3rd Season - 01', 'Kusuriya no Hitorigoto 3rd Season')).toBe(true);
  });
});
