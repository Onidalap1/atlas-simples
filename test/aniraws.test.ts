import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAniraws, feedUrls, parseFeed, searchNames } from '../src/sources/aniraws.js';
import { rank, rankAll } from '../src/rank.js';
import { toStream } from '../src/format.js';
import { matchesWork, titleMatches } from '../src/match.js';
import { describeFailure } from '../src/failure.js';
import type { Query } from '../src/types.js';

// Respostas reais reduzidas de https://aniraws.org/api/v1/feed (13/11/2026), termo "(kusuriya no hitorigoto|the apothecary diaries)".
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const AUDIO = fixture('aniraws-apothecary-audio.json');
const LEGENDA = fixture('aniraws-apothecary-legenda-ep1.json');
const REAL = 'a9c4e8ccdf823bd545ae292aac3d6b79378653c5'; // o caso real do TheRARBG (ToonsHub, só nome em inglês)

const anime: Query = { type: 'anime', id: 'kitsu:50021', title: 'Kusuriya no Hitorigoto 3rd Season', aliases: ['The Apothecary Diaries Season 3'], episode: 1 };
const serie: Query = { type: 'series', id: 'tt26743760', title: 'The Apothecary Diaries', season: 3, episode: 1 };

describe('Aniraws: leitura da API', () => {
  const rel = parseFeed(AUDIO);

  it('lê hash, magnet, seeders, tamanho e o nome do arquivo (torrent de um arquivo só)', () => {
    const real = rel.find(r => r.hash === REAL)!;
    expect(real.title).toBe('[ToonsHub] The Apothecary Diaries S03E01 1080p CR WEB-DL MULTi AAC2.0 H.264 (Multi-Audio, Multi-Subs)');
    expect(real.magnet.startsWith(`magnet:?xt=urn:btih:${REAL}`)).toBe(true);
    expect(real.source).toBe('Aniraws');
    expect(real.seeders).toBeGreaterThan(0);
    expect(real.sizeBytes).toBeGreaterThan(1e9);
    expect(real.detail).toMatch(/\.mkv$/);
  });

  it('trilhas do arquivo (POR / PT-BR) viram indício de áudio PT; legendas POR viram indício de legenda', () => {
    expect(rel.find(r => r.hash === REAL)!.hints).toEqual({ audioPt: true, subPt: true, source: 'page-label' });
    const subs = parseFeed(LEGENDA);
    expect(subs.length).toBe(4);
    expect(subs.every(r => r.hints?.audioPt === false && r.hints.subPt === true)).toBe(true);
  });

  it('espanhol latino, "Dual-Audio" e "Multi-Subs" sem trilha POR não são áudio PT', () => {
    const [item] = JSON.parse(AUDIO);
    const latino = parseFeed(JSON.stringify([{ ...item, audio: ['JPN', 'ES-419', 'SPA'], subtitles: ['ENG', 'ES-419'] }]));
    expect(latino[0]!.hints).toBeUndefined();
    // Frente AV (👤 04/12): sem nenhum PT entra no recuo, mas nunca como PT.
    const ranked = rank(latino, anime);
    expect(ranked.length).toBe(1); // revisão da mestre: every() passa com lista vazia
    expect(ranked.every(c => c.noPt && !c.audioPt && !c.subPt)).toBe(true);
  });

  it('item ainda não processado (audio null) não ganha indício nenhum', () => {
    const [item] = JSON.parse(AUDIO);
    const pend = parseFeed(JSON.stringify([{ ...item, status: 'pending', audio: null, subtitles: null }]));
    expect(pend[0]!.hints).toBeUndefined();
  });

  it('hash inválido ou ausente fica de fora; magnet de outro hash é refeito com o hash certo', () => {
    const [item] = JSON.parse(AUDIO);
    const out = parseFeed(JSON.stringify([{ ...item, info_hash: 'xyz' }, { ...item, magnet_uri: `magnet:?xt=urn:btih:${'b'.repeat(40)}` }]));
    expect(out).toHaveLength(1);
    expect(out[0]!.magnet).toContain(REAL);
  });

  it('resposta que não é lista vira erro com rótulo (nunca "vazio" silencioso)', () => {
    expect(() => parseFeed('{"error":"x"}')).toThrow();
    expect(describeFailure((() => { try { parseFeed('<html>'); } catch (e) { return e; } })())).toBe('RESPOSTA_INVALIDA');
  });
});

describe('Aniraws: termos e URLs', () => {
  it('nome sem a temporada, título e apelido do Kitsu numa consulta só: (a|b)', () => {
    expect(searchNames(anime)).toEqual(['kusuriya no hitorigoto', 'the apothecary diaries']);
    expect(searchNames(serie)).toEqual(['the apothecary diaries']);
    expect(searchNames({ ...anime, title: 'Ore dake Level Up na Ken: Season 2 - Arise from the Shadow', aliases: ['Solo Leveling Season 2 -Arise from the Shadow-'] }))
      .toEqual(['ore dake level up na ken', 'solo leveling']);
    expect(searchNames({ ...anime, title: 'SPY×FAMILY Season 3', aliases: ['SPY x FAMILY Season 3'] })).toEqual(['spy x family']);
  });

  it('anime: áudio PT-BR e POR (sem filtro de episódio, pega pacotes) + legenda POR e PT-BR do episódio', () => {
    const urls = feedUrls(anime).map(u => new URL(u));
    expect(urls.every(u => u.origin + u.pathname === 'https://aniraws.org/api/v1/feed')).toBe(true);
    expect(urls.map(u => u.searchParams.get('q'))).toEqual(Array(4).fill('(kusuriya no hitorigoto|the apothecary diaries)'));
    expect(urls.map(u => [u.searchParams.get('audio'), u.searchParams.get('subtitles'), u.searchParams.get('episode_number')]))
      .toEqual([['PT-BR', null, null], ['POR', null, null], [null, 'POR', '1'], [null, 'PT-BR', '1']]);
  });

  it('série (IMDb): só as consultas de áudio (legenda sozinha não aparece em série)', () => {
    expect(feedUrls(serie).map(u => new URL(u).searchParams.get('audio'))).toEqual(['PT-BR', 'POR']);
    expect(feedUrls({ ...anime, title: 'X', aliases: [] })).toEqual([]); // sem palavra de 3+ letras a API recusa
  });
});

describe('Aniraws: episódio certo depois do rank', () => {
  const all = [...parseFeed(AUDIO), ...parseFeed(LEGENDA)].map(r => ({ ...r, origin: 'internacional' as const }));

  it('anime pelo Kitsu: o caso real e o VARYG S03E01 com áudio PT; S02E01 e S03E02 fora; legendados depois', () => {
    const out = rankAll(all, anime); // sem agrupar: aqui se mede o feed (o agrupamento tem teste próprio)
    const audio = out.filter(c => c.audioPt).map(c => c.hash.slice(0, 6));
    expect(audio.sort()).toEqual(['87b745', 'a9c4e8']);
    expect(out.map(c => c.hash.slice(0, 6))).not.toContain('6d52c9'); // S02E01
    expect(out.map(c => c.hash.slice(0, 6))).not.toContain('686954'); // S03E02
    const legenda = out.filter(c => !c.audioPt);
    expect(legenda.length).toBe(4);
    expect(legenda.every(c => c.subPt && c.ptFromPage)).toBe(true);
    expect(out.findIndex(c => !c.audioPt)).toBe(2); // áudio PT primeiro
    expect(toStream(out[0]!).title).toContain('🇧🇷 Áudio PT (MediaInfo)');
  });

  it('série pelo IMDb: áudio PT do S03E01 primeiro; legendados (frente W) depois', () => {
    const out = rank(all, serie);
    expect(out.filter(c => c.audioPt).map(c => c.hash.slice(0, 6)).sort()).toEqual(['87b745', 'a9c4e8']);
    expect(out.findIndex(c => !c.audioPt)).toBe(2);
  });
});

describe('Aniraws: busca', () => {
  it('as consultas vão em paralelo; uma falha não derruba as outras; todas falhando = erro', async () => {
    const seen: string[] = [];
    const f = vi.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url));
      seen.push(u.search);
      if (u.searchParams.get('audio') === 'POR') return new Response('erro', { status: 503 });
      return new Response(u.searchParams.get('subtitles') === 'POR' ? LEGENDA : u.searchParams.get('audio') ? AUDIO : '[]');
    });
    const out = await createAniraws(f as typeof fetch).search(anime, AbortSignal.timeout(2000));
    expect(f).toHaveBeenCalledTimes(4);
    expect(out.length).toBe(8);
    const off = vi.fn(async () => new Response('', { status: 403 }));
    const error = await createAniraws(off as typeof fetch).search(anime, AbortSignal.timeout(2000)).catch(e => e);
    expect(describeFailure(error)).toBe('BLOQUEADO');
  });

  it('respeita o signal (prazo total)', async () => {
    const hang = (_u: unknown, init?: RequestInit) => new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    const t0 = Date.now();
    await expect(createAniraws(hang as typeof fetch).search(anime, AbortSignal.timeout(50))).rejects.toBeDefined();
    expect(Date.now() - t0).toBeLessThan(500);
  });
});

describe('casar anime com nome de temporada e apelidos do Kitsu', () => {
  it('"X: Season 2 - Subtítulo" casa com o release da temporada 2 pelo nome base', () => {
    const w = 'Ore dake Level Up na Ken: Season 2 - Arise from the Shadow';
    expect(titleMatches('[ToonsHub] Solo Leveling S02E01 1080p CR WEB-DL (Ore dake Level Up na Ken, Multi-Audio, Multi-Subs)', w)).toBe(true);
    expect(titleMatches('[PacMan] Solo.Leveling.S01E01.1080p (Ore dake Level Up na Ken)', w)).toBe(false);
  });

  it('"×" vira "x": SPY×FAMILY casa com SPY x FAMILY', () => {
    expect(titleMatches('[ToonsHub] SPY x FAMILY S03E01 1080p CR WEB-DL', 'SPY×FAMILY Season 3')).toBe(true);
  });

  it('apelido do Kitsu casa como o título (com a mesma regra de temporada)', () => {
    const r = '[ToonsHub] The Apothecary Diaries S03E01 1080p CR WEB-DL MULTi AAC2.0 H.264 (Multi-Audio, Multi-Subs)';
    expect(matchesWork(r, { ...anime, aliases: undefined })).toBe(false); // antes: o caso real sumia
    expect(matchesWork(r, anime)).toBe(true);
    expect(matchesWork(r.replace('S03E01', 'S02E01'), anime)).toBe(false);
  });

  it('nome com "2nd Season" mas marca S04E01 é contraditório: fica de fora (era um especial, medido 13/11)', () => {
    const w = 'Kaijuu 8-gou 2nd Season';
    expect(titleMatches('[VARYG] Kaiju No 8 S04E01 The Platoon Leaders Real Feelings 1080p CR WEB-DL DUAL AAC2.0 H.264 (Kaijuu 8-gou 2nd Season, Multi-Subs)', w)).toBe(false);
    expect(titleMatches('Kaiju No 8 S02E01 Kaiju Weapon 1080p CR WEB-DL MULTi (Kaijuu 8-gou 2nd Season, Multi-Audio)', w)).toBe(true);
    expect(titleMatches('[Erai-raws] Kaijuu 8 Gou 2nd Season - 01 [1080p CR WEBRip HEVC EAC3][MultiSub]', w)).toBe(true);
  });
});
