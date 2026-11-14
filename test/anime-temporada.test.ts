import { describe, expect, it } from 'vitest';
import { episodeFit, matchesWork } from '../src/match.js';
import { rank } from '../src/rank.js';
import { runStream } from '../src/handler.js';
import { createTokens } from '../src/tokens.js';
import { TorBox } from '../src/torbox.js';
import type { Query, Release } from '../src/types.js';
import { FAKE_KEY, fakeTorbox, files, newState } from './fake-torbox.js';

// Frente M: anime do Kitsu vem sem temporada; a `asImdb` (que o Kitsu informa) dá a temporada para as fontes
// internacionais. Nomes tirados da medição real de 13/11/2026 (Aniraws, Nyaa, Knaben, ApiBay, TheRARBG).
const onePiece: Query = { type: 'anime', id: 'kitsu:12', title: 'One Piece', year: 1999, episode: 1,
  asImdb: { type: 'series', id: 'tt0388629', title: 'One Piece', year: 1999, season: 1, episode: 1 } };
const shippuden: Query = { type: 'anime', id: 'kitsu:1555', title: 'Naruto: Shippuuden', aliases: ['Naruto Shippuden'], year: 2007, episode: 33,
  asImdb: { type: 'series', id: 'tt0988824', title: 'Naruto: Shippuden', year: 2007, season: 2, episode: 1 } };
const jujutsu: Query = { type: 'anime', id: 'kitsu:42765', title: 'Jujutsu Kaisen', year: 2020, episode: 1,
  asImdb: { type: 'series', id: 'tt12343534', title: 'Jujutsu Kaisen', year: 2020, season: 1, episode: 1 } };
const aotPart2: Query = { type: 'anime', id: 'kitsu:44240', title: 'Attack on Titan: The Final Season Part 2', aliases: ['Shingeki no Kyojin: The Final Season Part 2'], year: 2022, episode: 1,
  asImdb: { type: 'series', id: 'tt2560140', title: 'Attack on Titan', year: 2013, season: 4, episode: 17 } };
const frieren2: Query = { type: 'anime', id: 'kitsu:1', title: 'Sousou no Frieren 2nd Season', year: 2026, episode: 1,
  asImdb: { type: 'series', id: 'tt22248376', title: "Frieren: Beyond Journey's End", year: 2023, season: 2, episode: 1 } };
const kimetsu: Query = { type: 'anime', id: 'kitsu:41370', title: 'Kimetsu no Yaiba', year: 2019, episode: 1,
  asImdb: { type: 'series', id: 'tt9335498', title: 'Demon Slayer: Kimetsu no Yaiba', year: 2019, season: 1, episode: 1 } };

const rel = (title: string, detail?: string): Release => ({ title, ...(detail ? { detail } : {}), hash: 'a'.repeat(40), magnet: 'magnet:?', source: 'Aniraws', origin: 'internacional' });

describe('anime do Kitsu: temporada explícita no release tem de bater com a da asImdb', () => {
  it('SxxEyy de outra temporada sai (One Piece ep 1 ≠ S30E01/S23E01/S00E01)', () => {
    expect(episodeFit('[AnoZu] One Piece S23E01 1080p CR WEB-DL Dual-Audio', onePiece)).toBe('wrong');
    expect(episodeFit('[ToonsHub] One Piece S30E01 1080p CR WEB-DL DUAL', onePiece)).toBe('wrong');
    expect(episodeFit('[VARYG] One Piece S00E01 One Piece Heroines 1080p', onePiece)).toBe('wrong');
    expect(episodeFit('[Judas] JUJUTSU KAISEN - S03E01 [1080p]', jujutsu)).toBe('wrong');
    expect(episodeFit('[Judas] Jujutsu Kaisen - S01E01 [1080p]', jujutsu)).toBe('exact');
  });

  it('"Season N" / "Nth Season" de outra temporada sai (Shippuden ep 33 = S2E1)', () => {
    expect(episodeFit('[IceBlue] Naruto Shippuden (Season 1) - [Multi-Dub][Dublado] 576p DVD', shippuden)).toBe('wrong');
    expect(episodeFit('Naruto: Shippûden - Season 02 (English Dubbed) Shippuuden 33-53', shippuden)).toBe('pack');
    expect(episodeFit('[Erai-raws] Sousou no Frieren 2nd Season - 01 [1080p]', { ...frieren2, title: 'Sousou no Frieren', asImdb: { ...frieren2.asImdb!, season: 1 } })).toBe('wrong');
    expect(episodeFit('[Dubs-Empire] Jujutsu Kaisen S02 [WEB][1080p][Multi-Dub]', jujutsu)).toBe('wrong');
  });

  it('com a temporada certa, o episódio do SxxEyy é o do IMDb (AoT Part 2 ep 1 = S04E17, não S04E01)', () => {
    expect(episodeFit('[Judas] Shingeki no Kyojin - S04E01 (Attack on Titan) [1080p]', aotPart2)).toBe('wrong');
    expect(episodeFit('Shingeki no Kyojin - S04E17 - 1080p WEB x264 -NanDesuKa (CR).mkv', aotPart2)).toBe('exact');
    expect(episodeFit('Naruto Shippuden S02E01 [Dual Audio]', shippuden)).toBe('exact');
    // O apelido do Kitsu diz "Season 2" e o IMDb também: mesmo assim o S02E01 é da Part 1.
    const mushoku: Query = { type: 'anime', id: 'kitsu:47694', title: 'Mushoku Tensei II: Isekai Ittara Honki Dasu Part 2', aliases: ['Mushoku Tensei: Jobless Reincarnation Season 2 Part 2'], episode: 1,
      asImdb: { type: 'series', id: 'tt13293588', title: 'Mushoku Tensei: Jobless Reincarnation', season: 2, episode: 13 } };
    expect(episodeFit('[Judas] Mushoku Tensei (Jobless Reincarnation) - S02E01 [1080p]', mushoku)).toBe('wrong');
    expect(episodeFit('[Judas] Mushoku Tensei (Jobless Reincarnation) - S02E13 [1080p]', mushoku)).toBe('exact');
  });

  it('casos certos que a 1ª versão tirava na medição: "S2 - 01" e "The Final Season 60"', () => {
    const solo: Query = { type: 'anime', id: 'kitsu:48671', title: 'Ore dake Level Up na Ken: Season 2 - Arise from the Shadow', episode: 1,
      asImdb: { type: 'series', id: 'tt21209876', title: 'Solo Leveling', season: 2, episode: 1 } };
    expect(episodeFit('[SanKyuu] Ore dake Level Up na Ken (Solo Leveling) S2 - 01 [WEB 1080p]', solo)).toBe('exact');
    expect(episodeFit('[SanKyuu] Ore dake Level Up na Ken (Solo Leveling) S2 - 02 [WEB 1080p]', solo)).toBe('wrong');
    expect(episodeFit('[Rip Time] Demon Slayer_ Kimetsu no Yaiba S4 - 01 [1080p]', kimetsu)).toBe('wrong');
    const aot: Query = { type: 'anime', id: 'kitsu:42422', title: 'Attack on Titan: The Final Season', episode: 1,
      asImdb: { type: 'series', id: 'tt2560140', title: 'Attack on Titan', season: 4, episode: 1 } };
    expect(episodeFit('[Anipakku] Shingeki no Kyojin. The Final Season 60 (V2).mkv', aot)).not.toBe('wrong');
  });

  it('a temporada do título do Kitsu também vale ("2nd Season" × S02E01 / "2nd Season - 01")', () => {
    expect(episodeFit('[DKB] Sousou no Frieren - S02E01 [1080p]', frieren2)).toBe('exact');
    expect(episodeFit('[Erai-raws] Sousou no Frieren 2nd Season - 01 [1080p]', frieren2)).toBe('exact');
  });

  it('release sem marca de temporada segue pelo número absoluto; sem asImdb nada muda', () => {
    expect(episodeFit('[Joker] One Piece - 001 [1080p][Dual-Audio]', onePiece)).toBe('exact');
    expect(episodeFit('[Erai-raws] Naruto Shippuuden - 033 [1080p]', shippuden)).toBe('exact');
    const sem = { ...onePiece, asImdb: undefined };
    expect(episodeFit('[ToonsHub] One Piece S30E01 1080p CR WEB-DL DUAL', sem)).toBe('exact');
  });

  it('no rank, o detail (nome do arquivo) também é julgado pela temporada', () => {
    const dual = '[ToonsHub] One Piece 1080p DUAL (Dual-Audio, Portuguese) ';
    expect(rank([rel(dual + '- 01', 'One.Piece.S30E01.1080p.mkv')], onePiece)).toHaveLength(0);
    expect(rank([rel(dual + '- 01', 'One.Piece.S01E01.1080p.mkv')], onePiece)).toHaveLength(1);
  });
});

describe('anime numerado pelo IMDb (SxxEyy da temporada do IMDb): o /play procura o arquivo pelo IMDb', () => {
  const mushoku: Query = { type: 'anime', id: 'kitsu:47694', title: 'Mushoku Tensei II: Isekai Ittara Honki Dasu Part 2', aliases: ['Mushoku Tensei: Jobless Reincarnation'], episode: 1,
    asImdb: { type: 'series', id: 'tt13293588', title: 'Mushoku Tensei: Jobless Reincarnation', season: 2, episode: 13 } };
  const H = 'b'.repeat(40);
  const dual = (title: string): Release => ({ title, hash: H, magnet: `magnet:?xt=urn:btih:${H}`, source: 'Aniraws', origin: 'internacional' });

  it('rank marca via: imdb só quando o release usa a numeração do IMDb', () => {
    expect(rank([dual('[ZeroBuild] Mushoku Tensei: Jobless Reincarnation - S02E13 [Dual Audio] (Portuguese)')], mushoku)[0]).toMatchObject({ via: 'imdb' });
    const solto = rank([dual('[Erai-raws] Mushoku Tensei: Jobless Reincarnation - 01 [Dual Audio] (Portuguese)')], mushoku);
    expect(solto).toHaveLength(1);
    expect(solto[0]!.via).toBeUndefined();
  });

  it('com TorBox: o token leva S2E13 e o arquivo "S02E13" é achado (antes: e=1 → 404)', async () => {
    const state = newState();
    state.cached.set(H, files('Mushoku.Tensei.Jobless.Reincarnation.S02E13.1080p.mkv'));
    const tokens = createTokens('d'.repeat(64));
    const { streams } = await runStream('anime', 'kitsu:47694:1', {
      resolve: async () => mushoku,
      search: async () => ({ releases: [dual('[ZeroBuild] Mushoku Tensei: Jobless Reincarnation - S02E13 [Dual Audio] (Portuguese)')], reports: [{ id: 'aniraws', ok: true, count: 1, ms: 1 }], complete: true, fromCache: false }),
      torbox: { client: new TorBox(FAKE_KEY, fakeTorbox(state).api), tokens },
    }, 'http://127.0.0.1:7100');
    expect(streams).toHaveLength(1);
    const v = tokens.verify((streams[0] as { url: string }).url.split('/play/')[1]!);
    expect(v).toMatchObject({ ok: true, claim: { h: H, k: 'series', s: 2, e: 13 } });
    expect(JSON.stringify(streams[0])).not.toContain('sem o episódio');
  });
});

describe('anime: obra derivada com o mesmo nome', () => {
  it('"One Piece Heroines" (especial) não é One Piece', () => {
    expect(matchesWork('[SubsNoJutsu] One Piece - Heroines - S01E01 (1080p WEB AAC x265)', onePiece)).toBe(false);
    expect(matchesWork('[Joker] One Piece - 001 [1080p][Dual-Audio]', onePiece)).toBe(true);
  });

  it('arco com nome próprio ("-hen") é outra entrada do Kitsu: fica de fora quando o pedido não é ele', () => {
    expect(matchesWork('[Erai-raws] Kimetsu no Yaiba - Hashira Geiko Hen - 01 [1080p]', kimetsu)).toBe(false);
    expect(matchesWork('[NeoLX] Kimetsu no Yaiba - Katanakaji no Sato-hen - 01 [1080p]', kimetsu)).toBe(false);
    expect(matchesWork('[Erai-raws] One Piece - Gyojin Tou-hen - 01 [1080p]', onePiece)).toBe(false);
    const arco: Query = { type: 'anime', id: 'kitsu:2', title: 'Kimetsu no Yaiba: Katanakaji no Sato-hen', episode: 1 };
    expect(matchesWork('[NeoLX] Kimetsu no Yaiba - Katanakaji no Sato-hen - 01 [1080p]', arco)).toBe(true);
    expect(matchesWork('[Erai-raws] Kimetsu no Yaiba - 01 [1080p]', kimetsu)).toBe(true);
  });
});
