import { describe, expect, it } from 'vitest';
import { bludv, resetComandoRest } from '../src/sources/comando.js';
import { rank } from '../src/rank.js';
import type { Query } from '../src/types.js';

/** 07/12: BluDV em bludv2.com. Molde visto ao vivo: a API não traz magnet no conteúdo; o post aberto traz. */
const O = 'https://bludv2.com';
const post = `${O}/wandinha-2a-temporada/`;
const api = JSON.stringify([{ link: post, title: { rendered: 'Wandinha 2ª Temporada (2025) WEB-DL 1080p Dual Áudio' }, content: { rendered: '<p>sinopse</p>' } }]);
const mag = (c: string, dn: string) => `<a href="magnet:?xt=urn:btih:${c.repeat(40)}&amp;dn=${encodeURIComponent(dn)}">baixar</a>`;
const page = mag('a', '[WWW.BLUDV.COM] Wandinha S02E01-02-03-04 WEB-DL 1080p x264 DUAL 5.1') + mag('b', 'Wandinha S02E05-06-07-08 WEB-DL 1080p x264 DUAL 5.1');
const q: Query = { type: 'series', id: 'tt13443470', title: 'Wednesday', year: 2022, season: 2, episode: 6, altTitles: ['Wandinha'] };

describe('BluDV', () => {
  it('abre o post e fica só com o torrent que tem o episódio, com áudio PT', async () => {
    resetComandoRest();
    const asked: string[] = [];
    const f = (async (u: string | URL) => { asked.push(String(u)); return new Response(String(u) === post ? page : api); }) as typeof fetch;
    const all = await bludv.searchWith(q, AbortSignal.timeout(2000), f);
    expect(asked.every(u => u.startsWith(`${O}/`))).toBe(true);
    expect(all.map(r => r.source)).toEqual(['BluDV', 'BluDV']);
    expect(all[0]!.detail).toMatch(/^Wandinha S02E01/); // sem a marca do site na frente
    const kept = rank(all, q);
    expect(kept.map(r => r.hash)).toEqual(['b'.repeat(40)]);
    expect(kept[0]).toMatchObject({ audioPt: true, resolution: '1080p' });
  });

  it('desafio do Cloudflare de volta: BLOQUEADO, sem contornar', async () => {
    resetComandoRest();
    const f = (async () => new Response('Just a moment...', { status: 403 })) as typeof fetch;
    await expect(bludv.searchWith(q, AbortSignal.timeout(2000), f)).rejects.toThrow('BLOQUEADO');
    resetComandoRest();
  });
});
