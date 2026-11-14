import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pageLanguage } from '../src/language.js';
import { parsePost } from '../src/sources/comando.js';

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
