import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { episodeFit, matchesWork } from '../src/match.js';
import { rankAll } from '../src/rank.js';
import { nyaa, parseNyaa, parseView, pickViews } from '../src/sources/nyaa.js';
import type { Query } from '../src/types.js';

// Frente AP (03/12/2026): JoJo T6 = Steel Ball Run. O IMDb vira consulta do Kitsu; os dublados PT-BR (Netflix MULTi)
// no Nyaa se chamam "JoJos Bizarre Adventure S06E01 …" e só voltam buscando pelo nome do IMDb + SxxEyy.
// Fixtures: RSS real de 03/12 ("JoJos Bizarre Adventure S06E01" e "Steel Ball Run: JoJo no Kimyou na Bouken 01")
// e as páginas /view/2087790 (ToonsHub), /view/2087796 (VARYG) e /view/2166823 (Feibanyama), todas com áudio PT-BR.
const fx = (n: string) => readFileSync(new URL(n, import.meta.url), 'utf8');
const RSS_IMDB = fx('./nyaa-jojo-imdb.xml'), RSS_KITSU = fx('./nyaa-jojo-kitsu.xml');
// Páginas reais: ToonsHub "Audio:", VARYG "Audios (15):" (MediaInfo, PT na 11ª trilha), Feibanyama "**Audio:**".
const VIEWS: Record<string, string> = {
  '2087790': fx('./nyaa-view-jojo-toonshub-multi.html'), '2087796': fx('./nyaa-view-jojo-varyg-multi.html'), '2166823': fx('./nyaa-view-jojo-feibanyama.html'),
};

const sbr = (ep: number, imdbEp = ep): Query => ({
  id: `kitsu:49847:${ep}`, type: 'anime', title: 'Steel Ball Run: JoJo no Kimyou na Bouken', episode: ep,
  asImdb: { id: 'tt2359704', type: 'series', title: "JoJo's Bizarre Adventure", year: 2012, season: 6, episode: imdbEp, aliases: ['Steel Ball Run: JoJo no Kimyou na Bouken'] },
});

describe('frente AP — JoJo Steel Ball Run no Nyaa', () => {
  it('casa o nome do IMDb com SxxEyy da temporada do IMDb', () => {
    const q = sbr(1);
    expect(matchesWork('[ToonsHub] JoJos Bizarre Adventure S06E01 1080p NF WEB-DL MULTi AAC2.0 H.264 (Steel Ball Run: JoJo no Kimyou na Bouken, Multi-Audio, Multi-Subs)', q)).toBe(true);
    expect(matchesWork('JoJos Bizarre Adventure 2012 S06E01 STEEL BALL RUN 1080p NF WEB-DL MULTi AAC2.0 H 264-VARYG', q)).toBe(true);
    expect(episodeFit('[ToonsHub] JoJos Bizarre Adventure S06E01 1080p NF WEB-DL MULTi', q)).toBe('exact');
  });
  it('nome do IMDb sem SxxEyy, ou de outra temporada, não vale (o IMDb junta todas as partes)', () => {
    const q = sbr(1);
    expect(matchesWork('[X] JoJos Bizarre Adventure - Stone Ocean - 01 [1080p]', q)).toBe(false);
    expect(matchesWork('[ToonsHub] JoJos Bizarre Adventure S05E01 1080p NF WEB-DL MULTi', q)).toBe(false);
    expect(matchesWork('[X] JoJos Bizarre Adventure - 01 [1080p]', q)).toBe(false);
  });
  it('"A: B" do Kitsu casa com "B: A" do fansub (Erai-raws)', () => {
    const q = sbr(1);
    expect(matchesWork('[Erai-raws] JoJo no Kimyou na Bouken: Steel Ball Run - 01 [1080p NF WEBRip HEVC AAC][MultiSub][3C988D2A]', q)).toBe(true);
    expect(episodeFit('[Erai-raws] JoJo no Kimyou na Bouken: Steel Ball Run - 06 [1080p]', q)).toBe('wrong');
  });
  it('pickViews: os 4 mais semeados e até 2 multi-áudio a mais', () => {
    const picked = pickViews(parseNyaa(RSS_IMDB), sbr(1)).map(r => r.title);
    expect(picked).toHaveLength(6);
    expect(picked.slice(0, 2).map(t => t.slice(0, 40))).toEqual(['[ToonsHub] JoJos Bizarre Adventure S06E0', 'JoJos Bizarre Adventure 2012 S06E01 STEE']);
    expect(picked.slice(4).every(t => /multi-audio/i.test(t))).toBe(true);
  });
  it('"Multi-Subs", "Multiple Subtitle" e [POR-BR] de legenda não ganham vaga extra', () => {
    const it_ = (t: string, n: number, s: number) => `<item><title>${t}</title><nyaa:infoHash>${String(n).repeat(40).slice(0, 40)}</nyaa:infoHash><nyaa:seeders>${s}</nyaa:seeders></item>`;
    const rss = '<rss>' + [1, 2, 3, 4].map(n => it_(`[G${n}] Sousou no Frieren - 01 [Dual-Audio]`, n, 100)).join('') +
      it_('[Erai-raws] Sousou no Frieren - 01 ~ 28 [1080p][BATCH][Multiple Subtitle] [ENG][POR-BR][SPA-LA]', 5, 50) +
      it_('[DKB] Sousou no Frieren - 01 [1080p][Multi-Subs]', 6, 40) +
      it_('[CR] Sousou no Frieren - 01 - Multi-Audio - Multi-Subs', 7, 1) + '</rss>';
    const q: Query = { id: 'kitsu:46474:1', type: 'anime', title: 'Sousou no Frieren', episode: 1 };
    expect(pickViews(parseNyaa(rss), q).map(r => r.title.slice(0, 5))).toEqual(['[G1] ', '[G2] ', '[G3] ', '[G4] ', '[CR] ']);
  });
  it('páginas de ToonsHub, VARYG ("Audios (15):") e Feibanyama dão áudio PT', () => {
    for (const html of Object.values(VIEWS)) expect(parseView(html)).toMatchObject({ audioPt: true });
  });
  it('busca também "<nome do IMDb> S06E01" e os MULTi viram áudio PT pela página', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => {
      const s = String(u);
      urls.push(s);
      if (s.includes('/view/')) return new Response(VIEWS[s.split('/view/')[1]!] ?? '<html></html>', { status: 200 });
      if (s.includes('S06E01')) return new Response(RSS_IMDB, { status: 200 });
      if (s.includes('Dublado')) return new Response('<rss></rss>', { status: 200 });
      return new Response(RSS_KITSU, { status: 200 });
    }) as unknown as typeof fetch;
    const q = sbr(1);
    const out = rankAll(await nyaa.searchWith(q, new AbortController().signal, f), q);
    expect(urls.filter(u => u.includes('page=rss'))).toHaveLength(4); // + "<título> Multi" (frente AQ)
    expect(urls.some(u => /q=jojos%20bizarre%20adventure%20S06E01/i.test(u))).toBe(true);
    expect(urls.filter(u => u.includes('/view/')).length).toBeLessThanOrEqual(6);
    const audio = out.filter(c => c.audioPt).map(c => c.title);
    expect(audio.some(t => t.endsWith('H 264-VARYG (JoJo no Kimyou na Bouken: Steel Ball Run, Multi-Audio, Multi-Subs)'))).toBe(true);
    expect(audio.filter(t => t.startsWith('[Feibanyama]')).length).toBeGreaterThan(0); // só a página do 1º está na fixture
    expect(out.filter(c => c.audioPt).every(c => c.via === 'imdb')).toBe(true);
    expect(out[0]).toMatchObject({ audioPt: true });
  });
  it('sem asImdb continua sem o RSS do IMDb (3: episódio, Dublado, Multi)', async () => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(String(u)); return new Response('<rss></rss>', { status: 200 }); }) as unknown as typeof fetch;
    const { asImdb: _, ...q } = sbr(1);
    await nyaa.searchWith(q, new AbortController().signal, f);
    expect(urls).toHaveLength(3);
  });
});
