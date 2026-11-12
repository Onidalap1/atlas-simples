import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { encodeConfig, normalizeConfig } from '../src/config.js';
import { applyFilters, applyLimits, sortStreams } from '../src/filter.js';
import { toStremioStream } from '../src/format.js';
import { streamLanguages } from '../src/languages.js';
import { pageStreams, SITES } from '../src/providers/sites.js';
import type { Stream, StreamQuery } from '../src/types.js';

const hash = 'd'.repeat(40);
const query: StreamQuery = { type: 'series', idKind: 'imdb', id: 'tt1196946', rawId: 'tt1196946:5:5', title: 'The Mentalist', titlePt: 'O Mentalista', season: 5, episode: 5 };
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(closers.splice(0).map(close => close())); });

describe('dublagem de séries: idioma não some entre pistas de legenda', () => {
  it.each([
    ['Show S01E05 Áudio: PT-BR / Legendas: English', ['Portuguese (Brazil)']],
    ['Show S01E05 Dual Audio PT-BR ENG [Subtitles: Spanish]', ['Portuguese (Brazil)', 'English']],
    ['Show S01E05 Dublado e Legendado', ['Portuguese']],
    ['Show S01E05 [Subtitles: PT-BR] [Audio: English]', ['English']],
    ['Show S01E05 Audio English [PT-BR Subs]', ['English']],
    ['Show S01E05 PT-BR Dub [Subs ENG]', ['Portuguese (Brazil)']],
    ['Show S01E05 Dublada', ['Portuguese']],
    ['Show S01E05 POR-BR', ['Portuguese (Brazil)']],
    ['Show S01E05 Dual Audio [Subs PT-BR]', []],
    ['Show S01E05 Multi [Subtitles PT-BR ENG]', []],
    ['Show S01E05 Legendas PT-BR Áudio ENG', ['English']],
    ['Show S01E05 PT-BR Áudio / ENG Legendas', ['Portuguese (Brazil)']],
    ['Show S01E05 Dublagem: ENG | Legendas: PT-BR', ['English']],
    ['Show S01E05 Dublado English', ['English']],
    ['Show S01E05 Audio ENG PT-BR Subs', []],
    ['Show S01E05 Áudio: PT-BR / ENG | Legendas: PT-BR', ['Portuguese (Brazil)', 'English']],
    ['Show S01E05 [DUAL] [MULTISUB] [PT-BR] [JPN]', []],
  ])('%s', (label, languages) => {
    expect(streamLanguages(undefined, label, 'Fixture')).toEqual(languages);
  });
  it('mantém anúncio do episódio em português quando a linha também anuncia legendas', () => {
    const magnet = `magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05E05.1080p`;
    const html = `<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><div class="download-row">Áudio PT-BR / Legendas ENG <a href="${magnet}">1080p</a></div>`;
    const native = pageStreams(html, query, SITES.comando);
    expect(native).toHaveLength(1);
    expect(native[0]!.languages).toEqual(['Portuguese (Brazil)']);
    const card = toStremioStream(native[0]!);
    expect(card.name).toContain('PT-BR indicado');
    expect(card.title.split('\n')[0]).toBe('Áudio indicado: PT-BR');
  });
  it('usa o campo de áudio da página só na versão dual, sem contaminar a alternativa legendada', () => {
    const secondHash = 'e'.repeat(40);
    const html = `<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><div class="entry-content"><p>Áudio: Português, Inglês Legenda: Português Formato: MKV</p><p>SINOPSE: Série de investigação.</p><div class="download-row">Temporada Dual <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div><div class="download-row">Episódio 05 Legendado <a href="magnet:?xt=urn:btih:${secondHash}&dn=The.Mentalist.S05E05.ENG">1080p</a></div></div>`;
    const native = pageStreams(html, query, SITES.comando);
    expect(native).toHaveLength(2);
    expect(native[0]!.languages).toEqual(['Portuguese', 'English']);
    expect(native[0]!.mediaHints).toContainEqual({kind:'audio',language:'Portuguese',provider:'Comando',source:'page-label'});
    expect(native[1]!.languages).toEqual([]);
  });
  it('não transforma o campo de legenda da página em idioma de áudio', () => {
    const html = `<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><p>Áudio: English Legenda: Português Formato: MKV</p><div class="download-row">S05 Dual <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div>`;
    expect(pageStreams(html, query, SITES.comando)[0]!.languages).toEqual(['English']);
  });
  it.each(['<p>Áudio: Português, Inglês</p><p>Legenda: Português</p><p>Formato: MKV</p>', 'Áudio: Português, Inglês<br>Legenda: Português<br>Formato: MKV'])('lê campos separados por blocos e quebras sem juntar áudio e legenda', fields => {
    const html = `<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><div class="entry-content">${fields}<div class="download-row">S05 Dual <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div></div>`;
    expect(pageStreams(html, query, SITES.comando)[0]!.languages).toEqual(['Portuguese', 'English']);
  });
  it.each([
    'Idioma:Português | Inglês Legenda:PT-BR Formato:MKV',
    '<p>Idiomas: Português | Inglês</p><p>Legenda: PT-BR</p>',
    '<dl><dt>Idioma:</dt><dd>Português | Inglês</dd><dt>Legenda:</dt><dd>PT-BR</dd></dl>',
  ])('aproveita Idioma/Idiomas da versão Dual sem transformar legenda brasileira em áudio PT-BR', fields => {
    const html = `<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><div class="entry-content">${fields}<p>SINOPSE: Série de investigação.</p><div class="download-row">Dual Áudio MKV <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div></div>`;
    const native=pageStreams(html,query,SITES.starck);
    expect(native).toHaveLength(1);
    expect(native[0]!.languages).toEqual(['Portuguese','English']);
    expect(toStremioStream(native[0]!).name).toContain('Português indicado');
    expect(toStremioStream(native[0]!).name).not.toContain('PT-BR');
  });
  it.each([
    ['<p>Áudio: Português, Inglês</p><p>Idioma: Inglês, Português</p>', ['Portuguese','English']],
    ['Áudio: Português, Inglês Idioma: Português, Inglês Legenda: PT-BR', ['Portuguese','English']],
    ['<p>Áudio: Português, Inglês</p><p>Idioma: English</p>', []],
    ['<p>Áudio: Português</p><p>Idioma: PT-BR</p>', []],
  ])('aceita campos equivalentes e recusa declarações conflitantes: %s', (fields, expected) => {
    const html=`<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><div class="entry-content">${fields}<div class="download-row">Dual Áudio <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div></div>`;
    expect(pageStreams(html,query,SITES.starck)[0]!.languages).toEqual(expected);
  });
  it('usa a ficha Starck da obra, sem ler entry-content de recomendações como metadados', () => {
    const html=`<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><main><section class="post-section"><div class="post-description"><p><span>Idioma:</span>Português | Inglês <span>Legenda:</span>PT-BR</p></div><div class="download-row">Dual Áudio <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div></section><div class="entry-content">Você pode gostar: Idioma: Japanese</div></main>`;
    expect(pageStreams(html,query,SITES.starck)[0]!.languages).toEqual(['Portuguese','English']);
  });
  it('Idioma inglês com Legenda PT-BR não satisfaz o filtro obrigatório de áudio português', () => {
    const html=`<h1>O Mentalista 5ª Temporada</h1><a href="https://imdb.com/title/tt1196946">IMDb</a><p>Idioma:English Legenda:PT-BR Formato:MKV</p><div class="download-row">Dual Áudio <a href="magnet:?xt=urn:btih:${hash}&dn=The.Mentalist.S05.DUAL">720p</a></div>`;
    const native=pageStreams(html,query,SITES.starck);
    expect(native[0]!.languages).toEqual(['English']);
    expect(applyFilters(native,normalizeConfig({al:['Portuguese']}))).toEqual([]);
  });
});

describe('escolha de dublagem antes de disponibilidade e tamanho', () => {
  const stream = (name: string, languages: string[], instant = true): Stream => ({ provider: 'Fixture', name, languages, url: 'https://video.test/'+name, resolution: '1080p', display: { release: name, torbox: instant ? 'instant' : 'prepare' } });
  it('não deixa inglês Instant consumir a única vaga HTTP antes do português preferido', () => {
    const cfg = normalizeConfig({ l: ['Portuguese (Brazil)'], lh: 1 });
    const output = applyLimits(sortStreams([stream('English', ['English']), stream('BR', ['Portuguese (Brazil)'], false)], cfg), cfg);
    expect(output.map(s => s.name)).toEqual(['BR']);
  });
  it('separa PT-BR explícito, português genérico e PT-PT, mantendo prontos primeiro no mesmo idioma', () => {
    const cfg = normalizeConfig({ l: ['Portuguese (Brazil)'] });
    const items = [stream('generic', ['Portuguese']), stream('pt', ['Portuguese (Portugal)']), stream('brPrepare', ['Portuguese (Brazil)'], false), stream('brInstant', ['Portuguese (Brazil)'])];
    expect(sortStreams(items, cfg).map(s => s.name)).toEqual(['brInstant', 'brPrepare', 'generic', 'pt']);
  });
  it('não chama Dual de PT-BR quando não há idiomas identificados', () => {
    const card = toStremioStream(stream('Show S01E05 DUAL', []));
    expect(card.title.split('\n')[0]).toBe('Áudio indicado: Dual Áudio');
    expect(card.name).not.toMatch(/Português|PT-BR/);
  });
});

describe('arquivo exato do episódio contribui indicação, sem inventar faixa confirmada', () => {
  async function response(filename: string, otherFilename: string) {
    const resolve = vi.fn();
    const native: Stream = { provider: 'Fixture', name: 'The Mentalist S05', seasonPack: true, magnet: `magnet:?xt=urn:btih:${hash}`, extra: { infoHash: hash }, display: { release: 'The Mentalist S05 720p' } };
    const app = createApp({ providers: [{ id: 'fixture', search: async () => [native] }], resolve: async () => query }, {
      torbox: { inspect: async () => new Map([[hash, { cached: true, files: [{ name: filename, size: 100 }, { name: otherFilename, size: 200 }] }]]), resolve },
    });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise<void>(r => app.close(() => r())));
    const base = 'http://127.0.0.1:'+(app.address() as AddressInfo).port;
    const result = await (await fetch(base+'/'+encodeConfig(normalizeConfig({ l: ['Portuguese (Brazil)'] }))+'/stream/series/'+query.rawId+'.json')).json();
    expect(resolve).not.toHaveBeenCalled();
    return result.streams;
  }
  it('aproveita Dublado no nome do arquivo selecionado e mantém a variante desconhecida', async () => {
    const streams = await response('O.Mentalista.S05E05.720p.Dublado.mkv', 'O.Mentalista.S05E06.PT-BR.mkv');
    expect(streams).toHaveLength(1);
    expect(streams[0].name).toContain('Português indicado');
    expect(streams[0].name).not.toContain('PT-BR');
    expect(streams[0].title.split('\n')[0]).toBe('Áudio indicado: Português');
    expect(streams[0].title).not.toContain('confirmado: Português');
    expect(streams[0].behaviorHints.filename).toContain('S05E05');
  });
  it('não herda a dublagem de outro episódio do pacote', async () => {
    const streams = await response('O.Mentalista.S05E05.720p.mkv', 'O.Mentalista.S05E06.PT-BR.Dublado.mkv');
    expect(streams).toHaveLength(1);
    expect(streams[0].name).not.toMatch(/Português|PT-BR/);
    expect(streams[0].title.split('\n')[0]).toBe('Áudio: não informado');
  });
});
