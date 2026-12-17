import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePost } from '../src/sources/comando.js';
import { runStream } from '../src/handler.js';
import { finalize, rank, MAX_RESULTS } from '../src/rank.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import type { Candidate, Query, Release } from '../src/types.js';
import { FAKE_KEY, fakeTorbox, files, newState } from './fake-torbox.js';

// Frente W (👤 14/11): versões repetidas agrupadas (2 por grupo), o que não toca no fim, legenda PT em filme/série.
const H = (n: number) => n.toString(16).padStart(40, '0');
const bb: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 };
const rel = (n: number, title: string, source = 'S', seeders = 100 - n): Release =>
  ({ title, hash: H(n), magnet: `magnet:?xt=urn:btih:${H(n)}`, source, seeders, origin: 'internacional' });

describe('frente W: versões repetidas', () => {
  it('mesma fonte + resolução + avulso + dublado: só 2 (as de mais seeders)', () => {
    const out = rank([1, 2, 3, 4, 5].map(n => rel(n, `Breaking Bad S02E03 1080p Dublado v${n}`)), bb);
    expect(out.map(c => c.hash)).toEqual([H(1), H(2)]);
  });
  it('a variedade útil fica: outra resolução, outra fonte, pacote e legendado', () => {
    const out = rank([
      rel(1, 'Breaking Bad S02E03 1080p Dublado a'), rel(2, 'Breaking Bad S02E03 1080p Dublado b'), rel(3, 'Breaking Bad S02E03 1080p Dublado c'),
      rel(4, 'Breaking Bad S02E03 720p Dublado'), rel(5, 'Breaking Bad S02E03 1080p Dublado', 'Outra'),
      rel(6, 'Breaking Bad S02 1080p Dublado'), rel(7, 'Breaking Bad S02E03 1080p Legendado PT-BR'),
    ], bb);
    expect(out.map(c => c.hash).sort()).toEqual([1, 2, 4, 5, 6, 7].map(H).sort());
  });
});

describe('frente W: legenda PT em filme e série', () => {
  const filme: Query = { type: 'movie', id: 'tt0468569', title: 'The Dark Knight', year: 2008 };
  it('filme: legendado explícito entra como legenda (nunca áudio), sempre abaixo do dublado', () => {
    const out = rank([rel(1, 'The Dark Knight 2008 2160p Legendado PT-BR', 'S', 999), rel(2, 'The Dark Knight 2008 720p Dublado', 'S', 1)], filme);
    expect(out.map(c => [c.hash, c.audioPt, c.subPt])).toEqual([[H(2), true, false], [H(1), false, true]]);
  });
  it('sem marca explícita de PT não vira PT (MULTi/legenda sem idioma; frente AV: só no recuo "sem PT")', () => {
    const out = rank([rel(1, 'The Dark Knight 2008 1080p MULTi Subs'), rel(2, 'The Dark Knight 2008 1080p ENG')], filme);
    expect(out.length).toBe(2); // revisão da mestre: every() passa com lista vazia
    expect(out.every(c => c.noPt && !c.audioPt && !c.subPt)).toBe(true);
  });
});

describe('frente W: o que não toca no fim, marca antes do corte', () => {
  const cand = (n: number, audioPt = true): Candidate =>
    ({ ...rel(n, `x${n}`, `F${n}`), audioPt, subPt: !audioPt, pack: false, resolution: '1080p' });
  it('finalize: ⚡ dub → ⏳/⚠️ dub → ⚡ leg → ⏳/⚠️ leg (👤 14/11, revisto: dublado sempre em cima)', () => {
    const marks = new Map([[H(1), 'uncached'], [H(2), 'missing-episode'], [H(3), 'cached'], [H(4), 'cached'], [H(5), 'uncached']] as const);
    const out = finalize([cand(1), cand(2), cand(3, false), cand(4), cand(5, false)], marks);
    expect(out.map(c => c.hash)).toEqual([H(4), H(1), H(2), H(3), H(5)]);
  });

  it('handler: um ⚡ que o rank põe em 14º não some no corte em 12 e vem em 1º; ⏳ no fim', async () => {
    const state = newState();
    const releases = Array.from({ length: 14 }, (_, i) => rel(i + 1, `Breaking Bad S02E03 1080p Dublado`, `Fonte${i + 1}`));
    state.cached.set(H(14), files('Breaking.Bad.S02E03.1080p.mkv'));
    const { streams, report } = await runStream('series', 'tt0903747:2:3', {
      search: async () => ({ releases, reports: [], complete: true, fromCache: false }),
      resolve: async () => bb,
      torbox: { client: new TorBox(FAKE_KEY, fakeTorbox(state).api), tokens: createTokens('c'.repeat(64)) },
    }, 'http://127.0.0.1:1');
    expect(streams).toHaveLength(MAX_RESULTS);
    expect(report.items[0]).toMatchObject({ hash: H(14), cache: 'cached' });
    expect(report.items.slice(1).every(i => i.cache === 'uncached')).toBe(true);
    expect(streams[0]!.title).toContain('⚡');
    expect(report.torbox?.cached).toBe(1);
  });
});

describe('frente W + X: o bloco "Informações" do Comando no rank', () => {
  const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
  it('post "Dual Áudio" cuja página diz Idioma: Inglês → não é áudio PT; com Legenda: Português vira legenda', () => {
    const post = { url: 'https://comando1.com/coda/', title: 'O Poderoso Chefão: Desfecho Torrent (2021) Dual Áudio WEB-DL 1080p' };
    const coda: Query = { type: 'movie', id: 'tt0000001', title: 'The Godfather Coda', altTitles: ['O Poderoso Chefão: Desfecho'], year: 2021 };
    const out = rank(parsePost(fx('comando-post-poderoso-coda-ingles.html'), post), coda);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every(c => !c.audioPt && c.subPt)).toBe(true);
  });
  it('post "Dual Áudio" com Idioma: Português | Inglês continua áudio PT', () => {
    const post = { url: 'https://comando1.com/do-not-open/', title: 'Do Not Open Torrent (2026) Dual Áudio WEB-DL 1080p' };
    const q: Query = { type: 'movie', id: 'tt0000002', title: 'Do Not Open', year: 2026 };
    const out = rank(parsePost(fx('comando-post-do-not-open-dual.html'), post), q);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every(c => c.audioPt)).toBe(true);
  });
});

describe('frente W: mesmo torrent, "Dual Áudio" do post × "LEGENDADO" do arquivo (👤 14/11, ouvido: inglês)', () => {
  const q: Query = { type: 'series', id: 'tt11198330', title: 'House of the Dragon', season: 1, episode: 1 };
  const dual: Release = { ...rel(1, 'A Casa do Dragão 1ª Temporada (2022) Dual Áudio / Legendado', 'Comando'), title: 'House of the Dragon 1ª Temporada (2022) Dual Áudio / Legendado', detail: 'House.of.the.Dragon.S01E01.HDR.2160p.WEB.H265-GLHF[rartv]', origin: 'brasileira' };
  const leg: Release = { ...rel(1, 'x', 'RedeTorrents'), title: 'House of the Dragon - 1ª Temporada (2022)', detail: '01º EPISÓDIO LEGENDADO MKV 2160P · LEGENDADO-.House.of.the.Dragon.S01E01.HDR.2160p.WEB.H265-GLHF[rartv]', origin: 'brasileira' };
  it('vale o legendado, em qualquer ordem das fontes', () => {
    for (const rs of [[dual, leg], [leg, dual]]) {
      expect(rank(rs, q).map(c => [c.source, c.audioPt, c.subPt])).toEqual([['RedeTorrents', false, true]]);
    }
  });
});

describe('teste da marca neutra (ATLAS_TESTE_MARCA_NEUTRA, 17/12)', () => {
  const cand: any = { title: 'X S01E01', hash: 'a'.repeat(40), magnet: 'm', source: 't', resolution: '720p', audioPt: true, pack: false };
  const play = { url: 'http://x/play/t', cache: 'uncached' as const };
  it('ligada: o fora do cache sai sem ⏳ nem a palavra cache; desligada: igual a hoje', async () => {
    const { toStream } = await import('../src/format.js');
    expect(toStream(cand, play).title).toContain('⏳ TorBox: fora do cache');
    process.env.ATLAS_TESTE_MARCA_NEUTRA = '1';
    try {
      const t = toStream(cand, play).title;
      expect(t).not.toMatch(/⏳|cache/i);
      expect(t).toContain('baixa ao abrir');
      expect(toStream(cand, { url: 'u', cache: 'cached' }).title).toContain('⚡ Em cache no TorBox');
    } finally { delete process.env.ATLAS_TESTE_MARCA_NEUTRA; }
  });
});
