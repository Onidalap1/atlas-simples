import { describe, expect, it } from 'vitest';
import { pickFile } from '../src/episode-file.js';

const f = (name: string, size = 1000, id?: number) => ({ name, size, ...(id !== undefined ? { id } : {}) });
const serie = { type: 'series' as const, season: 2, episode: 3 };

describe('escolha do arquivo do episódio', () => {
  it('acha S02E03 dentro do pacote, olhando só o nome do arquivo', () => {
    const files = [f('BB.S02/BB.S02E02.mkv', 1, 0), f('BB.S02/BB.S02E03.mkv', 1, 1), f('BB.S02/BB.S02E04.mkv', 1, 2)];
    expect(pickFile(files, serie)?.id).toBe(1);
  });

  it('aceita 2x03 e zeros diferentes, mas não confunde S02E03 com S02E30 nem com a temporada errada', () => {
    expect(pickFile([f('BB 2x03.mkv', 1, 7)], serie)?.id).toBe(7);
    expect(pickFile([f('BB.S2E3.mkv', 1, 8)], serie)?.id).toBe(8);
    expect(pickFile([f('BB.S02E30.mkv'), f('BB.S03E03.mkv'), f('BB.S02E13.mkv')], serie)).toBeUndefined();
  });

  it('pacote sem o episódio: não toca o maior arquivo por palpite', () => {
    const files = [f('BB.S02E01.mkv', 9000), f('BB.S02E02.mkv', 8000), f('BB.S02E04.mkv', 7000)];
    expect(pickFile(files, serie)).toBeUndefined();
  });

  it('ignora sample, trailer, extras e legenda; duas versões do mesmo episódio ficam com a maior', () => {
    const files = [f('BB.S02E03.sample.mkv', 5, 1), f('Extras/BB.S02E03.mkv', 5, 2), f('BB.S02E03.srt', 5, 3), f('BB.S02E03.720p.mkv', 100, 4), f('BB.S02E03.1080p.mkv', 900, 5)];
    expect(pickFile(files, serie)?.id).toBe(5);
  });

  it('episódio duplo (S02E03-E04) vale para os dois', () => {
    expect(pickFile([f('BB.S02E03-E04.mkv', 1, 9)], serie)?.id).toBe(9);
  });

  it('fallback de nome: arquivo único sem marca de episódio, só quando o release é do episódio exato', () => {
    expect(pickFile([f('video.mkv', 1, 4)], { ...serie, exactRelease: true })?.id).toBe(4);
    expect(pickFile([f('video.mkv', 1, 4)], { ...serie, exactRelease: false })).toBeUndefined();
    expect(pickFile([f('video.mkv'), f('outro.mkv')], { ...serie, exactRelease: true })).toBeUndefined();
    expect(pickFile([f('BB.S02E04.mkv')], { ...serie, exactRelease: true })).toBeUndefined();
  });

  it('anime: "Nome - 04" e S01E04 sem exigir a temporada', () => {
    const anime = { type: 'anime' as const, episode: 4 };
    expect(pickFile([f('[Grupo] Overgeared - 03 [1080p].mkv'), f('[Grupo] Overgeared - 04 [1080p].mkv', 1, 6)], anime)?.id).toBe(6);
    expect(pickFile([f('Overgeared S01E04.mkv', 1, 3)], anime)?.id).toBe(3);
    expect(pickFile([f('[Grupo] Overgeared - 1080p.mkv')], anime)).toBeUndefined();
  });

  it('filme: um vídeo só; extras pequenos não atrapalham; dois parecidos é ambíguo', () => {
    const filme = { type: 'movie' as const };
    expect(pickFile([f('El.Camino.mkv', 8000, 1), f('Making.of.mkv', 300, 2), f('Sample/s.mkv', 1, 3)], filme)?.id).toBe(1);
    expect(pickFile([f('Filme.CD1.mkv', 4000), f('Filme.CD2.mkv', 3900)], filme)).toBeUndefined();
    expect(pickFile([f('leia-me.txt')], filme)).toBeUndefined();
  });
});

describe('nomes reais de pacotes brasileiros (TorBox, 12/11/2026)', () => {
  it('T01E02 (Temporada/Episódio) e .rmvb contam', () => {
    const dir = 'Game of Thrones Primeira Temporada Completa Dublada Pt_Br RMVB/';
    const files = [f(dir + 'Game.of.Thrones.T01E01.O.Inverno.rmvb', 2, 0), f(dir + 'Game.of.Thrones.T01E02.A.Estrada.rmvb', 2, 1), f(dir + 'Game.of.Thrones.T01E03.Lorde.rmvb', 2, 2)];
    expect(pickFile(files, { type: 'series', season: 1, episode: 2 })?.id).toBe(1);
    expect(pickFile(files, { type: 'series', season: 2, episode: 2 })).toBeUndefined();
  });

  it('pasta "2 Temporada" com arquivos "3 - Título.mp4": acha o episódio pela pasta + número inicial', () => {
    const dir = 'Breaking Bad 2 Temporada - The Pirate Filmes/';
    const files = [f(dir + '1 - Seven Thirty-Seven.mp4', 9, 0), f(dir + '10 - Over.mp4', 9, 1), f(dir + '13 - ABQ.mp4', 9, 2), f(dir + '3 - Bit by a Dead Bee.mp4', 9, 3)];
    expect(pickFile(files, serie)?.id).toBe(3);
    expect(pickFile(files, { type: 'series', season: 3, episode: 3 })).toBeUndefined(); // pasta é da 2ª
    expect(pickFile([f('Temporada 2/03 - Bit.mp4', 1, 4)], serie)?.id).toBe(4);
    expect(pickFile([f('Season 02/03. Bit.mkv', 1, 5)], serie)?.id).toBe(5);
    // sem temporada na pasta, número inicial não basta
    expect(pickFile([f('Breaking Bad/3 - Bit.mp4', 1, 6), f('Breaking Bad/4 - Down.mp4', 1, 7)], serie)).toBeUndefined();
  });
});
