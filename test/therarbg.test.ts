import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createTheRarbg, parseDetail, parseMediaInfo, parseSearch, pickDetails, searchQueries } from '../src/sources/therarbg.js';
import { rank } from '../src/rank.js';
import { describeFailure } from '../src/failure.js';
import { toStream } from '../src/format.js';
import type { Query } from '../src/types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const ORIGIN = 'https://therarbg.com';
const REAL = `${ORIGIN}/post-detail/95c9aa/toonshub-the-apothecary-diaries-s03e01-1080p-cr-web-dl-multi-aac2-0-h-264-kusuriya-no-hitorigoto-multi-audio-multi-subs/`;
const REAL_HASH = 'a9c4e8ccdf823bd545ae292aac3d6b79378653c5';

const serie: Query = { type: 'series', id: 'tt26743760', title: 'The Apothecary Diaries', season: 3, episode: 1 };
// Kitsu tem um id por temporada: o título vem com "3rd Season" e não há número de temporada.
const anime: Query = { type: 'anime', id: 'kitsu:50021', title: 'Kusuriya no Hitorigoto 3rd Season', episode: 1 };
const filme: Query = { type: 'movie', id: 'tt14513804', title: 'Captain America: Brave New World', year: 2025 };

describe('TheRARBG: busca', () => {
  const links = parseSearch(fixture('therarbg-busca-apothecary.html'), ORIGIN);
  it('lê links /post-detail do próprio site, sem repetir, com tamanho e seeders', () => {
    expect(links).toHaveLength(11);
    expect(links.every(l => l.url.startsWith(`${ORIGIN}/post-detail/`))).toBe(true);
    const real = links.find(l => l.url === REAL)!;
    expect(real.title).toBe('[ToonsHub] The Apothecary Diaries S03E01 1080p CR WEB-DL MULTi AAC2.0 H.264 (Kusuriya no Hitorigoto, Multi-Audio, Multi-Subs)');
    expect(real.seeders).toBe(37);
    expect(real.sizeBytes).toBeGreaterThan(1.7 * 1024 ** 3);
  });

  it('série: no máximo 4 detalhes, episódio certo, e multi-audio primeiro (o caso real entra)', () => {
    const picked = pickDetails(links, serie).map(l => l.url.split('/')[4]);
    expect(picked).toHaveLength(4);
    expect(picked.slice(0, 2).sort()).toEqual(['95c970', '95c9aa']);
    expect(picked).not.toContain('942092'); // S03E06
    expect(picked).not.toContain('953cb4'); // SUBFRENCH, sem marca
    expect(picked).not.toContain('953912'); // sem marca nenhuma
    expect(picked).not.toContain('953ca1'); // só Multi-Subs: legenda não serve para série
  });

  it('anime pelo Kitsu ("3rd Season"): o caso real também entra', () => {
    expect(pickDetails(links, anime).map(l => l.url)).toContain(REAL);
  });

  it('filme: confere o ano, descarta série e prioriza marca PT', () => {
    const picked = pickDetails(parseSearch(fixture('therarbg-busca-captain.html'), ORIGIN), filme).map(l => l.url.split('/')[4]);
    expect(picked.slice(0, 2)).toEqual(['8b3475', '8b3477']);
    expect(picked).toContain('8dc8d8'); // MULTi
    expect(picked).not.toContain('8ceda4'); // sem marca
    expect(picked).not.toContain('74a893'); // outro filme
    expect(picked).not.toContain('7b04d5'); // série
  });

  it('termos: título + episódio, e o mesmo termo com "dublado" (o site sobe os posts PT-BR)', () => {
    expect(searchQueries(serie)).toEqual(['The Apothecary Diaries S03E01', 'The Apothecary Diaries S03E01 dublado']);
    expect(searchQueries(anime)).toEqual(['Kusuriya no Hitorigoto S03E01', 'Kusuriya no Hitorigoto S03E01 dublado']);
    // ":" é a sintaxe de filtro do site (keywords:x:tag:y): com ele a busca perde os posts "Dublado PT-BR" (medido).
    expect(searchQueries(filme)).toEqual(['Captain America Brave New World 2025', 'Captain America Brave New World 2025 dublado']);
    expect(searchQueries({ ...serie, title: 'Star Wars: Andor / Rogue' }).every(t => !/[:/]/.test(t))).toBe(true);
  });
});

describe('TheRARBG: detalhe', () => {
  it('caso real: título do h1, hash minúsculo de 40 hex, tamanho, seeders e indício de áudio e legenda PT', () => {
    const r = parseDetail(fixture('therarbg-detalhe-95c9aa.html'))!;
    expect(r.title).toContain('[ToonsHub] The Apothecary Diaries S03E01');
    expect(r.hash).toBe(REAL_HASH);
    expect(r.hash).toMatch(/^[a-f0-9]{40}$/);
    expect(r.magnet).toMatch(/^magnet:\?xt=urn:btih:/);
    expect(r.seeders).toBe(37);
    expect(r.sizeBytes).toBeGreaterThan(1.7 * 1024 ** 3);
    expect(r.source).toBe('TheRARBG');
    expect(r.hints).toEqual({ audioPt: true, subPt: true, source: 'page-label' });
  });
  it('MULTi sem trilha POR: sem indício', () => {
    const r = parseDetail(fixture('therarbg-detalhe-95c917.html'))!;
    expect(r.hash).toBe('45a02c322d8231d39ce6d00b2b142c1c66feb0bf');
    expect(r.hints).toBeUndefined();
  });
  it('outro formato de MediaInfo ("Audio" sem dois-pontos, "| PT-BR")', () => {
    const r = parseDetail(fixture('therarbg-detalhe-8b3477.html'))!;
    expect(r.hash).toBe('ca6be837ac4552864de20d31d2a432c8c706a563');
    expect(r.hints?.audioPt).toBe(true);
  });
  it('sem magnet não vira release', () => {
    expect(parseDetail('<h1>Algo</h1><a href="http://x">nada</a>')).toBeUndefined();
  });
});

describe('TheRARBG: MediaInfo', () => {
  it('POR / Portuguese só conta dentro da seção Audio', () => {
    expect(parseMediaInfo('  Audio:\n    Track 1 : AAC / JPN\n    Track 2 : AAC / POR\n')).toEqual({ audioPt: true, subPt: false });
    expect(parseMediaInfo('Audio #2\nFormat : AC-3\nLanguage : Portuguese\n')).toEqual({ audioPt: true, subPt: false });
    expect(parseMediaInfo('Audio\nLanguage : Brazilian Portuguese\n\nText\nLanguage : English\n')).toEqual({ audioPt: true, subPt: false });
  });
  it('POR só nas legendas = legenda PT', () => {
    expect(parseMediaInfo('  Audio:\n    Track 1 : AAC / JPN\n\nSubtitles : ENG, POR, SPA\n')).toEqual({ audioPt: false, subPt: true });
    expect(parseMediaInfo('Text #3\nLanguage : Portuguese\n')).toEqual({ audioPt: false, subPt: true });
  });
  it('espanhol latino não é português; "Language(s)" e "Subtitle(s)" sem PT ficam sem indício', () => {
    expect(parseMediaInfo('  Audio:\n    Track 1 : AAC / SPA / Latin America\n    Track 2 : AAC / ENG\n')).toEqual({ audioPt: false, subPt: false });
    expect(parseMediaInfo('Audio:\n    Language(s) : English, French\nSubtitle(s)     : Arabic, English\n')).toEqual({ audioPt: false, subPt: false });
  });
  it('POR fora de Audio/Legendas (nome do arquivo, descrição) não conta', () => {
    expect(parseMediaInfo('File : Filme.POR.mkv\nDescrição: dublado em português\n\nVideo\nWidth : 1920\n')).toEqual({ audioPt: false, subPt: false });
  });
});

describe('TheRARBG: depois do rank', () => {
  const real = parseDetail(fixture('therarbg-detalhe-95c9aa.html'))!;
  const semPor = parseDetail(fixture('therarbg-detalhe-95c917.html'))!;
  const comOrigem = [real, semPor].map(r => ({ ...r, origin: 'internacional' as const }));

  it('série: o caso real aparece como áudio PT (MediaInfo); o MULTi sem POR continua escondido', () => {
    const out = rank(comOrigem, serie);
    expect(out.map(c => c.hash)).toEqual([REAL_HASH]);
    expect(out[0]).toMatchObject({ audioPt: true, subPt: true });
    const s = toStream(out[0]!);
    expect(s.title).toContain('🇧🇷 Áudio PT (MediaInfo)');
    expect((s as { infoHash?: string }).infoHash).toBe(REAL_HASH);
  });
  it('anime pelo Kitsu: mesmo resultado', () => {
    expect(rank(comOrigem, anime).map(c => c.hash)).toEqual([REAL_HASH]);
  });
  it('só legenda PT pela página: aparece no anime como "Legenda PT (MediaInfo)", some na série', () => {
    const leg = { ...semPor, hash: 'b'.repeat(40), hints: { subPt: true, source: 'page-label' as const } };
    expect(rank([leg], serie).map(c => [c.audioPt, c.subPt])).toEqual([[false, true]]); // frente W
    const out = rank([leg], anime);
    expect(out).toHaveLength(1);
    expect(toStream(out[0]!).title).toContain('💬 Legenda PT (MediaInfo)');
  });
  it('marca PT no nome não ganha o sufixo (MediaInfo)', () => {
    const r = parseDetail(fixture('therarbg-detalhe-8b3477.html'))!;
    const out = rank([r], filme);
    expect(out).toHaveLength(1);
    expect(toStream(out[0]!).title).toContain('🇧🇷 Áudio PT');
    expect(toStream(out[0]!).title).not.toContain('(MediaInfo)');
  });
});

describe('TheRARBG: search com fetch simulado', () => {
  const pages: Record<string, string> = {
    '95c9aa': fixture('therarbg-detalhe-95c9aa.html'),
    '95c917': fixture('therarbg-detalhe-95c917.html'),
  };
  function fakeFetch(log: string[]): typeof fetch {
    return (async (input: string | URL | Request) => {
      const url = String(input);
      log.push(url);
      if (url.includes('/get-posts/')) return new Response(fixture('therarbg-busca-apothecary.html'), { status: 200 });
      const id = url.split('/')[4]!;
      return pages[id] ? new Response(pages[id], { status: 200 }) : new Response('não', { status: 404 });
    }) as typeof fetch;
  }

  it('duas buscas (normal e "dublado"), até 4 detalhes, e o caso real volta com o indício', async () => {
    const log: string[] = [];
    const found = await createTheRarbg(fakeFetch(log)).search(serie, new AbortController().signal);
    const searches = log.filter(u => u.includes('/get-posts/'));
    expect(searches).toEqual([
      `${ORIGIN}/get-posts/keywords:The%20Apothecary%20Diaries%20S03E01/`,
      `${ORIGIN}/get-posts/keywords:The%20Apothecary%20Diaries%20S03E01%20dublado/`,
    ]);
    expect(log.filter(u => u.includes('/post-detail/')).length).toBeLessThanOrEqual(4);
    expect(found.find(r => r.hash === REAL_HASH)?.hints?.audioPt).toBe(true);
    expect(rank(found, serie).map(c => c.hash)).toEqual([REAL_HASH]);
  });

  it('sinal já abortado: não abre detalhe nenhum', async () => {
    const log: string[] = [];
    const ctl = new AbortController(); ctl.abort();
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException('abortado', 'AbortError');
      return fakeFetch(log)(input, init);
    }) as typeof fetch;
    await expect(createTheRarbg(f).search(serie, ctl.signal)).rejects.toThrow();
    expect(log.filter(u => u.includes('/post-detail/'))).toEqual([]);
  });
});

describe('TheRARBG: página "Searching…" (verificação por cookie, 12/12/2026)', () => {
  // O site responde à busca com esta página até o cliente mandar o cookie tgok=1 (o navegador grava e recarrega).
  const GATE = '<!doctype html><meta charset="utf-8"><title>Searching...</title><script>document.cookie="tgok=1; path=/";location.reload()</script>';
  const detail = fixture('therarbg-detalhe-95c9aa.html');
  const cookieOf = (init?: RequestInit) => new Headers(init?.headers).get('cookie') ?? '';
  function gatedFetch(log: string[], honorsCookie: boolean): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      log.push(url);
      if (url.includes('/get-posts/')) {
        return new Response(honorsCookie && /(?:^|;\s*)tgok=1/.test(cookieOf(init)) ? fixture('therarbg-busca-apothecary.html') : GATE, { status: 200 });
      }
      return url.split('/')[4] === '95c9aa' ? new Response(detail, { status: 200 }) : new Response('não', { status: 404 });
    }) as typeof fetch;
  }

  it('manda o cookie tgok=1 só na busca e acha os resultados', async () => {
    const log: string[] = [];
    const found = await createTheRarbg(gatedFetch(log, true)).search(serie, new AbortController().signal);
    expect(found.find(r => r.hash === REAL_HASH)?.hints?.audioPt).toBe(true);
  });

  it('se a verificação continuar barrando, falha com o rótulo VERIFICACAO (nunca "0" mudo)', async () => {
    const err = await createTheRarbg(gatedFetch([], false)).search(serie, new AbortController().signal).catch(e => e);
    expect(err).toBeInstanceOf(Error);
    expect(describeFailure(err)).toBe('VERIFICACAO');
  });

  it('o cookie não vai nas páginas de detalhe', async () => {
    const seen: string[] = [];
    const f = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('/post-detail/')) seen.push(cookieOf(init));
      return gatedFetch([], true)(input, init);
    }) as typeof fetch;
    await createTheRarbg(f).search(serie, new AbortController().signal);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(c => c === '')).toBe(true);
  });
});

describe('TheRARBG: anime do Kitsu também busca pelo nome do IMDb (Overlord S01E01, 17/12/2026)', () => {
  // Kitsu: "Overlord 01" só acha o pacote; o release avulso se chama "Overlord S01E01".
  const kitsu: Query = {
    type: 'anime', id: 'kitsu:9965', title: 'The Apothecary Diaries', episode: 1,
    asImdb: { type: 'series', id: 'tt26743760', title: 'The Apothecary Diaries', season: 3, episode: 1, anime: true },
  };
  const detail = fixture('therarbg-detalhe-95c9aa.html');
  function fakeFetch(log: string[]): typeof fetch {
    return (async (input: string | URL | Request) => {
      const url = decodeURIComponent(String(input));
      log.push(url);
      if (url.includes('/get-posts/')) {
        return new Response(url.includes('S03E01') ? fixture('therarbg-busca-apothecary.html') : '<html><body></body></html>', { status: 200 });
      }
      return url.split('/')[4] === '95c9aa' ? new Response(detail, { status: 200 }) : new Response('não', { status: 404 });
    }) as typeof fetch;
  }

  it('busca também o termo SxxEyy do IMDb e marca o release com via "imdb"', async () => {
    const log: string[] = [];
    const found = await createTheRarbg(fakeFetch(log)).search(kitsu, new AbortController().signal);
    expect(log.some(u => u.includes('keywords:The Apothecary Diaries S03E01/'))).toBe(true);
    const r = found.find(x => x.hash === REAL_HASH);
    expect(r?.via).toBe('imdb');
  });

  it('consulta que não é anime ou sem asImdb: nada muda (só as 2 buscas de sempre)', async () => {
    const log: string[] = [];
    await createTheRarbg(fakeFetch(log)).search(serie, new AbortController().signal);
    expect(log.filter(u => u.includes('/get-posts/'))).toHaveLength(2);
  });
});
