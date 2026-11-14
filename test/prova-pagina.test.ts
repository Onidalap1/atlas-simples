import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pageLanguage } from '../src/language.js';
import { parseView, pickViews, viewUrls } from '../src/sources/nyaa.js';
import type { Query } from '../src/types.js';
import { parsePost } from '../src/sources/comando.js';
import { parsePost as redeParse } from '../src/sources/redetorrents.js';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

describe('frente X — idioma lido da página (bloco "Informações" do Comando)', () => {
  it('Idioma: Português | Inglês + Legenda: Português → áudio PT e legenda PT', () => {
    const post = { url: 'https://comando1.com/do-not-open/', title: 'Do Not Open Torrent (2026) Dual Áudio WEB-DL 1080p' };
    const [r] = parsePost(fx('comando-post-do-not-open-dual.html'), post);
    expect(r!.hints).toEqual({ audioPt: true, subPt: true, source: 'page-label' });
  });
  it('Idioma: Inglês + Legenda: Português → sem áudio PT na página, só legenda', () => {
    const post = { url: 'https://comando1.com/coda/', title: 'O Poderoso Chefão: Desfecho Torrent (2021) Legendado' };
    const [r] = parsePost(fx('comando-post-poderoso-coda-ingles.html'), post);
    expect(r!.hints).toEqual({ audioOther: true, subPt: true, source: 'page-label' });
  });
  it('texto solto: "Legenda: S/L" não é legenda; sem rótulo não há indício', () => {
    expect(pageLanguage('Idioma: Português Legenda: S/L Tamanho: 3 GB')).toEqual({ audioPt: true });
    expect(pageLanguage('Sinopse: um filme sobre português e inglês')).toEqual({});
    expect(pageLanguage('Áudio: Japonês Legenda : Português (BR)')).toEqual({ audioOther: true, subPt: true });
  });
});

describe('frente X — cartão "Idioma / Áudio" da RedeTorrents', () => {
  const rede = (n: string) => redeParse(fx(n), { url: 'https://redestorrents.com/x/', title: 'x' });
  it('Inglês / Português → áudio PT na página', () => {
    const r = rede('redetorrents-post-cartao-idioma-camino.html');
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) expect(x.hints).toEqual({ audioPt: true, source: 'page-label' });
  });
  it('só Português → áudio PT; cartão sem PT → audioOther', () => {
    const r = rede('redetorrents-post-cartao-idioma-bb3.html');
    expect(r[0]!.hints?.audioPt).toBe(true);
    expect(pageLanguage('Idioma / Áudio Inglês / Japonês Formato do Arquivo MKV')).toEqual({ audioOther: true });
  });
  it('post antigo sem cartão não ganha indício', () => {
    const r = rede('redetorrents-post-breaking-bad-2.html');
    expect(r[0]!.hints).toBeUndefined();
  });
});

describe('frente X — Nyaa: "Audio:/Subtitles:" da descrição', () => {
  it('bloco com áudio e legendas → hints; descrição de outro formato → nada', () => {
    const h = parseView(fx('nyaa-view-com-audio-legendas.html'));
    expect(h).toMatchObject({ audioOther: true, source: 'page-label' });
    expect(parseView(fx('nyaa-view-jjk-multi-sem-bloco.html'))).toBeUndefined();
  });
  it('Portuguese na lista de legendas vira subPt, mesmo depois de muitos idiomas', () => {
    const html = '<div id="torrent-description">- **Audio:** Japanese, English&#10;- **Subtitles:** English, ' + 'Arabic, Chinese, Croatian, Czech, Danish, Dutch, Filipino, Finnish, French, German, Greek, Hebrew, Hindi, Italian, Korean, Polish, '.repeat(1) + 'Portuguese (Brazil), Spanish&#10;- **Duration:** 24</div>';
    expect(parseView(html)).toEqual({ audioOther: true, subPt: true, source: 'page-label' });
  });
  it('pickViews: só obra/episódio certos com marca multi/dual', () => {
    const q: Query = { type: 'anime', id: 'kitsu:1', title: 'Jujutsu Kaisen', season: 2, episode: 1 } as Query;
    const mk = (title: string, seeders: number, hash: string) => ({ title, hash, magnet: 'm', source: 'Nyaa', seeders });
    const out = pickViews([mk('Jujutsu Kaisen S02E01 MULTi 1080p', 5, 'a'), mk('Jujutsu Kaisen S02E01 1080p', 9, 'b'), mk('Jujutsu Kaisen S02E02 MULTi 1080p', 9, 'c')], q);
    expect(out.map(r => r.hash)).toEqual(['a']);
  });
});

it('Nyaa: o guid do RSS (com atributo) dá o endereço da página', () => {
  const rss = '<item><title>X S02E01 MULTi</title><guid isPermaLink="true">https://nyaa.si/view/1717593</guid><nyaa:infoHash>6d63e1876ecc0de257e8ba02e63ebac6ea8b7d3c</nyaa:infoHash></item>';
  expect(viewUrls(rss)).toEqual({ '6d63e1876ecc0de257e8ba02e63ebac6ea8b7d3c': 'https://nyaa.si/view/1717593' });
});
