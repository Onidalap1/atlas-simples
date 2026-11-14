import { afterEach, describe, expect, it, vi } from 'vitest';
import { ptReady, resolveQuery, setMetaLog, type TmdbOptions } from '../src/meta.js';
import { createSearch } from '../src/search.js';
import { handleStream } from '../src/handler.js';
import type { ParsedId } from '../src/ids.js';
import type { Query, Release, Source } from '../src/types.js';

/**
 * Frente Q, caso 1 (visto pelo usuário no celular): o TMDB passou do limite (metadados = 1502 ms), o título pt-BR
 * não veio, as fontes brasileiras buscaram só "The Dark Knight", voltaram 0 e o vazio ficou no cache.
 */
const KEY = 'a'.repeat(32);
let n = 0;
const freshId = () => `tt${String(9_100_000 + ++n)}`;
const H = (k: number) => k.toString(16).padStart(40, '0');

/** Cinemeta na hora; TMDB responde o título PT depois de `tmdbMs`. */
function fakeMeta(tmdbMs: number) {
  const calls = { tmdb: 0 };
  const f = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'The Dark Knight', year: '2008' } });
    if (url.hostname === 'api.themoviedb.org') {
      calls.tmdb++;
      await new Promise(r => setTimeout(r, tmdbMs));
      return Response.json({ movie_results: [{ title: 'Batman: O Cavaleiro das Trevas' }], tv_results: [] });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

describe('TMDB lento: o título PT não some', () => {
  afterEach(() => setMetaLog(undefined));

  it('a 1ª consulta segue sem esperar, marca ptMissing e loga tmdb:LENTO; o TMDB termina em segundo plano e a próxima já tem o título', async () => {
    const lines: string[] = [];
    setMetaLog(l => lines.push(l));
    const { f, calls } = fakeMeta(300);
    const tmdb: TmdbOptions = { key: KEY, fetch: f, waitMs: 50 };
    const id: ParsedId = { kind: 'imdb', id: freshId() };
    const t0 = Date.now();
    const first = await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], tmdb);
    expect(Date.now() - t0).toBeLessThan(250);
    expect(first.altTitles).toBeUndefined();
    expect(first.ptMissing).toBe(true);
    expect(lines.some(l => /^tmdb:LENTO tt\d+ \d+ms/.test(l))).toBe(true);

    await ptReady(first);
    const second = await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], tmdb);
    expect(second.altTitles).toEqual(['Batman: O Cavaleiro das Trevas']);
    expect(second.ptMissing).toBeUndefined();
    expect(calls.tmdb).toBe(1);
    expect(lines.join('\n')).not.toContain(KEY);
  });

  it('o abort do pedido (prazo dos metadados) não derruba o TMDB que já estava a caminho', async () => {
    const { f } = fakeMeta(150);
    const tmdb: TmdbOptions = { key: KEY, fetch: f, waitMs: 20 };
    const id: ParsedId = { kind: 'imdb', id: freshId() };
    const ctl = new AbortController();
    const first = await resolveQuery('movie', id, ctl.signal, f, [200], tmdb);
    ctl.abort();
    await ptReady(first);
    expect((await resolveQuery('movie', id, AbortSignal.timeout(2000), f, [200], tmdb)).altTitles).toEqual(['Batman: O Cavaleiro das Trevas']);
  });
});

describe('busca: o vazio sem o título PT não vale para a consulta com ele', () => {
  it('cache separado por título PT', async () => {
    const seen: (string[] | undefined)[] = [];
    const src: Source = { id: 'br', origin: 'brasileira', search: async q => { seen.push(q.altTitles); return []; } };
    const search = createSearch({ sources: [src] });
    const base: Query = { type: 'movie', id: 'tt0468569', title: 'The Dark Knight', year: 2008 };
    await search({ ...base, ptMissing: true });
    const r = await search({ ...base, altTitles: ['Batman: O Cavaleiro das Trevas'] });
    expect(r.fromCache).toBe(false);
    expect(seen).toEqual([undefined, ['Batman: O Cavaleiro das Trevas']]);
  });
});

describe('handler: título PT atrasado completa a busca em segundo plano', () => {
  afterEach(() => setMetaLog(undefined));

  it('Batman: 1ª abertura sem PT; quando o TMDB chega, a busca com o título PT roda sozinha e a 2ª abertura já vem do cache', async () => {
    const { f } = fakeMeta(200);
    const tmdb: TmdbOptions = { key: KEY, fetch: f, waitMs: 30 };
    const imdb = freshId();
    const release: Release = { title: 'Batman: O Cavaleiro das Trevas (2008) BluRay 1080p Dual Áudio', hash: H(7), magnet: 'magnet:?xt=urn:btih:' + H(7), source: 'Comando' };
    const asked: (string[] | undefined)[] = [];
    // a fonte brasileira só acha pelo nome PT (como o Comando e o RedeTorrents no caso real)
    const src: Source = { id: 'comando', origin: 'brasileira', search: async q => { asked.push(q.altTitles); return q.altTitles?.length ? [release] : []; } };
    const lines: string[] = [];
    const deps = { search: createSearch({ sources: [src], deadlineMs: 500 }), resolve: (t: string, id: ParsedId, s: AbortSignal) => resolveQuery(t, id, s, f, [200], tmdb), onLog: (l: string) => lines.push(l) };

    expect((await handleStream('movie', imdb, deps)).streams).toHaveLength(0);
    await vi.waitFor(() => expect(asked).toEqual([undefined, ['Batman: O Cavaleiro das Trevas']]), { timeout: 2000 });
    await vi.waitFor(() => expect(lines.some(l => l.includes('título PT chegou depois'))).toBe(true), { timeout: 2000 });

    const second = await handleStream('movie', imdb, deps);
    expect(second.streams).toHaveLength(1);
    expect(asked).toHaveLength(2);
    expect(lines.at(-1)).toContain('(cache)');
  });
});

// ── Caso 2: títulos sem PT no boletim 2026-11-14-0103 ──────────────────────────────────────────────

import { matchesWork, usableAltTitle } from '../src/match.js';
import { pickPosts as pickRede } from '../src/sources/redetorrents.js';
import { pickPosts as pickComando } from '../src/sources/comando.js';
import { pickPosts as pickBaixe } from '../src/sources/baixetorrent.js';
import { searchTerms } from '../src/sources/queries.js';

describe('título PT de uma palavra ("Interestelar", "Pecadores", "Wandinha"): entra, com guarda', () => {
  // Medido em 14/11: RedeTorrents, Baixe Torrent e Comando têm "Interestelar (2014)" e "Pecadores (2025) Dual Áudio",
  // mas o meta.ts descartava o título PT de uma palavra e as fontes brasileiras nem buscavam por ele.
  const interestelar: Query = { type: 'movie', id: 'tt0816692', title: 'Interstellar', year: 2014, altTitles: ['Interestelar'] };
  const pecadores: Query = { type: 'movie', id: 'tt31193180', title: 'Sinners', year: 2025, altTitles: ['Pecadores'] };
  const wandinha: Query = { type: 'series', id: 'tt13443470', title: 'Wednesday', season: 2, episode: 1, altTitles: ['Wandinha'] };

  it('o meta.ts mantém o título de uma palavra com 6+ letras; "Ela", "Nós", "Corra!" seguem de fora', () => {
    expect(usableAltTitle('Interestelar', 'Interstellar')).toBe(true);
    expect(usableAltTitle('Pecadores', 'Sinners')).toBe(true);
    for (const t of ['Ela', 'Nós', 'Corra!']) expect(usableAltTitle(t, 'Her')).toBe(false);
  });

  it('filme: casa só com o ano (±1) escrito e marca de release depois do nome', () => {
    expect(matchesWork('Interestelar (2014) IMAX BluRay Ultra HD 1080p 6ch Dual Audio – Download Torrent', interestelar)).toBe(true);
    expect(matchesWork('Interestelar (60 FPS) (2014)', interestelar)).toBe(true);
    expect(matchesWork('Pecadores (2025) Dual Áudio 5.1 WEB-DL 720p | 1080p | 2160p 4K', pecadores)).toBe(true);
    // outra obra com o mesmo nome PT, outro ano
    expect(matchesWork('Pecadores (2023) Dual Áudio WEB-DL 1080p', pecadores)).toBe(false);
    // mais palavras do nome depois: outra obra
    expect(matchesWork('Pecadores - Baby Boy Baby Girl (2025) Dublado', pecadores)).toBe(false);
    // sem ano escrito: não dá para confiar numa palavra só
    expect(matchesWork('Pecadores Dual Áudio 1080p', pecadores)).toBe(false);
  });

  it('série: o nome + temporada casa; outra palavra depois do nome não', () => {
    expect(matchesWork('Wandinha - 2ª Temporada (2025) Dual Áudio', wandinha)).toBe(true);
    expect(matchesWork('Wandinha Addams e a Casa (2025)', wandinha)).toBe(false);
  });

  it('fontes brasileiras escolhem o post pelo título PT (cards reais de 14/11)', () => {
    const rede = [
      { url: 'https://r/1', title: 'Pecadores - Baby Boy Baby Girl', year: 2023, audio: 'Dublado', tipo: 'Filmes' },
      { url: 'https://r/2', title: 'Pecadores', year: 2025, audio: 'Dual Áudio', tipo: 'Filmes' },
      { url: 'https://r/3', title: 'Pecadores - Legendado', year: 2025, audio: 'Legendado', tipo: 'Filmes' },
    ];
    expect(pickRede(rede, pecadores).map(l => l.url)).toEqual(['https://r/2']);
    const comando = [
      { url: 'https://c/1', title: 'Pecadores (2023) Dual Áudio WEB-DL 1080p' },
      { url: 'https://c/2', title: 'Pecadores (2025) Dual Áudio 5.1 WEB-DL 720p | 1080p | 2160p 4K' },
    ];
    expect(pickComando(comando, pecadores).map(l => l.url)).toEqual(['https://c/2']);
    expect(pickBaixe([{ url: 'https://b/1', title: 'Interestelar (2014)', year: 2014 }], interestelar).map(l => l.url)).toEqual(['https://b/1']);
  });
});

describe('Cidade de Deus: o Cinemeta dá 2004 (estreia nos EUA), o filme e os releases são de 2002', () => {
  const cdd: Query = { type: 'movie', id: 'tt0317248', title: 'City of God', year: 2004, altYears: [2002], altTitles: ['Cidade de Deus'] };

  it('o meta.ts guarda o ano do TMDB (release_date) em altYears quando difere', async () => {
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'City of God', year: '2004' } });
      if (url.hostname === 'api.themoviedb.org') return Response.json({ movie_results: [{ title: 'Cidade de Deus', release_date: '2002-08-30' }] });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const q = await resolveQuery('movie', { kind: 'imdb', id: freshId() }, AbortSignal.timeout(2000), f, [200], { key: KEY, fetch: f });
    expect(q).toMatchObject({ title: 'City of God', year: 2004, altYears: [2002], altTitles: ['Cidade de Deus'] });
  });

  it('o ano do TMDB vale nos filtros de ano das fontes e do rank', () => {
    expect(matchesWork('Cidade de Deus (2002) Dual Áudio BluRay 1080p', cdd)).toBe(true);
    expect(pickRede([{ url: 'https://r/1', title: 'Cidade de Deus', year: 2002, audio: 'Dual Áudio', tipo: 'Filmes' }], cdd)).toHaveLength(1);
    expect(pickComando([{ url: 'https://c/1', title: 'Cidade de Deus (2002) Nacional BluRay 1080p' }], cdd)).toHaveLength(1);
    // a série derivada continua de fora (temporada no nome)
    expect(pickRede([{ url: 'https://r/2', title: 'Cidade de Deus: A Luta Não Para - 2ª Temporada', year: 2026, audio: 'Nacional', tipo: 'Séries' }], cdd)).toHaveLength(0);
  });

  it('busca internacional sem o ano quando os anos divergem ("City of God 2004" não acha nada)', () => {
    expect(searchTerms(cdd)).toEqual(['City of God']);
    expect(searchTerms({ ...cdd, altYears: undefined })).toEqual(['City of God 2004']);
  });
});

describe('Baixe Torrent: "Original – PT" no nome do post', () => {
  it('"Wednesday – Wandinha 2ª Temporada (2025)" casa pelo título PT', () => {
    const wandinha: Query = { type: 'series', id: 'tt13443470', title: 'Wednesday', season: 2, episode: 1, altTitles: ['Wandinha'] };
    expect(matchesWork('Wednesday – Wandinha 2ª Temporada (2025)', wandinha)).toBe(true);
    expect(matchesWork('Wednesday – Wandinha Addams Especial (2025)', wandinha)).toBe(false);
  });
});

describe('Attack on Titan ep 1 (kitsu:7442:1): bateria 2026-11-14-0204', () => {
  const aot: Query = { type: 'anime', id: 'kitsu:7442', title: 'Attack on Titan', aliases: ['Shingeki no Kyojin', 'AoT'], year: 2013, episode: 1 };

  it('"The Final Season - 01" é outra temporada (o único "PT" de antes), não o ep 1', () => {
    expect(matchesWork('Attack on Titan (Shingeki no Kyojin) The Final Season - 01 [1080p x264 AAC] [Multi-Audio] [Multi-Subs] [JP, EN, ES, PT-BR]', aot)).toBe(false);
    // a entrada do Kitsu da Final Season continua casando
    expect(matchesWork('Attack on Titan The Final Season - 01 [1080p]', { ...aot, id: 'kitsu:42422', title: 'Attack on Titan: The Final Season' })).toBe(true);
    expect(matchesWork('[SubsPlease] Shingeki no Kyojin - 01 (1080p)', aot)).toBe(true);
  });

  it('o TMDB pt-BR diz "Attack on Titan" (igual ao original): vale o título alternativo do Brasil ("Ataque dos Titãs")', async () => {
    const asked: string[] = [];
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'Attack on Titan', year: '2013–2023' } });
      if (url.pathname.startsWith('/3/find/')) return Response.json({ tv_results: [{ id: 1429, name: 'Attack on Titan', first_air_date: '2013-04-07' }] });
      if (url.pathname === '/3/tv/1429/alternative_titles') return Response.json({ results: [
        { iso_3166_1: 'US', title: 'AoT' }, { iso_3166_1: 'BR', title: 'Ataque dos Titãs' }, { iso_3166_1: 'PT', title: 'Ataque dos Titãs' }, { iso_3166_1: 'BR', title: 'Shingeki' },
      ] });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const q = await resolveQuery('series', { kind: 'imdb', id: freshId(), season: 1, episode: 1 }, AbortSignal.timeout(2000), f, [200], { key: KEY, fetch: f });
    // "Shingeki" (uma palavra, sem guarda) também entra: só casa com marca de release depois, como os outros
    expect(q.altTitles).toEqual(['Ataque dos Titãs', 'Shingeki']);
    expect(asked.filter(p => p.includes('alternative_titles'))).toHaveLength(1);
  });

  it('com o título pt-BR já diferente do original, não pede os alternativos', async () => {
    const asked: string[] = [];
    const f = (async (input: string | URL) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      if (url.hostname === 'v3-cinemeta.strem.io') return Response.json({ meta: { name: 'The Dark Knight', year: '2008' } });
      if (url.pathname.startsWith('/3/find/')) return Response.json({ movie_results: [{ id: 155, title: 'Batman: O Cavaleiro das Trevas', release_date: '2008-07-16' }] });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const q = await resolveQuery('movie', { kind: 'imdb', id: freshId() }, AbortSignal.timeout(2000), f, [200], { key: KEY, fetch: f });
    expect(q.altTitles).toEqual(['Batman: O Cavaleiro das Trevas']);
    expect(asked.some(p => p.includes('alternative_titles'))).toBe(false);
  });
});
