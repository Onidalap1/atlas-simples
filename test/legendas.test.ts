import { describe, expect, it, vi } from 'vitest';
import { createSubtitles, parseExtras, pickSubtitles, ptLang } from '../src/subtitles.js';

/** Legendas PT (frente J). Tudo com fetch simulado: o provedor real (OpenSubtitles v3) só no teste manual. */
const sub = (id: string, lang: string, extra: Record<string, unknown> = {}) =>
  ({ id, lang, url: `https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/${id}`, m: 'i', ...extra });

const BB = [
  sub('1', 'eng', { season: 2, episode: 3 }),
  sub('2', 'por', { season: 2, episode: 3, subtitleFileName: 'Breaking.Bad.S02E03.HDTV.XviD-0TV.srt' }),
  sub('3', 'pob', { season: 2, episode: 3, subtitleFileName: 'Breaking.Bad.S02E03.720p.HDTV.x264-CTU.srt' }),
  sub('4', 'pob', { season: 2, episode: 3, subtitleFileName: 'Breaking.Bad.S02E03.1080p.BluRay.x264-ROVERS.srt', releaseGroup: 'ROVERS' }),
  sub('5', 'pob', { season: 2, episode: 4 }), // outro episódio: fora
  sub('6', 'spa', { season: 2, episode: 3 }),
];

const provider = (list: unknown[], calls: string[] = []) => vi.fn(async (input: unknown) => {
  calls.push(String(input));
  return Response.json({ subtitles: list });
}) as unknown as typeof fetch & { mock: { calls: unknown[][] } };

describe('idioma e extras', () => {
  it('só português: pob/pt-BR viram pob; por/pt viram por; o resto fica de fora', () => {
    expect(['pob', 'pt-BR', 'pt_br', 'ptbr'].map(ptLang)).toEqual(['pob', 'pob', 'pob', 'pob']);
    expect(['por', 'pt', 'PT-PT'].map(ptLang)).toEqual(['por', 'por', 'por']);
    expect(['eng', 'spa', 'es-419', undefined, 3].map(ptLang)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it('extras do caminho: aceita só hash de 16 hex, tamanho numérico e nome curto', () => {
    expect(parseExtras('videoHash=8E245D9679D31E12&videoSize=12909756&filename=Breaking%20Bad%20S02E03.mkv'))
      .toEqual({ videoHash: '8e245d9679d31e12', videoSize: '12909756', filename: 'Breaking Bad S02E03.mkv' });
    expect(parseExtras('videoHash=../../x&videoSize=abc')).toEqual({});
    expect(parseExtras(undefined)).toEqual({});
  });
});

describe('ordem', () => {
  it('pt-BR antes de pt; outro episódio e outro idioma ficam de fora; resposta no formato { id, url, lang }', () => {
    const out = pickSubtitles(BB, { season: 2, episode: 3 });
    expect(out.map(s => s.lang)).toEqual(['pob', 'pob', 'por']);
    expect(out.map(s => s.id)).toEqual(['atlas-3', 'atlas-4', 'atlas-2']); // sem filename: ordem do provedor
    for (const s of out) expect(Object.keys(s).sort()).toEqual(['id', 'lang', 'url']);
  });

  it('com filename: a legenda do mesmo release (grupo, fonte, resolução) sobe', () => {
    const out = pickSubtitles(BB, { season: 2, episode: 3, filename: 'Breaking.Bad.S02E03.1080p.BluRay.x264-ROVERS.mkv' });
    expect(out[0]!.id).toBe('atlas-4');
  });

  it('casamento por hash do arquivo (m=h) vem antes do nome, sem passar pt-BR para trás de pt', () => {
    const list = [...BB, sub('9', 'por', { season: 2, episode: 3, m: 'h' }), sub('8', 'pob', { season: 2, episode: 3, m: 'h' })];
    const out = pickSubtitles(list, { season: 2, episode: 3, filename: 'Breaking.Bad.S02E03.1080p.BluRay.x264-ROVERS.mkv' });
    expect(out.map(s => s.id)).toEqual(['atlas-8', 'atlas-4', 'atlas-3', 'atlas-9', 'atlas-2']);
  });

  it('url que não é https e id repetido ficam de fora', () => {
    const out = pickSubtitles([sub('1', 'pob'), sub('1', 'pob'), { id: '2', lang: 'pob', url: 'http://x/a.srt' }], {});
    expect(out.map(s => s.id)).toEqual(['atlas-1']);
  });
});

describe('createSubtitles', () => {
  it('série: chama o provedor com o id do episódio e guarda em cache', async () => {
    const calls: string[] = [];
    const f = provider(BB, calls);
    const logs: string[] = [];
    const s = createSubtitles({ fetch: f, onLog: l => logs.push(l) });
    const a = await s('series', 'tt0903747:2:3');
    const b = await s('series', 'tt0903747:2:3');
    expect(a.subtitles.length).toBe(3);
    expect(b).toEqual(a);
    expect(calls).toEqual(['https://opensubtitles-v3.strem.io/subtitles/series/tt0903747:2:3.json']);
    expect(logs[0]).toMatch(/^legendas tt0903747:2:3 -> 2 pt-BR \+ 1 pt \d+ms$/);
    expect(logs[1]).toContain('(cache)');
  });

  it('extras: hash e tamanho vão ao provedor; o nome do arquivo não sai do addon', async () => {
    const calls: string[] = [];
    const s = createSubtitles({ fetch: provider([], calls) });
    await s('movie', 'tt0468569', 'videoHash=8e245d9679d31e12&videoSize=12909756&filename=The.Dark.Knight.2008.mkv');
    expect(calls).toEqual(['https://opensubtitles-v3.strem.io/subtitles/movie/tt0468569/videoHash=8e245d9679d31e12&videoSize=12909756.json']);
    expect(calls[0]).not.toContain('Dark.Knight');
  });

  it('anime: kitsu:<id>:<ep> vira o IMDb do episódio pelo Kitsu', async () => {
    const calls: string[] = [];
    const kitsu = vi.fn(async () => Response.json({ meta: { imdb_id: 'tt0388629', videos: [
      { id: 'kitsu:12:1', imdb_id: 'tt0388629', imdbSeason: 1, imdbEpisode: 1 },
      { id: 'kitsu:12:2', imdb_id: 'tt0388629', imdbSeason: 1, imdbEpisode: 2 },
    ] } })) as unknown as typeof fetch;
    const s = createSubtitles({ fetch: provider([sub('7', 'pob', { season: 1, episode: 2 })], calls), metaFetch: kitsu });
    const out = await s('anime', 'kitsu:12:2');
    expect(calls).toEqual(['https://opensubtitles-v3.strem.io/subtitles/series/tt0388629:1:2.json']);
    expect(out.subtitles.map(x => x.id)).toEqual(['atlas-7']);
  });

  it('anime sem IMDb no Kitsu: lista vazia, sem chamar o provedor', async () => {
    const f = provider([]);
    const kitsu = vi.fn(async () => Response.json({ meta: { videos: [{ id: 'kitsu:5:1' }, { id: 'kitsu:5:2' }] } })) as unknown as typeof fetch;
    expect(await createSubtitles({ fetch: f, metaFetch: kitsu })('anime', 'kitsu:5:1')).toEqual({ subtitles: [] });
    expect(f).not.toHaveBeenCalled();
  });

  it('falha do provedor: lista vazia, rótulo no log (sem URL) e nada em cache', async () => {
    const logs: string[] = [];
    let n = 0;
    const f = vi.fn(async () => (++n === 1 ? new Response('x', { status: 503 }) : Response.json({ subtitles: BB }))) as unknown as typeof fetch;
    const s = createSubtitles({ fetch: f, onLog: l => logs.push(l) });
    expect(await s('series', 'tt0903747:2:3')).toEqual({ subtitles: [] });
    expect(logs[0]).toMatch(/^legendas:HTTP_503 tt0903747:2:3 \d+ms$/);
    expect(logs[0]).not.toMatch(/https?:|strem\.io/);
    expect((await s('series', 'tt0903747:2:3')).subtitles.length).toBe(3); // a falha não ficou guardada
  });

  it('403 vira BLOQUEADO; prazo estourado vira TIMEOUT', async () => {
    const logs: string[] = [];
    await createSubtitles({ fetch: (async () => new Response('', { status: 403 })) as typeof fetch, onLog: l => logs.push(l) })('movie', 'tt0000001');
    const hang = ((_i: unknown, init?: RequestInit) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
    })) as typeof fetch;
    expect(await createSubtitles({ fetch: hang, timeoutMs: 30, onLog: l => logs.push(l) })('movie', 'tt0468569')).toEqual({ subtitles: [] });
    expect(logs[0]).toMatch(/^legendas:BLOQUEADO/);
    expect(logs[1]).toMatch(/^legendas:TIMEOUT tt0468569/);
  });

  it('id inválido ou tipo desconhecido: lista vazia sem rede', async () => {
    const f = provider(BB);
    const s = createSubtitles({ fetch: f });
    expect(await s('series', 'xyz')).toEqual({ subtitles: [] });
    expect(await s('channel', 'tt0903747')).toEqual({ subtitles: [] });
    expect(f).not.toHaveBeenCalled();
  });
});
