import { parseId, type ParsedId } from './ids.js';
import { ptReady, resolveQuery } from './meta.js';
import { CHECK_WINDOW, finalize, rankAll } from './rank.js';
import { accountNote, toStream, type CacheMark } from './format.js';
import { pickFile, type Want } from './episode-file.js';
import { describeFailure } from './failure.js';
import { TorBoxError, findInAccount, type TorBox, type AccountTorrent } from './torbox.js';
import { countsInLimit } from './play.js';
import type { PlayClaim, Tokens } from './tokens.js';
import type { Candidate, Query } from './types.js';
import type { SearchResult, SourceReport } from './search.js';
import { detectLanguage, detectResolution } from './language.js';
import { telegramClaimHash } from './tokens.js';
import { webHashOf } from './play.js';
import type { TgFound } from './telegram.js';

export interface TorBoxDeps {
  client: TorBox;
  tokens: Tokens;
  /** ATLAS_PREPARE=1 */
  prepare?: boolean;
  /** Frente Y: limite de downloads fora do cache ativos (ATLAS_PREPARE_LIMIT, padrão 2). */
  prepareLimit?: number;
  /** Frente Y: anota hash + id do que foi mandado baixar (nunca apaga). */
  onPrepared?: (entry: { hash: string; torrentId?: number; at: number }) => void;
  /** Frente AA: recebe a conta já lida (só com ATLAS_PREPARE) para a limpeza do que o addon adicionou. Não espera. */
  onAccount?: (account: AccountTorrent[]) => void;
}

export interface Deps {
  search: (q: Query, opts?: { deadlineMs?: number }) => Promise<SearchResult>;
  resolve?: (type: string, id: ParsedId, signal: AbortSignal) => Promise<Query | undefined>;
  onLog?: (line: string) => void;
  /** TorBox fixo (testes). Com ele, o addon resolve o episódio e entrega uma url /play. Sem isso, infoHash puro. */
  torbox?: TorBoxDeps;
  /** Frente AW: Telegram (cifra do link, busca e login). */
  telegram?: import('./server.js').TelegramDeps;
  /** Frente AL: contas por link (/<cfg>/…), cada pessoa com o próprio TorBox. */
  accounts?: import('./userconfig.js').Accounts;
  /** Endereço público do addon (ATLAS_PUBLIC_URL); sem ele vale o Host da requisição. */
  publicUrl?: string;
  /** Chave de acesso no caminho (/<chave>/manifest.json). Sem ela, tudo fica aberto (só nos testes; o cli sempre passa). */
  accessKey?: string;
  /** Instância de teste (frente Y): nome e id próprios no manifest, para o Nuvio não confundir com a da 7100. */
  label?: string;
  /** Aviso em vídeo no lugar do 503/404. DESLIGADO por padrão: no Nuvio real o vídeo de 12 s chegou ao fim, marcou o episódio como assistido e ofereceu o próximo (14/11). */
  noticeVideo?: boolean;
  /** Espera o título PT que o TMDB ainda vai entregar (frente Q). Padrão: `ptReady` do meta.ts. */
  ptReady?: (q: Query) => Promise<void>;
  /**
   * Frente AW: busca no Telegram com a sessão do link (o servidor monta por pedido, já com as credenciais abertas).
   * Só vale junto com o TorBox (o vídeo vem pelo webdl dele). Nunca lança.
   */
  tgFind?: (q: Query, signal: AbortSignal) => Promise<{ found: TgFound[]; error?: string; fromCache?: boolean }>;
  /** Legendas PT (/subtitles). Sem isso, a rota responde lista vazia. */
  subtitles?: (type: string, rawId: string, rawExtras?: string) => Promise<{ subtitles: { id: string; url: string; lang: string }[] }>;
}

/** Prazo total da resposta, dividido entre metadados, fontes e a marcação do TorBox. */
const TOTAL_MS = 8000;
const META_MS = 4500;
const CHECK_MS = 2500;
/** Quanto do prazo fica guardado para o checkcached quando há TorBox. */
const CHECK_RESERVE_MS = 1500;
const MARGIN_MS = 200;

interface Marks { marks: Map<string, CacheMark>; ms: number; error?: string; notes?: Map<string, string> }

/** Anime achado pela consulta IMDb (fonte brasileira): o arquivo do pacote é o da temporada/episódio do IMDb ("2x01"). */
const queryOf = (c: Candidate, q: Query): Query => (c.via === 'imdb' && q.asImdb ? q.asImdb : q);

/** SÓ LEITURA no TorBox: marca o que já está em cache e confirma o episódio nos arquivos. Falha = sem marca, com rótulo no log. */
async function cacheMarks(torbox: TorBox, candidates: Candidate[], q: Query, budgetMs: number, prepare = false, prepareLimit = 2, onAccount?: (a: AccountTorrent[]) => void): Promise<Marks> {
  const marks = new Map<string, CacheMark>();
  const t0 = Date.now();
  if (!candidates.length) return { marks, ms: 0 };
  try {
    const signal = AbortSignal.timeout(budgetMs);
    // A conta (mylist) vai junto, só leitura: o ⏳ diz se já está baixando. Falha dela não derruba as marcas.
    const cached = await torbox.cached(candidates.map(c => c.hash), { signal });
    const account = candidates.some(c => !cached.has(c.hash)) ? await torbox.account({ signal }).catch(() => undefined) : undefined;
    if (prepare && account) onAccount?.(account);
    const notes = new Map<string, string>();
    // Fila cheia (mesma conta do /play): o ⏳ que ainda não está na conta diz que agora não vai baixar.
    const busy = prepare && account ? account.filter(t => countsInLimit(t, Date.now())).length : 0;
    const fullWith = prepare && busy >= Math.max(1, prepareLimit) ? busy : undefined;
    for (const c of candidates) {
      const entry = cached.get(c.hash);
      const want = wantOf(c, q);
      marks.set(c.hash, !entry ? 'uncached' : pickFile(entry.files, want) ? 'cached' : 'missing-episode');
      if (!entry) {
        const note = accountNote(account ? findInAccount(account, c.hash) : undefined, prepare, fullWith);
        if (note) notes.set(c.hash, note);
      }
    }
    return { marks, ms: Date.now() - t0, notes };
  } catch (error) {
    // o TorBox falhou: a lista sai igual, só sem as marcas. O motivo (rótulo, nunca mensagem) vai para o log.
    return { marks, ms: Date.now() - t0, error: error instanceof TorBoxError ? error.reason : describeFailure(error) };
  }
}

/** O que o /play procura no torrent. A busca (marca ⚡/sem o episódio) e o token usam a mesma coisa. */
export function wantOf(c: Candidate, query: Query): Want {
  const q = queryOf(c, query);
  // Anime achado pelo IMDb (S02E01): o número do Kitsu (33) vale para pacote numerado em absoluto ("033.mp4").
  const absolute = q !== query && query.type === 'anime' ? query.episode : undefined;
  return {
    type: q.type, ...(q.season !== undefined ? { season: q.season } : {}), ...(q.episode !== undefined ? { episode: q.episode } : {}), exactRelease: !c.pack,
    ...(q.type === 'movie' && q.year !== undefined ? { year: q.year } : {}), ...(absolute !== undefined ? { absolute } : {}),
  };
}

const claimOf = (c: Candidate, query: Query): PlayClaim => {
  const w = wantOf(c, query);
  return { h: c.hash, k: w.type, ...(w.season !== undefined ? { s: w.season } : {}), ...(w.episode !== undefined ? { e: w.episode } : {}), ...(w.exactRelease ? { x: true } : {}),
    ...(w.year !== undefined ? { y: w.year } : {}), ...(w.absolute !== undefined ? { a: w.absolute } : {}) };
};

/** Item do relatório do painel: o que o rank decidiu sobre cada stream (mesma ordem de `streams`). */
export interface ReportItem {
  hash: string; source: string; title: string; detail?: string; resolution?: string; sizeBytes?: number; seeders?: number;
  audioPt: boolean; subPt: boolean; ptFromPage: boolean; pack: boolean; cache?: CacheMark;
}
/** O que a linha do log sabe, em JSON (painel). Só rótulos e números: nunca URL, mensagem de erro nem chave. */
export interface StreamReport {
  id: string;
  /** `altTitles`: os títulos PT que as fontes brasileiras usaram (no anime, os da `asImdb`; `semImdb` quando não há). */
  query?: Pick<Query, 'type' | 'title' | 'altTitles' | 'year' | 'season' | 'episode' | 'ptMissing'> & { semImdb?: true };
  meta: { ms: number; error?: string };
  sources: SourceReport[];
  releases: number; candidates: number; complete: boolean; fromCache: boolean;
  /** Fontes que não responderam no prazo (continuam e completam o cache). */
  pending?: string[];
  torbox?: { ms: number; cached: number; error?: string };
  /** Por que veio vazio (só quando não há stream). */
  empty?: string;
  totalMs: number;
  /** A linha que foi para o log do servidor (vazia quando o id é inválido). */
  log: string;
  items: ReportItem[];
}
type Stream = ReturnType<typeof toStream>;

/**
 * TMDB lento (frente Q): quando o título PT chega depois, refaz a busca com ele em segundo plano. O resultado vai
 * para o cache (a chave da busca inclui o título PT), e a próxima abertura já sai completa. Nunca lança.
 */
function completeWithPt(type: string, id: ParsedId, label: string, query: Query, deps: Deps) {
  void (async () => {
    await (deps.ptReady ?? ptReady)(query);
    const q = await (deps.resolve ?? resolveQuery)(type, id, AbortSignal.timeout(META_MS));
    if (!q || (!q.altTitles?.length && !q.asImdb?.altTitles?.length)) return;
    const r = await deps.search(q);
    deps.onLog?.(`${label} título PT chegou depois: busca refeita em segundo plano (${r.releases.length} releases${r.complete ? '' : ', completa o cache'})`);
  })().catch(() => undefined);
}

/** Frente AW: vídeos do Telegram como candidatos. Sem marca de dublagem no nome = legendado (💬, nunca 🇧🇷). */
function tgCandidates(found: TgFound[]): (Candidate & { post: string })[] {
  return found.map(f => {
    const lang = detectLanguage(f.name, 'internacional');
    const resolution = detectResolution(f.name);
    return {
      title: f.name, hash: telegramClaimHash(f.post), magnet: '', source: 'telegram', origin: 'internacional' as const, post: f.post,
      audioPt: lang.audioPt, subPt: !lang.audioPt, pack: false, ...(f.size ? { sizeBytes: f.size } : {}), ...(resolution ? { resolution } : {}),
    };
  });
}

/** id do Stremio -> lista de streams. `origin` é o endereço pelo qual o cliente chegou (para montar o /play). */
export async function handleStream(type: string, rawId: string, deps: Deps, origin = deps.publicUrl) {
  return { streams: (await runStream(type, rawId, deps, origin)).streams };
}

/** O fluxo do /stream, devolvendo também o relatório que vira a linha do log (o painel mostra os dois). */
export async function runStream(type: string, rawId: string, deps: Deps, origin = deps.publicUrl): Promise<{ streams: Stream[]; report: StreamReport }> {
  const t0 = Date.now();
  const elapsed = () => Date.now() - t0;
  const id = parseId(rawId);
  const base = { sources: [], releases: 0, candidates: 0, complete: true, fromCache: false, items: [] };
  if (!id) return { streams: [], report: { id: rawId, meta: { ms: 0 }, ...base, empty: 'id inválido (use tt…, tt…:temporada:episódio ou kitsu:…:episódio)', totalMs: elapsed(), log: '' } };
  const label = `${id.kind === 'kitsu' ? 'kitsu:' : ''}${id.id}${'season' in id && id.season !== undefined ? `:${id.season}` : ''}${id.episode !== undefined ? `:${id.episode}` : ''}`;
  const stop = (meta: StreamReport['meta'], empty: string, log: string) => {
    deps.onLog?.(log);
    return { streams: [], report: { id: label, meta, ...base, empty, totalMs: elapsed(), log } };
  };

  let query: Query | undefined;
  try {
    query = await (deps.resolve ?? resolveQuery)(type, id, AbortSignal.timeout(META_MS));
  } catch (error) {
    const why = describeFailure(error);
    return stop({ ms: elapsed(), error: why }, `metadados falharam (${why}): sem título, nada buscado`,
      `${label} -> 0 streams: metadados:${why} ${elapsed()}ms (sem título, nada buscado)`);
  }
  if (!query) {
    return stop({ ms: elapsed(), error: 'SEM_TITULO' }, 'metadados sem título para este id: nada buscado',
      `${label} -> 0 streams: metadados:SEM_TITULO ${elapsed()}ms (sem título, nada buscado)`);
  }
  const metaMs = elapsed();
  if (query.ptMissing || query.asImdb?.ptMissing) completeWithPt(type, id, label, query, deps);

  const useTorbox = deps.torbox && origin;
  const searchBudget = TOTAL_MS - metaMs - MARGIN_MS - (useTorbox ? CHECK_RESERVE_MS : 0);
  // Frente AW: Telegram em paralelo com as fontes, no mesmo prazo. Sem TorBox não há como tocar: fica de fora.
  const tgT0 = Date.now();
  const tgJob = useTorbox && deps.tgFind
    ? deps.tgFind(query, AbortSignal.timeout(Math.max(1, searchBudget))).then(r => ({ ...r, ms: Date.now() - tgT0 }), (): { found: TgFound[]; error?: string; fromCache?: boolean; ms: number } => ({ found: [], error: 'ERRO', ms: Date.now() - tgT0 }))
    : undefined;
  const result = await deps.search(query, { deadlineMs: Math.max(0, searchBudget) });
  const tg = tgJob ? await tgJob : undefined;
  const ranked = rankAll(result.releases, query);
  const where = result.reports.map(r => `${r.id}:${r.ok ? r.count : r.error} ${r.ms}ms`).join(' ');
  const anyOk = result.reports.some(r => r.ok);
  const why = anyOk ? '' : result.busy ? ' sem resposta: LOTADO (fila de buscas cheia)' : result.complete ? ' sem resposta: todas as fontes falharam' : ' sem resposta: nenhuma fonte respondeu no prazo';

  const checkBudget = Math.max(1, Math.min(CHECK_MS, TOTAL_MS - elapsed() - MARGIN_MS));
  const tgCands = tg ? tgCandidates(tg.found) : [];
  const [marks, tgCached] = await Promise.all([
    useTorbox
      ? cacheMarks(deps.torbox!.client, ranked.slice(0, CHECK_WINDOW), query, checkBudget, !!deps.torbox!.prepare, deps.torbox!.prepareLimit, deps.torbox!.onAccount)
      : Promise.resolve<Marks>({ marks: new Map(), ms: 0 }),
    // SÓ LEITURA: o TorBox já baixou este post (de qualquer conta)? ⚡ na lista; senão "abrir manda baixar".
    tgCands.length ? deps.torbox!.client.webCached(tgCands.map(c => webHashOf(c.post)), { signal: AbortSignal.timeout(checkBudget) }).catch(() => new Set<string>()) : Promise.resolve(new Set<string>()),
  ]);
  // Frente W: marca antes do corte (⚡ não some), ⏳/⚠️ no fim, versões repetidas agrupadas. Com TorBox, só a janela
  // marcada entra (o que ficou fora dela não tem marca e subiria acima do ⏳).
  // Frente AW: os do Telegram entram logo depois do último com áudio PT (acima dos legendados de torrent).
  const window = useTorbox ? ranked.slice(0, CHECK_WINDOW) : ranked;
  const cut = window.filter(c => c.audioPt).length;
  const candidates = finalize([...window.slice(0, cut), ...tgCands.filter(c => c.audioPt), ...tgCands.filter(c => !c.audioPt), ...window.slice(cut)], marks.marks);
  const tgPost = new Map(tgCands.map(c => [c.hash, c.post]));
  const cachedCount = candidates.filter(c => marks.marks.get(c.hash) === 'cached').length;
  const torboxLog = !useTorbox ? ''
    : marks.error ? ` torbox:${marks.error} ${marks.ms}ms`
    : ` torbox:⚡${cachedCount} ${marks.ms}ms`;
  const tgLog = !tg ? '' : ` telegram:${tg.error ? `${tg.error}/` : ''}${tg.found.length}${tg.fromCache ? '(cache)' : ''} ${tg.ms}ms`;
  const log = `${query.title} ${query.season ?? ''}${query.episode !== undefined ? 'x' + query.episode : ''} -> ` +
    `${candidates.length}/${result.releases.length} ${result.complete ? 'completo' : 'parcial'}${result.fromCache ? ' (cache)' : ''} ` +
    `[metadados:${metaMs}ms ${where}]${why}${torboxLog}${tgLog} total ${elapsed()}ms`;
  deps.onLog?.(log);
  const streams = !useTorbox ? candidates.map(c => toStream(c)) : candidates.map(c => {
    const post = tgPost.get(c.hash);
    if (post) {
      const ready = tgCached.has(webHashOf(post));
      const claim: PlayClaim = { h: c.hash, k: query.type, t: post, ...(query.season !== undefined ? { s: query.season } : {}), ...(query.episode !== undefined ? { e: query.episode } : {}), x: true };
      return toStream(c, { url: `${origin}/play/${deps.torbox!.tokens.sign(claim)}`, ...(ready ? { cache: 'cached' as const } : { cache: 'uncached' as const, note: '⏳ Telegram: abrir manda o TorBox baixar (~1 min)' }) });
    }
    const cache = marks.marks.get(c.hash);
    const note = marks.notes?.get(c.hash);
    return toStream(c, { url: `${origin}/play/${deps.torbox!.tokens.sign(claimOf(c, query))}`, ...(cache ? { cache } : {}), ...(note ? { note } : {}) });
  });
  const ptUsed = query.type === 'anime' ? query.asImdb?.altTitles : query.altTitles;
  const empty = candidates.length ? undefined
    : why ? why.trim()
    : !result.releases.length ? `nenhuma fonte achou release${result.complete ? '' : ' no prazo (o resto completa o cache em segundo plano)'}`
    : `${result.releases.length} releases, nenhum da obra/episódio certo com português`;
  return {
    streams,
    report: {
      id: label,
      query: { type: query.type, title: query.title, ...(ptUsed?.length ? { altTitles: ptUsed } : {}),
        ...(query.ptMissing || query.asImdb?.ptMissing ? { ptMissing: true as const } : {}), ...(query.type === 'anime' && !query.asImdb ? { semImdb: true as const } : {}), ...(query.year !== undefined ? { year: query.year } : {}), ...(query.season !== undefined ? { season: query.season } : {}), ...(query.episode !== undefined ? { episode: query.episode } : {}) },
      meta: { ms: metaMs }, sources: result.reports, releases: result.releases.length, candidates: candidates.length,
      complete: result.complete, fromCache: result.fromCache, ...(result.pending?.length ? { pending: result.pending } : {}),
      ...(useTorbox ? { torbox: { ms: marks.ms, cached: cachedCount, ...(marks.error ? { error: marks.error } : {}) } } : {}),
      ...(empty ? { empty } : {}), totalMs: elapsed(), log,
      items: candidates.map(c => ({
        hash: c.hash, source: c.source, title: c.title, ...(c.detail ? { detail: c.detail } : {}),
        ...(c.resolution ? { resolution: c.resolution } : {}), ...(c.sizeBytes !== undefined ? { sizeBytes: c.sizeBytes } : {}),
        ...(c.seeders !== undefined ? { seeders: c.seeders } : {}), audioPt: c.audioPt, subPt: c.subPt, ptFromPage: !!c.ptFromPage, pack: c.pack,
        ...(marks.marks.get(c.hash) ? { cache: marks.marks.get(c.hash)! } : {}),
      })),
    },
  };
}
