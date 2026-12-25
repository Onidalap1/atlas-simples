import type { Query } from './types.js';

// "×" (SPY×FAMILY) vira " x ", como os releases escrevem ("SPY x FAMILY"); apóstrofo some ("Journey's" = "Journeys").
export const normalize = (s: string) =>
  s.replace(/×/g, ' x ').replace(/['’]/g, '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const containsAnywhere = (r: string, w: string) => !!w && (r.startsWith(w + ' ') || r === w || r.includes(' ' + w + ' '));

// Depois de um título de UMA palavra, o que vem a seguir tem de ser marca de release (temporada, ano, qualidade…),
// não outra palavra do nome: "Dark" casava com "DARK MOON THE BLOOD ALTAR S01E01" (medido na bateria, frente P).
const FILLER = new Set(['the', 'a', 'o', 'as', 'os', 'de', 'da', 'do', 'e', 'and', 'em']);
const RELEASE_TAG = /^(?:\d+|s\d{1,2}(?:e\d{1,3})?|e\d{1,4}|\d+(?:a|o|st|nd|rd|th)|\d{3,4}p|x26[45]|h26[45]|complete|completa|completo|series?|temporadas?|season|seasons|dublado|dublada|dual|legendado|legendada|nacional|torrent|download|web|webrip|webdl|dl|bluray|bdrip|brrip|hdtv|hdrip|dvdrip|hevc|multi|uhd|hd|fullhd|remux|todas|batch|netflix|ep|episodio|episodios|vol|volume|part|parte|integral|classico|classic|remastered|remasterizado|extended|estendida|edicao|versao|imax|4k|dub|leg|anime|completas|audio|sub|subs|pt|br|ptbr|en|eng)$/;
// Frente AU (04/12): título de uma palavra também só vale no COMEÇO do nome ("Normal" casava com
// "The Loud House Um Natal Fora do Normal.2025"). Antes dele só pode haver marca de release ("DUBLADO DUAL AUDIO
// 1080P · WEB-DL.MKV.-DUBLADO-.Normal") — `head` já vem sem grupo ("[Grupo] ") e sem site ("www.x.org - ").
const LEAD_NOISE = /^(?:mkv|mp4|avi|aac|ac3|dts)$/;
const LEAD = /^\s*(?:(?:\[[^\]]*\]|\([^)]*\)|【[^】]*】|(?:www\.)?[\w-]+\.(?:org|com|net|to|xyz|me|cc|io|info)\b)\s*[-–|:]*\s*)+/i;
export const stripLead = (release: string) => release.replace(LEAD, '');
function contains(r: string, w: string, head = r): boolean {
  if (!containsAnywhere(r, w)) return false;
  if (w.includes(' ')) return true;
  const words = head.split(' ');
  return words.some((x, i) => {
    if (x !== w) return false;
    if (!words.slice(0, i).every(p => RELEASE_TAG.test(p) || LEAD_NOISE.test(p))) return false;
    let j = i + 1;
    while (j < words.length && FILLER.has(words[j]!)) j++;
    return j >= words.length || RELEASE_TAG.test(words[j]!);
  });
}

// Kitsu tem um id por temporada e põe a temporada no título: "Kusuriya no Hitorigoto 3rd Season",
// às vezes com subtítulo depois: "Ore dake Level Up na Ken: Season 2 - Arise from the Shadow".
const WANTED_SEASON = /^(.+?)\s+(?:(\d{1,2})(?:st|nd|rd|th)\s+season|season\s+(\d{1,2}))(?:\s.*)?$/;
const RELEASE_SEASON = /\bs(\d{1,2})(?:\s?e\d{1,3}|\b)|\b(\d{1,2})(?:st|nd|rd|th) season\b|\bseason (\d{1,2})\b/g;

/** Nome base e temporada de um título com temporada ("X 3rd Season" → X, 3). Já normalizado. */
export function splitSeason(title: string): { base: string; season?: number } {
  const w = normalize(title), m = WANTED_SEASON.exec(w);
  return m ? { base: m[1]!, season: +(m[2] ?? m[3]!) } : { base: w };
}

/**
 * O release fala da obra pedida? Compara o título normalizado no início do nome.
 * Título com temporada ("X 3rd Season", "X Season 3") também casa com "X" quando o release
 * marca essa mesma temporada (S03E01, Season 3, 3rd Season); sem marca de temporada, não casa;
 * marca SxxEyy de OUTRA temporada no nome tira o release.
 */
export function titleMatches(release: string, wanted: string): boolean {
  const r = normalize(release), w = normalize(wanted);
  const { base, season } = splitSeason(wanted);
  // "Kaiju No 8 S04E01 … (Kaijuu 8-gou 2nd Season)": marca SxxEyy de outra temporada contradiz o nome (era um especial).
  if (season !== undefined) {
    const marks = [...r.matchAll(/\bs(\d{1,2}) ?e\d{1,3}\b/g)].map(x => +x[1]!);
    if (marks.length && !marks.includes(season)) return false;
  }
  const head = normalize(stripLead(release));
  if (contains(r, w, head)) return true;
  if (season === undefined || !contains(r, base, head)) return false;
  return [...r.matchAll(RELEASE_SEASON)].some(x => +(x[1] ?? x[2] ?? x[3]!) === season);
}

/**
 * Título alternativo (pt-BR) bom para buscar e casar: diferente do original e específico.
 * Uma palavra curta ("Ela", "Nós", "Corra!") casaria com qualquer coisa: fica de fora. Uma palavra com 6+ letras
 * ("Interestelar", "Pecadores", "Wandinha": frente Q) entra, mas só casa com guarda (`matchesWork`).
 */
export function usableAltTitle(alt: string, original: string): boolean {
  const a = normalize(alt);
  if (a === normalize(original)) return false;
  return a.includes(' ') ? a.length >= 8 : a.length >= 6;
}

/** Aceita legenda PT (sem áudio PT): anime do Kitsu ou anime japonês aberto pelo IMDb (frente T). */
export const acceptsSubPt = (q: Query) => q.type === 'anime' || !!q.anime;

const YEAR = /\b(?:19|20)\d{2}\b/g;

/**
 * Anos aceitos para o filme: o do Cinemeta e o do TMDB quando diferem (frente Q: Cidade de Deus é 2004 no Cinemeta,
 * estreia nos EUA, e 2002 no TMDB e nos releases).
 */
export const yearsOf = (q: Query): number[] => (q.year === undefined ? [] : [q.year, ...(q.altYears ?? [])]);
/** Ano escrito no release perto (±tol) de um dos anos do filme. */
export const nearYear = (y: number, q: Query, tol = 1) => yearsOf(q).some(w => Math.abs(y - w) <= tol);

/**
 * Outra obra que leva o nome da pedida (medido em 13/11, frente L): "ONE PIECE: A Série" e "One Piece - Live Action"
 * (Netflix), "LEGO One Piece", "Naruto Shippuden" e "Boruto: Naruto Next Generations" para "Naruto". A palavra
 * no release e fora de todos os nomes pedidos = derivado. Lista curta e explícita; cresce com caso medido.
 * "A Série"/"Live Action" também é o nome brasileiro de séries legítimas (adaptação de filme/livro): só contam como
 * derivado quando todo ano do release é mais de 3 anos depois da obra pedida (One Piece 1999 × 2023/2026).
 */
const DERIVED = ['lego', 'shippuden', 'shippuuden', 'boruto', 'next generations', 'heroines',
  // 25/12/2026: programas de 2021 e 2024 vinham como a série "Harry Potter" (2026).
  'campeonato das casas', 'torneio das casas', 'tournament of houses', 'wizards of baking'];
const ADAPTATION = ['a serie', 'live action'];
function derivedWork(release: string, q: Query): boolean {
  const r = ` ${normalize(release)} `;
  const wanted = [q.title, ...(q.aliases ?? []), ...(q.altTitles ?? [])].map(t => ` ${normalize(t)} `);
  const extra = (d: string) => r.includes(` ${d} `) && !wanted.some(w => w.includes(` ${d} `));
  if (DERIVED.some(extra)) return true;
  // Série: release não pode ser mais velho que a estreia ("(2021)" numa série de 2026 é outra obra). Folga de 1 ano;
  // número que faz parte do título pedido ("1923") não é ano do release.
  if (q.type === 'series' && q.year) {
    const written = [...r.matchAll(YEAR)].map(m => m[0]).filter(y => !wanted.some(w => w.includes(` ${y} `))).map(Number);
    if (written.length && written.every(y => y < Math.min(...yearsOf(q)) - 1)) return true;
  }
  // Anime (frente M): arco com nome próprio é outra entrada do Kitsu ("Kimetsu no Yaiba - Katanakaji no Sato-hen - 01",
  // "One Piece - Gyojin Tou-hen - 01") e casava com o ep 1 da obra principal pelo número solto.
  // "The Final Season - 01" para a 1ª temporada (kitsu:7442:1, bateria 0204): é outra entrada do Kitsu (frente Q).
  if (q.type === 'anime' && (extra('hen') || extra('final season') || laterPart(r, q))) return true;
  const years = [...release.matchAll(YEAR)].map(m => +m[0]);
  return !!q.year && years.length > 0 && years.every(y => y > Math.min(...yearsOf(q)) + 3) && ADAPTATION.some(extra);
}

/** Nomes pedidos e, de "A: B", também a metade B ("Stone Ocean"), normalizados. */
const namesOf = (q: Query) => [q.title, ...(q.aliases ?? [])].flatMap(a => {
  const m = /^(.+?)\s*:\s+(.+)$/.exec(a);
  return [normalize(a), ...(m && normalize(m[2]!).includes(' ') ? [normalize(m[2]!)] : [])];
});

/**
 * Frente AQ (03/12): o Kitsu separa as partes de uma temporada ("Stone Ocean" = Part 1, "Stone Ocean Part 2", "Part 3").
 * Pedido sem "Part" e release "<nome> Part 2" / "<nome> (Part 3)" = outra entrada do Kitsu (os ep. 13–24 do IMDb,
 * não os 1–12). "(Part 1+2+3)" e "Part 1" continuam.
 */
function laterPart(r: string, q: Query): boolean {
  if (/\bpart\b/.test(normalize(q.title))) return false; // a própria entrada é uma Part ("Stone Ocean Part 2")
  return namesOf(q).some(w => !/\bpart\b/.test(w) && [...r.matchAll(new RegExp(` ${w} part (\\d{1,2})`, 'g'))].some(m => +m[1]! >= 2));
}

/**
 * O release é da obra pedida? Pelo título original (`titleMatches`) ou por um título alternativo, com regra
 * mais estrita: o nome do release COMEÇA pelo título PT, e num filme um ano escrito no nome tem de estar a
 * no máximo 1 do pedido ("Batman – O Cavaleiro das Trevas Ressurge (2012)" não é o de 2008).
 */
export function matchesWork(release: string, q: Query): boolean {
  if (derivedWork(release, q)) return false;
  if (titleMatches(release, q.title)) return true;
  // Apelidos do Kitsu (anime): mesma regra do título, já filtrados por `usableAltTitle` no meta.ts.
  if (q.aliases?.some(a => titleMatches(release, a))) return true;
  if (q.type === 'anime' && (byImdbName(release, q) || byInvertedName(release, q))) return true;
  if (!q.altTitles?.length) return false;
  let single = false;
  // "Wednesday – Wandinha 2ª Temporada" (Baixe Torrent): original seguido do título PT vale como o título PT.
  const o = normalize(q.title);
  const r = (() => { const n = normalize(release); return n.startsWith(o + ' ') ? n.slice(o.length + 1) : n; })();
  const byAlt = q.altTitles.some(alt => {
    const a = normalize(alt);
    if (!usableAltTitle(alt, q.title) || !(r === a || r.startsWith(a + ' '))) return false;
    if (a.includes(' ')) return true;
    // Uma palavra ("Pecadores"): logo depois só marca de release, nunca outra palavra do nome ("Pecadores - Baby Boy").
    const words = r.split(' ');
    let j = 1;
    while (j < words.length && FILLER.has(words[j]!)) j++;
    if (j < words.length && !RELEASE_TAG.test(words[j]!)) return false;
    return (single = true);
  });
  if (!byAlt) return false;
  if (q.type !== 'movie' || !q.year) return true;
  const years = [...release.matchAll(YEAR)].map(m => +m[0]);
  // Filme por uma palavra só: o ano escrito é obrigatório ("Pecadores (2023)" é outra obra que a de 2025).
  if (!years.length) return !single;
  return years.some(y => nearYear(y, q));
}

/**
 * Frente AP (03/12): anime do Kitsu com `asImdb`: o nome do IMDb vale com SxxEyy da temporada do IMDb
 * ("JoJos Bizarre Adventure S06E01 … MULTi" = Steel Ball Run, kitsu:49847). Sem essa marca não: o IMDb junta
 * todas as partes ("JoJos Bizarre Adventure - Stone Ocean - 01" seria outra entrada do Kitsu).
 */
function byImdbName(release: string, q: Query): boolean {
  const imdb = q.asImdb;
  if (imdb?.season === undefined) return false;
  const t = release.replace(/[._]+/g, ' ');
  const m = SXE.exec(t) ?? NXN.exec(t);
  return !!m && +m[1]! === imdb.season && titleMatches(release, imdb.title);
}

/** "Steel Ball Run: JoJo no Kimyou na Bouken" (Kitsu) = "JoJo no Kimyou na Bouken: Steel Ball Run" (Erai-raws). */
function byInvertedName(release: string, q: Query): boolean {
  const r = ` ${normalize(release)} `;
  return [q.title, ...(q.aliases ?? [])].some(a => {
    const m = /^(.+?)\s*:\s+(.+)$/.exec(a);
    if (!m || !normalize(m[1]!).includes(' ') || !normalize(m[2]!).includes(' ')) return false;
    if (titleMatches(release, `${m[2]} ${m[1]}`)) return true;
    // Frente AQ: "JoJo's Bizarre Adventure Part 6 - Stone Ocean" (Anime Time) e "JoJo no Kimyou na Bouken Part 6: Stone Ocean"
    // (GST) para "JoJo's Bizarre Adventure: Stone Ocean": a "Part 6" é a da franquia, entre as duas metades.
    return r.includes(` ${normalize(m[1]!)} part `) && new RegExp(` ${normalize(m[1]!)} part \\d{1,2} ${normalize(m[2]!)} `).test(r);
  });
}

export type EpisodeFit = 'exact' | 'pack' | 'wrong' | 'unknown';

const SXE = /\bS(\d{1,2})\s?E(\d{1,3})(?:\s?-?\s?E?(\d{1,3}))?\b/i;
const NXN = /\b(\d{1,2})x(\d{2,3})\b/;
// "1ª a 5ª Temporada", "Temporadas 1-3", "S01-S05"
const RANGE = /\b(\d{1,2})\s*[ªa]?\s*(?:a|à|ao|-|até)\s*(\d{1,2})\s*[ªa]?\s*temporadas?\b|\btemporadas?\s*(\d{1,2})\s*(?:a|à|ao|-|até)\s*(\d{1,2})\b|\bS(\d{1,2})\s*-\s*S?(\d{1,2})\b/i;
const SEASON = /\b(?:S(\d{1,2})|season\s?(\d{1,2})|temporada\s?(\d{1,2})|(\d{1,2})\s*[ªaº°]?\s?temporada)\b/i;

/**
 * O release é do episódio pedido?
 * - filme: o nome não pode ter marca de temporada/episódio (senão é uma série);
 * - série/anime: 'exact' (episódio certo), 'pack' (temporada que contém o episódio),
 *   'wrong' ou 'unknown'.
 */
export function episodeFit(release: string, q: Query): EpisodeFit {
  const t = release.replace(/[._]+/g, ' ');
  if (q.type === 'movie') return SXE.test(t) || NXN.test(t) || RANGE.test(t) || SEASON.test(t) ? 'wrong' : 'exact';
  if (q.episode === undefined) return 'exact';
  const fit = seriesFit(t, { ...q, episode: q.episode });
  return fit === 'pack' && wrongPart(t, q) ? 'wrong' : fit;
}

// Rótulo brasileiro do magnet: "S01.1080p | Episódio 02", "EPISÓDIOS 05/07", "01º AO 28º EPISÓDIO" (bateria, frente P).
const TO = String.raw`(?:[\s-]*(?:ao|a|à|até|e|/)[\s-]*|\s*-\s*)`;
const PT_EPISODES = [
  new RegExp(String.raw`\bepis[oó]dios?[\s-]*(\d{1,4})(?:\s*[ºª°]?${TO}(\d{1,4})(?![\dp]))?(?![\dp])`, 'i'),
  new RegExp(String.raw`\b(\d{1,4})\s*[ºª°]?${TO}(\d{1,4})\s*[ºª°]?[\s-]*epis[oó]dios?\b`, 'i'),
];

/** Pacote "Parte 2"/"Volume 02"/"PART. 02" não começa no episódio 1 ("Parte 1 e 2" é o pacote inteiro). */
const PART = /\b(?:parte|part|vol|volume)\s*0?(\d{1,2})\b(?!\s*(?:e|and|&|-)\s*\d)/gi;
const PART_WORD = /\b(?:parte|part|vol|volume)\b/;
function wrongPart(t: string, q: Query): boolean {
  if (q.episode !== 1) return false;
  // A parte é a própria obra ("The Final Season Part 2"): o ep 1 dela é o 1º da parte.
  if ([q.title, ...(q.aliases ?? [])].some(a => PART_WORD.test(normalize(a)))) return false;
  return [...t.matchAll(PART)].some(m => +m[1]! >= 2);
}

function seriesFit(t: string, q: Query & { episode: number }): EpisodeFit {
  const byImdb = animeSeasonFit(t, q);
  if (byImdb) return byImdb;
  const sxe = SXE.exec(t) ?? NXN.exec(t);
  if (sxe) {
    const s = +sxe[1]!, e = +sxe[2]!, e2 = sxe[3] ? +sxe[3] : e;
    if (q.season !== undefined && s !== q.season) return 'wrong';
    return q.episode >= e && q.episode <= Math.max(e, e2) ? 'exact' : 'wrong';
  }
  const label = PT_EPISODES.map(re => re.exec(t)).find(Boolean);
  if (label) {
    const from = +label[1]!, to = Math.max(from, label[2] ? +label[2] : from);
    const season = SEASON.exec(t);
    const s = season ? +(season[1] ?? season[2] ?? season[3] ?? season[4]!) : undefined;
    if (q.season !== undefined && s !== undefined && s !== q.season) return 'wrong';
    if (q.episode < from || q.episode > to) return 'wrong';
    return from === to ? 'exact' : 'pack';
  }
  const range = RANGE.exec(t);
  if (range) {
    const nums = range.slice(1).filter(Boolean).map(Number);
    const [from, to] = [nums[0]!, nums[1]!];
    return q.season === undefined || (q.season >= from && q.season <= to) ? 'pack' : 'wrong';
  }
  const season = SEASON.exec(t);
  if (season) {
    const s = +(season[1] ?? season[2] ?? season[3] ?? season[4]!);
    return q.season === undefined || s === q.season ? 'pack' : 'wrong';
  }
  if (q.type === 'anime') {
    // Frente AQ: "Part 2 - 01 ~ 12" e "- (01-12)" são pacote (número do Kitsu), não o ep. 1 do " - 01".
    const range = animeRange(t);
    if (range) return q.episode >= range[0] && q.episode <= range[1] ? 'pack' : 'wrong';
    const loose = /(?:\s-\s|\bE(?:P)?\s?)(\d{1,4})(?:v\d)?\b/i.exec(t);
    if (loose) return +loose[1]! === q.episode ? 'exact' : 'wrong';
    if (/\b(batch|complete|completo)\b/i.test(t)) return 'pack';
    if (onlyTheName(t, q)) return 'pack';
  }
  return 'unknown';
}

// "01 ~ 12" (qualquer espaço) ou "01-12" colado (2+ dígitos): "Bungou Stray Dogs 2 - 05" é o ep. 5, não a faixa 2–5.
// Lookahead: "Part 2 - 01 ~ 12" não pode consumir o "01" antes de testar "01 ~ 12".
const ANIME_RANGE = /(?<![\w.])(?:(\d{1,4})(?=\s*~\s*(\d{1,4})(?![\w.]))|(\d{2,4})(?=-(\d{2,4})(?![\w.])))/g;
const isYear = (n: number) => n >= 1950 && n <= 2099;
/** Faixa de episódios "01 ~ 12" / "(01-12)" (a 1ª crescente; "Part 2 - 01" não conta; anos "2021-2022" também não). */
function animeRange(t: string): [number, number] | undefined {
  for (const m of t.matchAll(ANIME_RANGE)) {
    const a = +(m[1] ?? m[3])!, b = +(m[2] ?? m[4])!;
    if (a < b && !(isYear(a) && isYear(b))) return [a, b];
  }
  return undefined;
}

/**
 * Frente AQ: "[aKraa] JoJo's Bizarre Adventure: Stone Ocean [1080p] [WEB-DL] [Multi-Audio]": fora dos colchetes e
 * parênteses, só o nome da entrada do Kitsu e nenhum número = o pacote da entrada. Outra coisa depois do nome
 * ("One Piece Film Red") continua incerta.
 */
function onlyTheName(t: string, q: Query): boolean {
  const bare = normalize(t.replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' '));
  return !!bare && !/\d/.test(bare) && [q.title, ...(q.aliases ?? [])].some(a => normalize(a) === bare);
}

/**
 * Anime do Kitsu cujo release usa a numeração do IMDb (SxxEyy da temporada e do episódio da `asImdb`):
 * o /play tem de procurar o arquivo pelo IMDb ("Mushoku Tensei II Part 2" ep 1 → arquivo S02E13).
 */
export function numberedByImdb(release: string, q: Query): boolean {
  const imdb = q.asImdb;
  if (q.type !== 'anime' || imdb?.season === undefined || imdb.episode === undefined) return false;
  const t = release.replace(/[._]+/g, ' ');
  const m = SXE.exec(t) ?? NXN.exec(t);
  if (!m || +m[1]! !== imdb.season) return false;
  const e = +m[2]!;
  return imdb.episode >= e && imdb.episode <= Math.max(e, m[3] ? +m[3] : e);
}

const ORDINAL_SEASON =/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/gi;
const ANY_SEASON = new RegExp(`${SEASON.source}|${ORDINAL_SEASON.source}`, 'gi');

/**
 * Anime do Kitsu (sem temporada) com `asImdb`: release com temporada explícita só entra se ela bater
 * (medido em 13/11, frente M: One Piece ep 1 recebia "S30E01"; Shippuden ep 33, "Season 1").
 * Temporadas aceitas: a do IMDb e a do título/apelido do Kitsu ("Sousou no Frieren 2nd Season").
 * SxxEyy da temporada do IMDb: o episódio é o do IMDb (AoT Final Season Part 2 ep 1 = S04E17, não S04E01).
 * SxxEyy da temporada do Kitsu, ou só "Season N": segue a regra antiga (número absoluto / pacote).
 * Sem marca de temporada, ou sem `asImdb`: `undefined` (nada muda).
 */
function animeSeasonFit(t: string, q: Query): EpisodeFit | undefined {
  const imdb = q.asImdb;
  if (q.type !== 'anime' || imdb?.season === undefined || imdb.episode === undefined) return undefined;
  const own = [q.title, ...(q.aliases ?? [])].map(a => splitSeason(a).season).filter((s): s is number => s !== undefined);
  const ok = (s: number) => s === imdb.season || own.includes(s);
  const sxe = SXE.exec(t) ?? NXN.exec(t);
  if (sxe) {
    const s = +sxe[1]!, e = +sxe[2]!, e2 = sxe[3] ? +sxe[3] : e;
    // Mesma temporada do IMDb: só o episódio do IMDb vale ("Mushoku Tensei II Part 2" ep 1 = S02E13; S02E01 é o da Part 1).
    if (s === imdb.season) return imdb.episode >= e && imdb.episode <= Math.max(e, e2) ? 'exact' : 'wrong';
    return own.includes(s) ? undefined : 'wrong';
  }
  // "Solo Leveling S2 - 01" (fansub): temporada + número do grupo, que pode ser o do IMDb ou o do Kitsu.
  // Sem isso o RANGE leria "S2 - 01" como temporadas 1 a 2 e "S4 - 01" passaria no ep 1 da 1ª.
  const loose = /\bS(\d{1,2}) - (\d{1,4})(?:v\d)?\b/i.exec(t);
  if (loose) {
    const s = +loose[1]!, n = +loose[2]!;
    return ok(s) && (n === imdb.episode || n === q.episode) ? 'exact' : 'wrong';
  }
  const range = RANGE.exec(t);
  if (range) {
    const [a, b] = range.slice(1).filter(Boolean).map(Number) as [number, number];
    return [imdb.season, ...own].some(s => s >= Math.min(a, b) && s <= Math.max(a, b)) ? undefined : 'wrong';
  }
  // "The Final Season 60" é o episódio absoluto 60 (AoT), não a temporada 60.
  const marks = [...t.replace(/\bfinal season\s?\d+/gi, ' ').matchAll(ANY_SEASON)].map(m => +m.slice(1).find(Boolean)!);
  return marks.length && !marks.some(ok) ? 'wrong' : undefined;
}
