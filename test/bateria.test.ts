import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import type { Query, Release, Source } from '../src/types.js';
import {
  amostra, anteriorDe, clientePainel, boletim, comparar, oQueMelhorar, rodarBateria, semSegredo,
  type Medida, type ResultadoTitulo, type Rodada, type Titulo,
} from '../src/bateria.js';
import { FAKE_KEY, HASH, PACK, fakeTorbox, files, newState } from './fake-torbox.js';

/** Bateria de busca (frente O): roda contra o painel de uma instância com TorBox e fontes falsas (nenhuma rede). */
const closers: (() => void)[] = [];
afterEach(() => { closers.splice(0).forEach(c => c()); });

const ACESSO = 'A'.repeat(20) + 'b'.repeat(23); // formato da chave de acesso (43)
const SECRET = 'c'.repeat(64);
const SEM_EP = 'cd'.repeat(20);
const SO_LEG = 'ef'.repeat(20);
const bb: Query = { type: 'series', id: 'tt0903747', title: 'Breaking Bad', year: 2008, season: 2, episode: 3 };
const rel = (title: string, hash: string): Release => ({ title, hash, magnet: `magnet:?xt=urn:btih:${hash}`, source: 'br', seeders: 5 });

async function boot(sources: Source[]) {
  const state = newState();
  const fake = fakeTorbox(state);
  const app = createApp({
    search: createSearch({ sources, deadlineMs: 300 }), accessKey: ACESSO,
    resolve: async (type, id) => (id.kind === 'imdb' && id.id === 'tt0903747' ? bb : { type: 'movie', id: 'tt9999999', title: 'Filme Gringo', year: 2020 }),
    torbox: { client: new TorBox(FAKE_KEY, fake.api), tokens: createTokens(SECRET) },
  });
  await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
  closers.push(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/${ACESSO}`;
  const painel = clientePainel(base);
  return { state, fake, buscar: painel.buscar, painel, semChave: clientePainel(base.slice(0, -ACESSO.length - 1)) };
}

const TITULOS: Titulo[] = [
  { id: 'tt0903747:2:3', tipo: 'series', nome: 'Breaking Bad 2x3', grupo: 'serie' },
  { id: 'tt9999999', tipo: 'movie', nome: 'Filme Gringo', grupo: 'filme-pt' },
];

describe('rodarBateria contra o painel (TorBox falso, só leitura)', () => {
  it('mede PT, ⚡, episódio certo/errado pela lista de arquivos e a fonte de cada resultado', async () => {
    const br: Source = { id: 'br', origin: 'brasileira', search: async q => q.type === 'series'
      ? [rel('Breaking Bad 2ª Temporada Dublado 720p', HASH), rel('Breaking Bad 2ª Temporada Dual Áudio 1080p', SEM_EP)]
      : [] };
    const leg: Source = { id: 'leg', search: async q => (q.type === 'movie' ? [rel('Filme Gringo 2020 1080p Legendado PT-BR', SO_LEG)] : []) };
    const t = await boot([br, leg]);
    t.state.cached.set(HASH, PACK);
    t.state.cached.set(SEM_EP, files('Breaking.Bad.S02E01.mkv', 'Breaking.Bad.S02E02.mkv'));

    const rodada = await rodarBateria({ titulos: TITULOS, buscar: t.buscar, torbox: true, agora: () => new Date(2026, 10, 14, 9, 5) });
    expect(rodada.nome).toBe('2026-11-14-0905');
    const [serie, filme] = rodada.titulos;
    expect(serie!.fria).toMatchObject({ resultados: 2, audioPt: 2, cache: 1, porFonte: { br: 2 } });
    expect(serie!.fria.episodio).toEqual({ certo: 1, errado: 1, naoConferido: 0, primeiroPt: expect.any(String) });
    expect(serie!.completa).toBeDefined();
    expect(serie!.itens.map(i => i.cache).sort()).toEqual(['cached', 'missing-episode']);
    expect(filme!.fria).toMatchObject({ audioPt: 0, episodio: { primeiroPt: 'sem-pt' } });

    // Só leitura: nada foi adicionado à conta, nenhum link pedido.
    const rotas = (t.fake.api as unknown as { mock: { calls: unknown[][] } }).mock.calls.map(c => new URL(String(c[0])).pathname);
    expect(rotas.every(p => p.endsWith('/torrents/checkcached') || p.endsWith('/torrents/mylist'))).toBe(true); // só leitura (mylist: aviso do ⏳, frente Y)

    // O que é gravado: sem chave de acesso, chave do TorBox, segredo, token nem URL do addon.
    const gravado = JSON.stringify(rodada) + boletim(rodada);
    for (const x of [ACESSO, FAKE_KEY, SECRET, '/play/', '127.0.0.1']) expect(gravado).not.toContain(x);
    expect(() => semSegredo(gravado, [ACESSO, FAKE_KEY])).not.toThrow();

    const lista = oQueMelhorar(rodada);
    expect(lista[0]).toMatchObject({ tipo: 'sem-pt', titulo: 'Filme Gringo' });
    expect(lista[0]!.causa).toMatch(/só legenda PT/); // frente W: o legendado de filme agora aparece
    expect(lista.some(x => x.tipo === 'episodio-errado' && x.titulo === 'Breaking Bad 2x3')).toBe(true);
  });

  it('clientePainel devolve só o relatório (sem streams/tokens) e falha com rótulo sem a URL', async () => {
    const br: Source = { id: 'br', origin: 'brasileira', search: async () => [rel('Breaking Bad 2ª Temporada Dublado 720p', HASH)] };
    const t = await boot([br]);
    expect(await t.painel.info()).toEqual(expect.objectContaining({ torbox: true, prepare: false }));
    const r = await t.buscar('series', 'tt0903747:2:3');
    expect(r.items).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('/play/');
    const erro = await t.semChave.buscar('series', 'tt0903747:2:3').catch(e => e);
    expect(erro).toMatchObject({ code: 'HTTP_404' });
    expect(String(erro.message)).not.toContain(ACESSO);
    const rodada = await rodarBateria({ titulos: TITULOS.slice(0, 1), buscar: t.buscar, torbox: true, repetir: false });
    expect(rodada.titulos[0]!.fria).toMatchObject({ audioPt: 1, resultados: 1 });
  });

  it('marca quando o título PT do TMDB faltou (fontes brasileiras só com o original)', () => {
    const r = titulo({ audioPt: 0, releases: 20, resultados: 0, obra: 'Elite Squad 2', titulosPt: [] });
    const rodada: Rodada = { versao: 1, nome: 'r', quando: '', torbox: true, totalMs: 1, titulos: [r] };
    expect(oQueMelhorar(rodada)[0]!.causa).toMatch(/sem título PT do TMDB.*Elite Squad 2/);
    expect(boletim(rodada)).toContain('⚠️ sem título PT');
  });

  it('falha ao falar com o addon vira rótulo, não derruba a rodada', async () => {
    const rodada = await rodarBateria({
      titulos: TITULOS.slice(0, 1), torbox: false, repetir: false,
      buscar: async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); },
    });
    expect(rodada.titulos[0]!.fria.falha).toBe('BATERIA:TimeoutError');
    expect(oQueMelhorar(rodada)[0]!.causa).toMatch(/não falou com o addon/);
  });
});

const medida = (m: Partial<Medida> = {}): Medida => ({
  ms: 3000, metadados: { ms: 300 }, releases: 5, resultados: 3, audioPt: 2, legendaPt: 1, cache: 1,
  episodio: { certo: 1, errado: 0, naoConferido: 2, primeiroPt: 'certo' }, fontes: [{ id: 'comando', ok: true, achou: 4, ms: 2000 }],
  pendentes: [], porFonte: { comando: 3 }, ...m,
});
const titulo = (fria: Partial<Medida>, completa?: Partial<Medida>, extra: Partial<ResultadoTitulo> = {}): ResultadoTitulo => ({
  id: 'tt1', tipo: 'movie', nome: 'X', grupo: 'filme-br', esperaPt: true, fria: medida(fria), ...(completa ? { completa: medida(completa) } : {}), itens: [], ...extra,
});

describe('comparar com a rodada anterior', () => {
  it('passou a ter áudio PT = melhorou; perdeu = piorou', () => {
    expect(comparar(titulo({ audioPt: 0 }), titulo({ audioPt: 1 })).veredito).toBe('melhorou');
    expect(comparar(titulo({ audioPt: 2 }), titulo({ audioPt: 0 }))).toMatchObject({ veredito: 'piorou', pior: [expect.stringMatching(/perdeu/)] });
  });
  it('episódio errado → certo melhora; mais lento piora; os dois juntos = misto', () => {
    const errado = { episodio: { certo: 0, errado: 1, naoConferido: 0, primeiroPt: 'errado' as const } };
    expect(comparar(titulo(errado), titulo({})).veredito).toBe('melhorou');
    expect(comparar(titulo({ ms: 2000 }), titulo({ ms: 7000 }))).toMatchObject({ veredito: 'piorou', pior: [expect.stringMatching(/lento/)] });
    expect(comparar(titulo({ ...errado, ms: 2000 }), titulo({ ms: 7000 })).veredito).toBe('misto');
  });
  it('fonte que passa a falhar piora; sem mudança = igual; título novo = novo', () => {
    const caiu = { fontes: [{ id: 'comando', ok: false, achou: 0, ms: 900, erro: 'DNS_ERROR' }] };
    expect(comparar(titulo({}), titulo(caiu)).pior).toContain('fonte comando passou a falhar (DNS_ERROR)');
    expect(comparar(titulo({}), titulo({ ms: 3500 })).veredito).toBe('igual');
    expect(comparar(undefined, titulo({})).veredito).toBe('novo');
  });
  it('o boletim mostra o que mudou e a rodada anterior', () => {
    const rod = (nome: string, t: ResultadoTitulo): Rodada => ({ versao: 1, nome, quando: '', torbox: true, totalMs: 1, titulos: [t] });
    const md = boletim(rod('2026-11-15-1000', titulo({ audioPt: 1 })), rod('2026-11-14-1000', titulo({ audioPt: 0 })));
    expect(md).toContain('Comparada com a rodada **2026-11-14-1000**');
    expect(md).toMatch(/✅ \*\*X\*\*: ✅ passou a ter áudio PT/);
  });
});

describe('o que melhorar e amostra', () => {
  it('ordena: sem PT > episódio errado > lento; causa de atraso quando o PT só veio depois', () => {
    const rodada: Rodada = { versao: 1, nome: 'r', quando: '', torbox: true, totalMs: 1, titulos: [
      titulo({ ms: 9000, pendentes: ['knaben'] }, undefined, { id: 'lento', nome: 'Lento' }),
      titulo({ episodio: { certo: 0, errado: 1, naoConferido: 0, primeiroPt: 'errado' } }, undefined, { id: 'ep', nome: 'Ep' }),
      titulo({ audioPt: 0, pendentes: ['comando'] }, { audioPt: 3 }, { id: 'atraso', nome: 'Atraso' }),
      titulo({ audioPt: 0, releases: 0, resultados: 0 }, undefined, { id: 'nada', nome: 'Nada' }),
      titulo({ audioPt: 0 }, undefined, { id: 'sem-dub', nome: 'Sem dub', esperaPt: false }),
    ] };
    const l = oQueMelhorar(rodada);
    expect(l.slice(0, 3).map(x => x.id)).toEqual(['nada', 'atraso', 'ep']);
    expect(l.find(x => x.tipo === 'lento' && x.id === 'lento')).toBeDefined();
    expect(l.map(x => x.peso)).toEqual([...l.map(x => x.peso)].sort((a, b) => b - a));
    expect(l[0]!.causa).toMatch(/nenhuma fonte achou/);
    expect(l[1]!.causa).toMatch(/depois do prazo.*comando/);
  });
  it('amostra: só áudio PT, um por título, ⚡ primeiro, grupos alternados', () => {
    const it = (release: string, audioPt: boolean, cache?: 'cached') => ({ posicao: 1, fonte: 'f', release, hash: HASH, audioPt, ptPagina: false, pacote: false, ...(cache ? { cache } : {}) });
    const rodada: Rodada = { versao: 1, nome: 'r', quando: '', torbox: true, totalMs: 1, titulos: [
      titulo({}, undefined, { id: 'a', nome: 'A', grupo: 'serie', itens: [it('a-sem', true), it('a-raio', true, 'cached')] }),
      titulo({}, undefined, { id: 'b', nome: 'B', grupo: 'serie', itens: [it('b', true)] }),
      titulo({}, undefined, { id: 'c', nome: 'C', grupo: 'anime', itens: [it('c-leg', false), it('c', true)] }),
      titulo({}, undefined, { id: 'd', nome: 'D', grupo: 'anime', itens: [it('d-leg', false)] }),
    ] };
    const a = amostra(rodada, 10);
    expect(a.map(x => x.release)).toEqual(['a-raio', 'c', 'b']);
  });
});

describe('segurança do que é gravado', () => {
  it('semSegredo recusa chave, token do /play e endereço do addon', () => {
    expect(() => semSegredo(`x ${ACESSO} y`, [ACESSO])).toThrow(/segredo/);
    expect(() => semSegredo('http://h/play/abc.def', [])).toThrow(/play/);
    expect(() => semSegredo('em http://127.0.0.1:7121/x', [])).toThrow(/endereço/);
    expect(semSegredo('Breaking Bad 2x3: 2 PT', [ACESSO, undefined])).toBe('Breaking Bad 2x3: 2 PT');
  });
  it('a mensagem de erro não repete o segredo', () => {
    try { semSegredo(ACESSO, [ACESSO]); } catch (e) { expect(String(e)).not.toContain(ACESSO); }
  });
  it('anteriorDe pega a última rodada antes da atual', () => {
    expect(anteriorDe(['2026-11-13-2200', '2026-11-14-0900', 'lixo', '2026-11-14-1000'], '2026-11-14-1000')).toBe('2026-11-14-0900');
    expect(anteriorDe([], '2026-11-14-1000')).toBeUndefined();
  });
  it('a lista versionada é válida: ids do Stremio, tipos e grupos conhecidos, sem repetição', () => {
    const { titulos } = JSON.parse(readFileSync('bateria/titulos.json', 'utf8')) as { titulos: Titulo[] };
    expect(titulos.length).toBeGreaterThanOrEqual(40);
    expect(new Set(titulos.map(t => t.id)).size).toBe(titulos.length);
    for (const t of titulos) {
      expect(t.id).toMatch(/^(tt\d{7,9}(:\d+:\d+)?|kitsu:\d+(:\d+)?)$/);
      expect(['movie', 'series', 'anime']).toContain(t.tipo);
      expect(['serie', 'filme-br', 'filme-pt', 'anime', 'lancamento']).toContain(t.grupo);
      expect(t.tipo === 'anime').toBe(t.id.startsWith('kitsu:'));
    }
  });
});
