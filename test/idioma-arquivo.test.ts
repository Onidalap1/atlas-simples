import { describe, expect, it } from 'vitest';
import { parsePost as comandoPost } from '../src/sources/comando.js';
import { parsePost as redePost } from '../src/sources/redetorrents.js';
import { parsePost as baixePost } from '../src/sources/baixetorrent.js';
import { fileDeniesPt } from '../src/language.js';
import { rank } from '../src/rank.js';
import type { Query } from '../src/types.js';

// Frente R: caso real visto pelo usuário no Nuvio (prints da frente O, 14/11). O post do Comando diz
// "Dual Áudio", mas os arquivos (dn) são YTS (só o áudio original) e ENG.LATINO: nenhum tem português.
const thunderbolts: Query = { type: 'movie', id: 'tt20969586', title: 'Thunderbolts*', year: 2025 };
const H = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40), 'd'.repeat(40)];
const DN = [
  'Thunderbolts (2025) [2160p] [4K] [WEB] [5.1] [YTS.MX]',
  'Thunderbolts.2025.2160p.WEB-DL.SDR.ENG.LATINO.DDP5.1.Atmos.H265.MP4-BEN.THE.MEN',
  'Thunderbolts.2025.2160p.iT.WEB-DL.DV.HDR10+.ENG.LATINO.DDP5.1.Atmos.H265.MP4-BEN.THE.MEN',
  'Thunderbolts.2025.1080p.WEB-DL.DUAL.5.1',
];
const mag = (h: string, dn: string) => `magnet:?xt=urn:btih:${h}&amp;dn=${encodeURIComponent(dn)}`;
const comandoHtml = `<div class="entry-content">${DN.map((d, i) => `<a href="${mag(H[i]!, d)}">link</a>`).join('\n')}</div>`;

describe('idioma pelo nome do arquivo (frente R)', () => {
  it('Comando: post "Dual Áudio" com arquivos YTS/ENG.LATINO não vira áudio PT; o DUAL no arquivo continua', () => {
    const releases = comandoPost(comandoHtml, { url: 'https://comando1.com/thunderbolts/', title: 'Thunderbolts* (2025) Torrent Dual Áudio 5.1 BluRay 720p | 1080p | 4K' });
    const out = rank(releases, thunderbolts);
    expect(out.map(c => c.hash)).toEqual([H[3]]);
    expect(out[0]!.audioPt).toBe(true);
  });

  it('RedeTorrents: rótulo "Dual Áudio" com arquivo ENG.LATINO fica de fora; "Nacional" com YTS de filme nacional fica', () => {
    const html = `<h1 class="movie-title">Thunderbolts* (2025) Torrent</h1>
<div class="download-row"><span class="download-name">Dual Áudio 2160p / 15 GB</span><a href="${mag(H[0]!, DN[1]!)}">baixar</a></div>
<div class="download-row"><span class="download-name">Dual Áudio 1080p / 2 GB</span><a href="${mag(H[1]!, DN[3]!)}">baixar</a></div>`;
    const out = rank(redePost(html, { url: 'https://x/', title: 'x' }), thunderbolts);
    expect(out.map(c => c.hash)).toEqual([H[1]]);
    const central: Query = { type: 'movie', id: 'tt0140888', title: 'Central Station', altTitles: ['Central do Brasil'], year: 1998 };
    const html2 = `<h1 class="movie-title">Central do Brasil (1998) Torrent</h1>
<div class="download-row"><span class="download-name">Nacional 1080p / 2 GB</span><a href="${mag(H[2]!, 'Central Station (1998) [BluRay] [1080p] [YTS] [YIFY]')}">baixar</a></div>`;
    expect(rank(redePost(html2, { url: 'https://x/', title: 'x' }), central).map(c => c.hash)).toEqual([H[2]]);
  });

  it('Baixe Torrent: o dn do magnet também decide (rótulo "Dual Áudio", arquivo ENG.LATINO)', () => {
    const html = `<article><div class="article-header"><h1>Thunderbolts* (2025)</h1></div><div class="article-content">
<a href="${mag(H[0]!, DN[2]!)}">🧲 2160p | 15 GB | Dual Áudio</a>
<a href="${mag(H[1]!, 'Thunderbolts 2025 1080p')}">🧲 1080p | 2 GB | Dual Áudio</a>
</div></article>`;
    const { releases } = baixePost(html, { title: 'x' });
    expect(rank(releases, thunderbolts).map(c => c.hash)).toEqual([H[1]]);
  });

  it('regras do arquivo', () => {
    expect(fileDeniesPt(DN[0]!)).toBe(true); // YTS: só o áudio original
    expect(fileDeniesPt(DN[1]!)).toBe(true); // ENG + LATINO
    expect(fileDeniesPt('How.To.Train.Your.Dragon.2025.2160p.AMZN.WEB-DL.ENG.LATINO.HINDI.DDP5.1-BEN.THE.MEN')).toBe(true);
    expect(fileDeniesPt('Movie.2025.1080p.WEB-DL.ENG.DDP5.1-GRP')).toBe(true); // inglês sem dual
    expect(fileDeniesPt(DN[3]!)).toBe(false); // DUAL em fonte brasileira
    expect(fileDeniesPt('Movie.2025.1080p.DUAL.ENG')).toBe(false); // dual + inglês = PT + inglês
    expect(fileDeniesPt('Movie.2025.1080p.DUAL.ENG.SPA')).toBe(true); // o par é inglês/espanhol
    expect(fileDeniesPt('Movie.2025.1080p.ENG.LATINO.PT-BR')).toBe(false); // marca PT explícita
    expect(fileDeniesPt('Movie (2025) [1080p] [YTS.MX] Dublado')).toBe(false);
    expect(fileDeniesPt('[ToonsHub] Solo Leveling - S01E01 (Multi-Audio 1080p) (English, Portuguese, Spanish Dubs)')).toBe(false);
    expect(fileDeniesPt('Central Station (1998) [BluRay] [1080p] [YTS] [YIFY]', 'Central do Brasil Nacional')).toBe(false);
    expect(fileDeniesPt('Breaking Bad S02E03 720p')).toBe(false); // sem marca: vale o post
    expect(fileDeniesPt('The English Patient 1996 1080p DUAL')).toBe(false); // "English" do nome da obra não conta
    expect(fileDeniesPt('Johnny English Reborn 2018 1080p ENG')).toBe(true);
  });
});
