import type { Query, Release, Source } from './types.js';
import { describeFailure } from './failure.js';

export interface SourceReport { id: string; ok: boolean; count: number; ms: number; error?: string }
/** `pending`: fontes que ainda não tinham respondido no prazo (seguem em segundo plano). */
/** `busy`: fila cheia (frente AM); resposta vazia na hora, nada foi buscado nem cacheado. */
export interface SearchResult { releases: Release[]; reports: SourceReport[]; complete: boolean; fromCache: boolean; pending?: string[]; busy?: true }
interface Options { sources: Source[]; deadlineMs?: number; sourceTimeoutMs?: number; ttlMs?: number; maxParallel?: number; maxQueue?: number; maxCache?: number; now?: () => number }
interface Job { ids: string[]; releases: Release[]; reports: SourceReport[]; done: Promise<void>; finished: boolean }

/**
 * Na partida (sem bloquear o listen): cada fonte que sabe se aquecer prepara DNS/conexão.
 * Log só com rótulo e tempo (`aquecimento: comando 812ms` ou `aquecimento: comando:DNS_ERROR`); nunca lança.
 */
export async function warmSources(sources: Source[], log: (line: string) => void, opts: { timeoutMs?: number; now?: () => number } = {}): Promise<void> {
  const now = opts.now ?? Date.now;
  await Promise.all(sources.map(async source => {
    if (!source.warm) return;
    const t0 = now();
    try {
      await source.warm(AbortSignal.timeout(opts.timeoutMs ?? 8000));
      log(`aquecimento: ${source.id} ${now() - t0}ms`);
    } catch (error) {
      log(`aquecimento: ${source.id}:${describeFailure(error)}`);
    }
  }));
}

/**
 * Um único caminho: dispara todas as fontes juntas e responde no prazo total.
 * O que ainda estiver rodando continua em segundo plano e vai para o cache,
 * então a próxima consulta já sai completa.
 */
export function createSearch(options: Options) {
  const { sources } = options;
  const deadlineMs = options.deadlineMs ?? 8000;
  const sourceTimeoutMs = options.sourceTimeoutMs ?? 15000;
  const ttlMs = options.ttlMs ?? 10 * 60 * 1000;
  const now = options.now ?? Date.now;
  // Limite de buscas NOVAS ao mesmo tempo (cada uma dispara todas as fontes, ~10 conexões). Uso pessoal:
  // 1 usuário faz 1–2 por vez (o Nuvio pede série + legenda); 4 deixa folga e protege de várias telas/clientes.
  // Pedidos iguais já se juntam em `running`; a espera pela vaga conta dentro do prazo de 8 s.
  const maxParallel = options.maxParallel ?? 4;
  // Frente AM (link aberto): fila curta. Lotada = resposta vazia na hora, sem esperar os 8 s nem guardar pedido.
  const maxQueue = options.maxQueue ?? 8;
  const maxCache = options.maxCache ?? 150;
  let active = 0;
  const waiting: (() => void)[] = [];
  const acquire = () => active < maxParallel ? (active++, Promise.resolve()) : new Promise<void>(r => waiting.push(r));
  const release = () => { const next = waiting.shift(); if (next) next(); else active--; };
  const cache = new Map<string, { until: number; releases: Release[]; reports: SourceReport[] }>();
  const running = new Map<string, Job>();

  // O título PT entra na chave: o vazio buscado só pelo inglês (TMDB lento) não responde pela consulta com ele.
  const pt = (q?: Query) => (q?.altTitles ?? []).join('|');
  // Os apelidos também (frente T: o romaji do anime pelo IMDb pode chegar só na 2ª consulta).
  const al = (q?: Query) => (q?.aliases ?? []).join('|');
  const keyOf = (q: Query) => `${q.id}:${q.season ?? ''}:${q.episode ?? ''}:${pt(q)}:${pt(q.asImdb)}:${al(q)}`;
  const ptMissing = (q: Query) => !!(q.ptMissing || q.asImdb?.ptMissing);

  function start(q: Query, key: string): Job {
    const chosen = sources.flatMap(s => {
      if (!s.types || s.types.includes(q.type)) return [{ s, sq: q }];
      // Anime numa fonte brasileira: só pela consulta IMDb que o Kitsu informa (temporada certa); sem ela, fora.
      return q.type === 'anime' && s.animeViaImdb && q.asImdb ? [{ s, sq: q.asImdb }] : [];
    });
    const job: Job = { ids: chosen.map(c => c.s.id), releases: [], reports: [], finished: false, done: Promise.resolve() };
    job.done = acquire().then(() => Promise.all(chosen.map(async ({ s: source, sq }) => {
      const t0 = now();
      try {
        const found = await source.search(sq, AbortSignal.timeout(sourceTimeoutMs));
        const via = sq !== q ? { via: 'imdb' as const } : {};
        job.releases.push(...found.map(r => ({ ...r, origin: r.origin ?? source.origin ?? 'internacional', ...via })));
        job.reports.push({ id: source.id, ok: true, count: found.length, ms: now() - t0 });
      } catch (error) {
        job.reports.push({ id: source.id, ok: false, count: 0, ms: now() - t0, error: describeFailure(error) });
      }
    }))).finally(release).then(() => {
      job.finished = true;
      // Só guarda se alguma fonte respondeu: falha geral não vira "vazio" no cache.
      if (job.reports.some(r => r.ok)) {
        cache.delete(key);
        if (cache.size >= maxCache) cache.delete(cache.keys().next().value!);
        const anything = job.releases.length > 0;
        // Fonte em TIMEOUT: o resultado está incompleto; fica só 30 s, como o vazio (frente Z).
        const timedOut = job.reports.some(r => r.error === 'TIMEOUT');
        cache.set(key, { until: now() + (anything && !timedOut && !ptMissing(q) ? ttlMs : 30_000), releases: job.releases, reports: job.reports });
      }
      running.delete(key);
    });
    running.set(key, job);
    return job;
  }

  /** `deadlineMs` da chamada só encurta o prazo (o handler passa o que sobra dos 8 s). */
  return async function search(q: Query, opts: { deadlineMs?: number } = {}): Promise<SearchResult> {
    const key = keyOf(q);
    const hit = cache.get(key);
    if (hit && hit.until > now()) { cache.delete(key); cache.set(key, hit); return { releases: hit.releases, reports: hit.reports, complete: true, fromCache: true }; }
    if (hit) cache.delete(key); // vencido: libera a memória já
    let job = running.get(key);
    if (!job) {
      if (active >= maxParallel && waiting.length >= maxQueue) return { releases: [], reports: [], complete: false, fromCache: false, busy: true };
      job = start(q, key);
    }
    let timer: NodeJS.Timeout | undefined;
    const wait = Math.max(0, Math.min(deadlineMs, opts.deadlineMs ?? deadlineMs));
    const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, wait); });
    await Promise.race([job.done, deadline]);
    const j = job;
    clearTimeout(timer);
    const pending = j.finished ? [] : j.ids.filter(id => !j.reports.some(r => r.id === id));
    return { releases: [...job.releases], reports: [...job.reports], complete: job.finished, fromCache: false, ...(pending.length ? { pending } : {}) };
  };
}
