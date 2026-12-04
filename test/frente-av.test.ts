/**
 * Frente AV (04/12) — recuo "sem PT". 👤 04/12: quando não houver nada com áudio ou legenda PT, mostrar no fim os
 * melhores releases em outra língua (a legenda PT vem à parte pela rota /subtitles). 👤 04/12 (pergunta da frente):
 * CAM/TS/telesync com PT NÃO conta como "tem PT" — os bons sem PT entram abaixo dele.
 * Caso: filme "Normal" (tt31195136): as fontes BR só têm o CAMRip legendado; o apibay tem WEBRip/BluRay em inglês.
 */
import { describe, expect, it } from 'vitest';
import { finalize, rank, rankAll } from '../src/rank.js';
import { toStream } from '../src/format.js';
import { runStream } from '../src/handler.js';
import type { Query, Release } from '../src/types.js';

const normal: Query = { type: 'movie', id: 'tt31195136', title: 'Normal', year: 2026, altYears: [2025] };
let n = 0;
const rel = (title: string, over: Partial<Release> = {}): Release => {
  const h = (++n).toString(16).padStart(40, '0');
  return { title, hash: h, magnet: '', source: 'ThePirateBay', origin: 'internacional', ...over };
};
const cam = () => rel('Normal (2026) CAMRip 1080p Legendado', { detail: 'Normal.2025.1080p.CAMRip.Legendado.mkv', source: 'Torrent dos Filmes', origin: 'brasileira' });
const apibay = () => [
  rel('Normal 2026 1080p WebRip EAC3 5 1 x265-Lootera', { seeders: 174 }),
  rel('Normal 2026 1080p BluRay x265 SDR DDP Atmos 7 1 English - DarQ HONE', { seeders: 72 }),
  rel('Normal 2026 NORDiC 1080p AMZN WEB-DL DDP5 1 H 264', { seeders: 20 }),
  rel('Normal.2026.MULTi.VFF.2160p.UHD.BluRay.x265-QTZ', { seeders: 15 }),
  rel('Normal 2026 720p WEBRip x264', { seeders: 300 }),
  rel('Normal 2026 480p WEBRip x264', { seeders: 900 }),
  rel('Normal 2026 HDTS 1080p x264', { seeders: 999 }),
  rel('Normal 2026 HDCAM', { seeders: 999 }),
];

describe('recuo sem PT', () => {
  it('Normal: o CAM legendado primeiro, depois no máximo 3 bons sem PT (720p+, sem CAM/TS)', () => {
    const out = rank([cam(), ...apibay()], normal);
    expect(out[0]?.subPt).toBe(true);
    expect(out[0]?.noPt).toBeFalsy();
    const rest = out.slice(1);
    expect(rest.length).toBe(3);
    expect(rest.every(c => c.noPt && !c.audioPt && !c.subPt)).toBe(true);
    expect(rest.map(c => c.title).join('\n')).not.toMatch(/480p|HDTS|HDCAM/);
    // melhor qualidade primeiro (2160p MULTi traz a versão original), depois 1080p por seeders, um por resolução + áudio
    expect(rest.map(c => c.title)).toEqual([
      'Normal.2026.MULTi.VFF.2160p.UHD.BluRay.x265-QTZ',
      'Normal 2026 1080p WebRip EAC3 5 1 x265-Lootera',
      'Normal 2026 1080p BluRay x265 SDR DDP Atmos 7 1 English - DarQ HONE',
    ]);
  });

  it('dublagem estrangeira sem MULTi fica por último; quase iguais não tomam duas vagas', () => {
    const out = rank([
      rel('Normal 2026 2160p WEB-DL FRENCH x265', { seeders: 500 }),
      rel('Normal.2026.MULTi.FRENCH.2160p.BluRay.x265-A', { seeders: 30 }),
      rel('Normal.2026.MULTi.FRENCH.2160p.BluRay.x265-B', { seeders: 6 }),
      rel('Normal 2026 1080p WEB-DL x264', { seeders: 40 }),
      rel('Normal 2026 720p WEB-DL x264', { seeders: 40 }),
    ], normal);
    expect(out.map(c => c.title)).toEqual([
      'Normal.2026.MULTi.FRENCH.2160p.BluRay.x265-A', 'Normal 2026 1080p WEB-DL x264', 'Normal 2026 720p WEB-DL x264',
    ]);
  });

  it('sem nada com PT: só os 3 melhores sem PT', () => {
    const out = rank(apibay(), normal);
    expect(out.length).toBe(3);
    expect(out.every(c => c.noPt)).toBe(true);
  });

  it('com qualquer PT bom (não CAM), nada muda: os sem PT não aparecem', () => {
    const out = rank([rel('Normal 2026 1080p WEB-DL Dublado', { seeders: 5, source: 'Comando', origin: 'brasileira' }), cam(), ...apibay()], normal);
    expect(out.some(c => c.noPt)).toBe(false);
    expect(out.length).toBe(2);
  });

  it('legenda PT boa também conta como PT', () => {
    const out = rank([rel('Normal 2026 1080p WEB-DL Legendado', { source: 'Comando', origin: 'brasileira' }), ...apibay()], normal);
    expect(out.some(c => c.noPt)).toBe(false);
  });

  it('episódio errado continua fora mesmo no recuo', () => {
    const q: Query = { type: 'series', id: 'tt1', title: 'Dark', season: 1, episode: 2 };
    const out = rank([rel('Dark S01E01 1080p WEB-DL', { seeders: 50 }), rel('Dark S01E02 1080p WEB-DL', { seeders: 10 })], q);
    expect(out.map(c => c.title)).toEqual(['Dark S01E02 1080p WEB-DL']);
    expect(out[0]!.noPt).toBe(true);
  });

  it('⚡ de um sem PT nunca sobe acima do PT ⏳ (finalize)', () => {
    const all = rankAll([cam(), ...apibay()], normal);
    const camHash = all[0]!.hash;
    const marks = new Map(all.map(c => [c.hash, c.hash === camHash ? 'uncached' as const : 'cached' as const]));
    const out = finalize(all, marks);
    expect(out[0]!.hash).toBe(camHash);
  });

  it('o mesmo hash com PT noutra fonte vence o sem PT', () => {
    const [a] = apibay();
    const out = rank([a!, { ...a!, title: 'Normal 2026 1080p WebRip Dublado', source: 'Comando', origin: 'brasileira' }], normal);
    expect(out.length).toBe(1);
    expect(out[0]!.audioPt).toBe(true);
    expect(out[0]!.noPt).toBeFalsy();
  });
});

describe('rótulo honesto', () => {
  const [lootera, darq, nordic, vff] = apibay();
  const label = (r: Release) => toStream(rank([r], normal)[0]!).title;
  it('nunca 🇧🇷 nem "Legenda PT"; diz que é sem PT e o áudio quando o nome diz', () => {
    for (const r of [lootera!, darq!, nordic!, vff!]) {
      const t = label(r);
      expect(t).toMatch(/🌐 Sem PT/);
      expect(t).not.toMatch(/🇧🇷|Legenda PT/);
    }
    expect(label(darq!)).toMatch(/áudio EN/);
    expect(label(vff!)).toMatch(/áudio FR/);
    expect(label(nordic!)).toMatch(/NORDiC|nórdico/i);
    expect(label(lootera!)).toMatch(/áudio original/);
  });
  it('bingeGroup próprio (não mistura com dublado/legendado) e mesmo contrato de stream', () => {
    const c = rank([lootera!], normal)[0]!;
    const s = toStream(c) as Record<string, any>;
    expect(s.behaviorHints.bingeGroup).toMatch(/sem-pt/);
    expect(s.infoHash).toMatch(/^[a-f0-9]{40}$/);
    const p = toStream(c, { url: 'http://h/k/play/t', cache: 'cached' }) as Record<string, any>;
    expect(p.url).toBe('http://h/k/play/t');
    expect(p.infoHash).toBeUndefined();
  });
});

/**
 * 👤 04/12: "Podemos fazer assim Legenda PT (AtlasSubs) tlg?" — o item sem PT avisa que há legenda PT no menu de
 * legendas (rota /subtitles do próprio Atlas), só quando ela existe de verdade.
 */
describe('sem PT: "Legenda PT (AtlasSubs)" só quando a legenda existe', () => {
  const boot = (subs: number, calls: string[] = [], releases = apibay()) => runStream('movie', 'tt31195136', {
    search: async () => ({ releases, reports: [], complete: true, fromCache: false }),
    resolve: async () => normal,
    subtitles: async (type, id) => { calls.push(`${type}/${id}`); return { subtitles: Array.from({ length: subs }, (_, i) => ({ id: `atlas-${i}`, url: 'https://x/s.srt', lang: 'pob' })) }; },
  });
  it('com legenda PT achada: todo item 🌐 diz "💬 Legenda PT (AtlasSubs)"', async () => {
    const calls: string[] = [];
    const { streams } = await boot(2, calls);
    expect(streams.length).toBe(3);
    for (const s of streams) expect(s.title).toMatch(/🌐 Sem PT.*💬 Legenda PT \(AtlasSubs\)/);
    expect(calls).toEqual(['movie/tt31195136']);
  });
  it('sem legenda PT: não promete', async () => {
    const { streams } = await boot(0);
    for (const s of streams) expect(s.title).not.toMatch(/AtlasSubs/);
  });
  it('legenda lenta: não espera além do teto nem promete', async () => {
    const t0 = Date.now();
    const { streams } = await runStream('movie', 'tt31195136', {
      search: async () => ({ releases: apibay(), reports: [], complete: true, fromCache: false }),
      resolve: async () => normal,
      subtitles: () => new Promise(r => setTimeout(() => r({ subtitles: [{ id: 'a', url: 'https://x', lang: 'pob' }] }), 5000)),
    });
    expect(Date.now() - t0).toBeLessThan(2500);
    for (const s of streams) expect(s.title).not.toMatch(/AtlasSubs/);
  });
  it('com PT na lista: nem consulta a legenda', async () => {
    const calls: string[] = [];
    await boot(2, calls, [rel('Normal 2026 1080p WEB-DL Dublado', { source: 'Comando', origin: 'brasileira' })]);
    expect(calls).toEqual([]);
  });
});
