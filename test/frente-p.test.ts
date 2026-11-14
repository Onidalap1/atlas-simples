/**
 * Frente P — erros de episódio da 1ª rodada da bateria (2026-11-13-2252).
 * As listas de arquivos são as reais do TorBox (checkcached, só leitura), copiadas em fixtures/frente-p-arquivos.json.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pickFile, type Want } from '../src/episode-file.js';
import { episodeFit, matchesWork, titleMatches } from '../src/match.js';
import { rank } from '../src/rank.js';
import { parsePost } from '../src/sources/comando.js';
import type { Candidate, Query, Release } from '../src/types.js';
import { wantOf } from '../src/handler.js';
import { createTokens } from '../src/tokens.js';

interface Caso { pedido: string; release: string; detalhe?: string; fonte: string; arquivos: { name: string; size?: number }[] }
const casos = JSON.parse(readFileSync(new URL('./fixtures/frente-p-arquivos.json', import.meta.url), 'utf8')) as Record<string, Caso>;
const files = (k: string) => casos[k]!.arquivos;
const leaf = (f?: { name: string }) => f?.name.split('/').pop();

describe('obra errada: título curto dentro de outro nome', () => {
  const dark: Query = { id: 'tt0', type: 'series', title: 'Dark', year: 2017, season: 1, episode: 1 };
  it('"Dark" não casa com "DARK MOON THE BLOOD ALTAR" (Aniraws)', () => {
    expect(matchesWork(casos.dark!.release, dark)).toBe(false);
  });
  it('títulos curtos legítimos continuam casando', () => {
    expect(titleMatches('Dark S01E01 1080p WEB-DL Dual Audio', 'Dark')).toBe(true);
    expect(titleMatches('[Grupo] Dark - 1ª Temporada Completa (2017) Dublado', 'Dark')).toBe(true);
    expect(titleMatches('Dark (2017) S01 Completa', 'Dark')).toBe(true);
    expect(titleMatches('Dark.S01E01.Secrets.1080p', 'Dark')).toBe(true);
    expect(titleMatches('Friends - The Complete Series 1080p', 'Friends')).toBe(true);
    expect(titleMatches('Friends 1ª a 10ª Temporada Completa Dublado', 'Friends')).toBe(true);
    expect(titleMatches('3% 1ª Temporada Completa (2016) Nacional', '3%')).toBe(true);
    expect(titleMatches('3% S01E01 1080p', '3%')).toBe(true);
  });
  it('título de várias palavras não muda ("Breaking Bad A Química do Mal")', () => {
    expect(titleMatches('Breaking Bad: A Química do Mal 2ª Temporada (2009)', 'Breaking Bad')).toBe(true);
    expect(titleMatches('House of the Dragon – A Casa do Dragão 1ª Temporada (2022)', 'House of the Dragon')).toBe(true);
  });
});

describe('Comando: entidade HTML no nome do arquivo (dn)', () => {
  it('"24&ordf; Temporada" vira "24ª Temporada" e o pacote da 24ª sai do pedido 5x1', () => {
    const html = '<a href="magnet:?xt=urn:btih:c36af52a5b77fbd2e5b1c2576bc7087a7870df80&amp;dn=Os%20Simpsons%2024%26ordf%3B%20Temporada%20720p%20dublado%20-%20Filmes%20Beta">x</a>';
    const [r] = parsePost(html, { url: 'https://comando.example/p', title: casos['simpsons-s24']!.release });
    expect(r!.detail).toBe('Os Simpsons 24ª Temporada 720p dublado - Filmes Beta');
    const q: Query = { id: 'tt0', type: 'series', title: 'The Simpsons', season: 5, episode: 1 };
    expect(episodeFit(r!.detail!, q)).toBe('wrong');
    expect(rank([r!], q)).toHaveLength(0);
  });
});

describe('rótulo do magnet diz o episódio ou a parte', () => {
  const casa: Query = { id: 'tt0', type: 'series', title: 'House of the Dragon', season: 1, episode: 1 };
  it('"S01.1080p | Episódio 02" é o episódio 2, não o pacote da temporada', () => {
    expect(episodeFit(casos['casa-dragao-e02']!.detalhe!, casa)).toBe('wrong');
    expect(episodeFit('S01.1080p | Episódio 01 | Dual Áudio', casa)).toBe('exact');
    expect(episodeFit('1080p EPISÓDIOS 05/07 DUAL ÁUDIO', { ...casa, season: 5 })).toBe('wrong');
    expect(episodeFit('1080p EPISÓDIOS 05/07 DUAL ÁUDIO', { ...casa, season: 5, episode: 6 })).toBe('pack');
    expect(episodeFit('1080p EPISÓDIO 08 FINAL DUAL ÁUDIO', { ...casa, season: 5, episode: 8 })).toBe('exact');
    expect(episodeFit('01º AO 28º EPISÓDIO DUAL ÁUDIO MP4 1080P', { ...casa, episode: 1 })).toBe('pack');
  });
  it('"Volume 2"/"Parte 02" não tem o episódio 1', () => {
    const st5: Query = { id: 'tt0', type: 'series', title: 'Stranger Things', season: 5, episode: 1 };
    expect(episodeFit(casos['stranger-things-s05-vol2']!.detalhe!, st5)).toBe('wrong');
    expect(episodeFit(casos['one-piece-parte02']!.detalhe!, { id: 'tt0', type: 'series', title: 'One Piece', season: 1, episode: 1 })).toBe('wrong');
    // o título do post junta as duas partes: continua pacote
    expect(episodeFit('Stranger Things - 4ª Temporada Parte 1 e 2 (2022) 5.1', { ...st5, season: 4 })).toBe('pack');
    // obra que tem "Part 2" no próprio nome: a parte é a obra, não um pedaço do pacote
    expect(episodeFit('Shingeki no Kyojin The Final Season Part 2 Batch', { id: 'kitsu:0', type: 'anime', title: 'Shingeki no Kyojin: The Final Season Part 2', episode: 1 })).toBe('pack');
  });
});

describe('arquivo do episódio em pacote (listas reais do TorBox)', () => {
  it('pasta "Extras" no NOME do torrent não faz tudo virar extra (Death Note)', () => {
    expect(leaf(pickFile(files('death-note-completo'), { type: 'anime', episode: 1 }))).toBe('[AnimeRG] Death Note - 01 [720p] [x265] [pseudo].mkv');
  });
  it('pasta "S01" + "Nome - 01" (Frieren, pedido pelo IMDb S01E01)', () => {
    expect(leaf(pickFile(files('frieren-ep01-28'), { type: 'series', season: 1, episode: 1 }))).toMatch(/^\[CR\] Sousou no Frieren - 01 /);
  });
  it('pasta "1º.Temporada" + "Naruto Classico 01.mkv"', () => {
    expect(leaf(pickFile(files('naruto-classico-1temp'), { type: 'series', season: 1, episode: 1 }))).toBe('Naruto Classico 01.mkv');
    expect(leaf(pickFile(files('naruto-classico-1temp'), { type: 'series', season: 1, episode: 25 }))).toBe('Naruto Classico 25.mkv');
    expect(pickFile(files('naruto-classico-1temp'), { type: 'series', season: 2, episode: 1 })).toBeUndefined();
  });
  it('Shippuden "2ª Temporada/033.mp4": número absoluto do Kitsu (ep 33 = IMDb S02E01)', () => {
    const want: Want = { type: 'series', season: 2, episode: 1, absolute: 33 };
    expect(leaf(pickFile(files('shippuden-2temp'), want))).toBe('033.mp4');
    expect(pickFile(files('shippuden-2temp'), { type: 'series', season: 2, episode: 1 })).toBeUndefined();
  });
  it('Simpsons 24ª temporada não tem o 5x1 (continua sem arquivo)', () => {
    expect(pickFile(files('simpsons-s24'), { type: 'series', season: 5, episode: 1 })).toBeUndefined();
  });
});

describe('filme dentro de coleção: o arquivo do ano pedido, nunca o maior', () => {
  const movie = (year: number): Want => ({ type: 'movie', year, exactRelease: true });
  it('O Poderoso Chefão (1972) → Parte I', () => {
    expect(leaf(pickFile(files('poderoso-chefao-trilogia'), movie(1972)))).toMatch(/^O Poderoso Chefão - Parte I 1080p \(1972\)/);
    expect(leaf(pickFile(files('poderoso-chefao-trilogia'), movie(1974)))).toMatch(/Parte II 1080p \(1974\)/);
  });
  it('De Volta para o Futuro (1985), das duas coleções com ano', () => {
    expect(leaf(pickFile(files('de-volta-colecao'), movie(1985)))).toMatch(/^De Volta Para o Futuro \(1985\)/);
    expect(leaf(pickFile(files('de-volta-comando'), movie(1985)))).toMatch(/De Volta Para o Futuro \(1985\)/);
  });
  it('O Rei Leão (1994): o ano está na pasta do filme', () => {
    expect(leaf(pickFile(files('rei-leao-trilogia'), movie(1994)))).toBe('O.Rei.Leão.1994.1080p.BluRay.x264.DUAL.WWW.COMANDOTORRENTS.COM.mkv');
  });
  it('Esqueceram de Mim (1990) da duologia', () => {
    expect(leaf(pickFile(files('esqueceram-duologia'), movie(1990)))).toMatch(/^Esqueceram de Mim \(1990\)/);
  });
  it('coleção sem ano nos arquivos ("Futuro.1/.2/.3"): sem palpite', () => {
    expect(pickFile(files('de-volta-dvdrip'), movie(1985))).toBeUndefined();
  });
  it('ano que não está na coleção: nada', () => {
    expect(pickFile(files('poderoso-chefao-trilogia'), movie(2001))).toBeUndefined();
  });
});

describe('rank: pacote da parte errada some antes de chegar ao TorBox', () => {
  it('Casa do Dragão 1x1: só fica o rótulo do episódio 1', () => {
    const base = { title: 'House of the Dragon – A Casa do Dragão 1ª Temporada (2022)', source: 'BaixeTorrent', origin: 'brasileira' as const, magnet: '' };
    const rel: Release[] = [
      { ...base, hash: 'a'.repeat(40), detail: 'S01.1080p | Episódio 01 | Dual Áudio' },
      { ...base, hash: 'b'.repeat(40), detail: 'S01.1080p | Episódio 02 | Dual Áudio' },
    ];
    expect(rank(rel, { id: 'tt0', type: 'series', title: 'House of the Dragon', season: 1, episode: 1 }).map(c => c.hash)).toEqual(['a'.repeat(40)]);
  });
});

describe('o token do /play leva o ano (filme) e o número absoluto (anime pelo IMDb)', () => {
  const cand = (over: Partial<Candidate> = {}): Candidate =>
    ({ title: 'x', hash: 'c'.repeat(40), magnet: '', source: 'Comando', origin: 'brasileira', audioPt: true, subPt: false, pack: true, ...over });
  it('filme: ano', () => {
    expect(wantOf(cand(), { id: 'tt0068646', type: 'movie', title: 'The Godfather', year: 1972 })).toMatchObject({ type: 'movie', year: 1972 });
  });
  it('anime achado pelo IMDb: temporada/episódio do IMDb + número do Kitsu', () => {
    const q: Query = { id: 'kitsu:1555', type: 'anime', title: 'Naruto: Shippuuden', episode: 33,
      asImdb: { id: 'tt0988824', type: 'series', title: 'Naruto: Shippuden', season: 2, episode: 1 } };
    expect(wantOf(cand({ via: 'imdb' }), q)).toEqual({ type: 'series', season: 2, episode: 1, exactRelease: false, absolute: 33 });
    expect(wantOf(cand(), q)).toEqual({ type: 'anime', episode: 33, exactRelease: false });
  });
  it('y e a sobrevivem à assinatura', () => {
    const t = createTokens('f'.repeat(64));
    const v = t.verify(t.sign({ h: 'c'.repeat(40), k: 'series', s: 2, e: 1, a: 33 }));
    expect(v).toEqual({ ok: true, claim: { h: 'c'.repeat(40), k: 'series', s: 2, e: 1, a: 33 } });
    const m = t.verify(t.sign({ h: 'c'.repeat(40), k: 'movie', x: true, y: 1972 }));
    expect(m).toEqual({ ok: true, claim: { h: 'c'.repeat(40), k: 'movie', x: true, y: 1972 } });
  });
});
