import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createYouTube, episodeOf, languageOf, matchVideo, namesOf, OFFICIAL, parseResults, pickVideos, queriesOf, seasonOf, youtubeQuery, type YtVideo } from '../src/youtube.js';
import type { Query } from '../src/types.js';

/** Páginas reais de resultados (04/12/2026), reduzidas aos campos que o parser lê. */
const page = (name: string) => readFileSync(new URL(`./fixtures/youtube-${name}.html`, import.meta.url), 'utf8');
const NGU: Query = { type: 'series', id: 'tt26743807', title: 'Never Give Up', season: 1, episode: 1 };
const found = (q: Query, html: string) => pickVideos(parseResults(html)!.map(v => matchVideo(v, q, namesOf(q))).filter(x => !!x));

describe('frente AS — página de resultados do YouTube', () => {
  it('lê os dois formatos que o YouTube alterna (videoRenderer e lockupViewModel)', () => {
    const a = parseResults(page('ngu-ep01-video'))!;
    const b = parseResults(page('ngu-ep20-lockup'))!;
    expect(a.find(v => v.id === 'fXcGERGhToU')).toMatchObject({ channelId: 'UCUhpu5MJQ_bjPkXO00jyxsw', seconds: 1399 });
    expect(b.find(v => v.id === 'KN4tGy-Y7j8')).toMatchObject({ channelId: 'UCUhpu5MJQ_bjPkXO00jyxsw', seconds: 2181 });
    expect(a.length).toBeGreaterThan(8);
    expect(b.length).toBeGreaterThan(8);
  });

  it('página sem ytInitialData = undefined (vira FORMATO no log, não lista vazia silenciosa)', () => {
    expect(parseResults('<html><body>consent</body></html>')).toBeUndefined();
  });

  it('Never Give Up 1x1 e 1x20: só o episódio completo dos canais oficiais (prévia, trecho e cópia não oficial ficam fora)', () => {
    expect(found(NGU, page('ngu-ep01-video')).map(v => v.id).sort()).toEqual(['XNgqQwgK8RI', 'fXcGERGhToU']);
    const ep20 = found({ ...NGU, episode: 20 }, page('ngu-ep20-lockup'));
    expect(ep20.map(v => v.id)).toEqual(['KN4tGy-Y7j8']); // sem "EP20 Preview", trechos de 2 min e o 优酷华语剧场 (outra obra)
    expect(ep20[0]).toMatchObject({ language: 'none', channel: { name: 'iQIYI' } });
  });

  it('Hidden Love EP15: o Youku só tem "EP15-16" resumido → nada (intervalo não é episódio)', () => {
    expect(found({ type: 'series', id: 'tt28076458', title: 'Hidden Love', season: 1, episode: 15 }, page('hiddenlove-ep15-lockup'))).toEqual([]);
  });

  it('Go Ahead 10 pelo título PT: o canal Huace em português (legenda PT) vem antes do inglês', () => {
    const q: Query = { type: 'series', id: 'tt12477960', title: 'Go Ahead', altTitles: ['Vá em frente'], season: 1, episode: 10 };
    const list = found(q, page('goahead-pt-ep10-lockup'));
    expect(list[0]).toMatchObject({ id: 'UqZofJsagOA', language: 'sub', channel: { name: 'Huace Croton TV Português' } });
    expect(list.map(v => v.id)).not.toContain('mXQMY2r66CU'); // reposta não oficial ("Pipoca com Novelas chinesas")
  });

  it('The Untamed 1: WeTV Portuguese ("Episódio 01 Completo") e um só por canal; Special Edition fora', () => {
    const list = found({ type: 'series', id: 'tt10554898', title: 'The Untamed', season: 1, episode: 1 }, page('untamed-ep01-lockup'));
    expect(list[0]).toMatchObject({ id: 'R9Qm5SAXKvU', language: 'sub' });
    expect(new Set(list.map(v => v.channelId)).size).toBe(list.length);
    expect(list.map(v => v.id)).not.toContain('SlpEVsKiYCU');
    expect(list.map(v => v.id)).not.toContain('ReTQ2q8p9Bk');
  });
});

describe('frente AS — regras do título', () => {
  it('episódio: um número só; intervalo e coleção não contam', () => {
    expect(episodeOf('【FULL】Never Give Up EP01: Li Tianran')).toBe(1);
    expect(episodeOf('Never Give Up | Episode 01【FULL】')).toBe(1);
    expect(episodeOf('[Legendado PT-BR] Go Ahead | Vá em frente Capítulo 10')).toBe(10);
    expect(episodeOf('以家人之名 第1集 | Go Ahead EP01')).toBe(1);
    expect(episodeOf('Hidden Love EP15-16')).toBeUndefined();
    expect(episodeOf('Love Between Fairy and Devil EP1-24 Collection')).toBeUndefined();
    expect(episodeOf('Continente Douluo | Episódio 01-10 completo')).toBeUndefined();
  });

  it('temporada escrita só quando há; sem ela vale a 1ª', () => {
    expect(seasonOf('Show Season 2 EP03')).toBe(2);
    expect(seasonOf('Show 2ª Temporada Episódio 3')).toBe(2);
    expect(seasonOf('【FULL】Never Give Up EP01')).toBeUndefined();
    const v: YtVideo = { id: 'fXcGERGhToU', title: '【FULL】Never Give Up EP01', channelId: 'UCUhpu5MJQ_bjPkXO00jyxsw', seconds: 1399 };
    expect(matchVideo(v, { season: 2, episode: 1 }, ['never give up'])).toBeUndefined();
    expect(matchVideo({ ...v, title: 'Never Give Up Season 2 EP01' }, { season: 2, episode: 1 }, ['never give up'])).toBeDefined();
  });

  it('áudio PT só com marca explícita; canal PT sem marca de dublagem = legenda PT', () => {
    const wetvPt = OFFICIAL['UCkL4o7ICEGyo047Zohhf7FA']!;
    const crBr = OFFICIAL['UCVc-JLY3Db6-O48y7TS4N7Q']!;
    const iqiyi = OFFICIAL['UCUhpu5MJQ_bjPkXO00jyxsw']!;
    expect(languageOf('【DUBLADO PT】Amor Eterno | Episódio 01 Completo', wetvPt)).toBe('audio');
    expect(languageOf('【Português DUB】Episódio 01 Contra a Corrente', wetvPt)).toBe('audio');
    expect(languageOf('【PT DUB | EP01 FULL】 iQIYI Original', OFFICIAL['UCWLVZijmLOoNaxwEu1_m9Mw']!)).toBe('audio');
    expect(languageOf('JUJUTSU KAISEN - Episódio 1 (Dublado)', crBr)).toBe('audio');
    expect(languageOf('Alya | Episódio 1 (Legendado)', crBr)).toBe('sub');
    expect(languageOf('O Indomável | Episódio 01 Completo (The Untamed) | WeTV', wetvPt)).toBe('sub');
    expect(languageOf('[ENG DUB] Go Ahead EP10', OFFICIAL['UCcLEMsxL1UYqz_CI8Y6Wrvg']!)).toBe('none');
    expect(languageOf('【FULL】Never Give Up EP01', iqiyi)).toBe('none');
  });

  it('canal fora da lista nunca entra, mesmo com título perfeito; duração curta ou longa demais também não', () => {
    const v: YtVideo = { id: 'qxFFSW0K8d4', title: '💪【FULL】今日宜加油 EP01 | Never Give Up | iQIYI Romance', channelId: 'UC_zcneV4GM5U7A_Zg5OdnKA', seconds: 1399 };
    expect(matchVideo(v, { season: 1, episode: 1 }, ['never give up'])).toBeUndefined();
    const ok: YtVideo = { ...v, channelId: 'UCUhpu5MJQ_bjPkXO00jyxsw' };
    expect(matchVideo(ok, { season: 1, episode: 1 }, ['never give up'])).toBeDefined();
    expect(matchVideo({ ...ok, seconds: 600 }, { season: 1, episode: 1 }, ['never give up'])).toBeUndefined();
    expect(matchVideo({ ...ok, seconds: 4 * 3600 }, { season: 1, episode: 1 }, ['never give up'])).toBeUndefined();
  });

  it('consulta: uma só por episódio, com as duas formas ("EP20" dos canais internacionais e "Episódio 20" dos brasileiros)', () => {
    expect(queriesOf({ ...NGU, episode: 20 })).toEqual(['Never Give Up EP20 Episódio 20']);
  });

  it('só série com episódio (anime do Kitsu só pela série do IMDb); filme fica fora', () => {
    expect(youtubeQuery({ type: 'movie', id: 'tt1', title: 'X' })).toBeUndefined();
    expect(youtubeQuery({ type: 'anime', id: 'kitsu:1', title: 'X', episode: 3 })).toBeUndefined();
    const asImdb: Query = { type: 'series', id: 'tt2', title: 'X', season: 1, episode: 3 };
    expect(youtubeQuery({ type: 'anime', id: 'kitsu:1', title: 'X', episode: 3, asImdb })).toBe(asImdb);
  });
});

describe('frente AS — fila, bloqueio e cache (medido na VM: a 6ª busca seguida cai em google.com/sorry)', () => {
  const html = page('ngu-ep01-video');
  function fakeFetch(plan: (n: number) => Response) {
    const calls: string[] = [];
    const f = (async (url: string | URL) => { calls.push(String(url)); return plan(calls.length); }) as unknown as typeof fetch;
    return { f, calls };
  }

  it('responde dentro do prazo, guarda no cache, e a busca seguinte espera o intervalo', async () => {
    const { f, calls } = fakeFetch(() => new Response(html, { status: 200 }));
    const yt = createYouTube({ fetch: f, gapMs: 200 });
    const t0 = Date.now();
    const first = await yt.find(NGU, 2000);
    expect(Date.now() - t0).toBeLessThan(150);
    expect(first.map(v => v.id)).toContain('fXcGERGhToU');
    expect(calls).toHaveLength(1);
    await yt.find(NGU, 2000); // do cache: nenhuma busca nova
    expect(calls).toHaveLength(1);
    const t1 = Date.now();
    await yt.find({ ...NGU, episode: 2 }, 2000); // outro episódio: espera o intervalo de 200 ms
    expect(Date.now() - t1).toBeGreaterThanOrEqual(150);
    expect(calls).toHaveLength(2);
  });

  it('302 para google.com/sorry: desliga o YouTube pelo tempo da pausa, sem repetir', async () => {
    const lines: string[] = [];
    const { f, calls } = fakeFetch(() => new Response(null, { status: 302, headers: { location: 'https://www.google.com/sorry/index?continue=x' } }));
    const yt = createYouTube({ fetch: f, gapMs: 0, pauseMs: 60_000, onLog: l => lines.push(l) });
    expect(await yt.find(NGU, 1000)).toEqual([]);
    await new Promise(r => setTimeout(r, 20));
    expect(lines.join('\n')).toContain('youtube:BLOQUEADO');
    expect(await yt.find({ ...NGU, episode: 2 }, 1000)).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(lines.join('\n')).not.toMatch(/sorry|search_query|Never/); // log só com rótulo e id
  });

  it('busca não cabe no prazo: responde vazio na hora e o resultado fica para a próxima abertura', async () => {
    const { f } = fakeFetch(() => new Response(html, { status: 200 }));
    const slow = (async (u: string | URL, i?: RequestInit) => { await new Promise(r => setTimeout(r, 150)); return f(u, i); }) as typeof fetch;
    const yt = createYouTube({ fetch: slow, gapMs: 0 });
    expect(await yt.find(NGU, 20)).toEqual([]);
    await new Promise(r => setTimeout(r, 400));
    expect((await yt.find(NGU, 20)).map(v => v.id)).toContain('fXcGERGhToU');
  });
});
