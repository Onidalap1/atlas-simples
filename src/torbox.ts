/**
 * Cliente mínimo do TorBox. A chave entra só no construtor (quem lê o ambiente é o cli.ts)
 * e só sai em dois lugares: o cabeçalho Authorization e o `token=` do requestdl, que a API exige.
 * Nenhuma mensagem de erro leva URL, corpo da resposta ou chave.
 */
const API = 'https://api.torbox.app/v1/api';
const TIMEOUT_MS = 8000;
const DEFAULT_PAUSE_MS = 30_000;
const MAX_PAUSE_MS = 10 * 60_000;

export type TorBoxReason =
  | 'access-denied' | 'rate-limited' | 'service-unavailable' | 'communication-failed'
  | 'invalid-response' | 'operation-rejected' | 'not-cached';

export class TorBoxError extends Error {
  constructor(message: string, readonly reason: TorBoxReason, readonly status?: number, readonly retryAt?: number) { super(message); }
}

export interface CachedEntry { files: { name: string; size?: number }[] }
export interface AccountFile { id: number; name: string; size?: number; zipped?: boolean }
/** `state`/`finished`/`present` existem só para diagnóstico seguro no log; a regra de "pronto" (`ready`) não depende de `state`. */
export interface AccountTorrent {
  id: number; hash: string;
  /** Outros hashes que o TorBox junta neste item (vem da conta real). */
  alternatives: string[];
  /** Pronto = os arquivos estão no servidor (`download_present`). Item expirado vem com finished=true e present=false. */
  ready: boolean;
  files: AccountFile[]; state?: string; finished?: boolean; present?: boolean;
  /** Só para o aviso de "baixando" (frente Y): progresso 0–1, segundos que faltam e seeders, quando o TorBox informa. */
  progress?: number; etaS?: number; seeds?: number;
  /** Quando o item entrou na conta (`created_at`): parado sem seeders há muito tempo sai do limite de ativos. */
  createdAtMs?: number;
}

/** Item da conta no formato real (conferido em 12/11/2026). Inválido = undefined. */
function toAccountTorrent(t: unknown): AccountTorrent | undefined {
  if (!obj(t) || !Number.isSafeInteger(t.id) || typeof t.hash !== 'string') return undefined;
  const files = (Array.isArray(t.files) ? t.files : []).filter(obj).flatMap(f =>
    Number.isSafeInteger(f.id) && Number(f.id) >= 0
      ? [{ id: f.id as number, name: String(f.name ?? f.short_name ?? ''), ...(typeof f.size === 'number' ? { size: f.size } : {}), ...(f.zipped ? { zipped: true } : {}) }]
      : []);
  const alternatives = (Array.isArray(t.alternative_hashes) ? t.alternative_hashes : [])
    .map(h => String(h).toLowerCase()).filter(h => HASH.test(h));
  return {
    id: t.id as number, hash: t.hash.toLowerCase(), alternatives, ready: t.download_present === true, files,
    ...(typeof t.download_state === 'string' && /^[A-Za-z0-9 ()_.-]{1,40}$/.test(t.download_state) ? { state: t.download_state } : {}),
    ...(typeof t.download_finished === 'boolean' ? { finished: t.download_finished } : {}),
    ...(typeof t.download_present === 'boolean' ? { present: t.download_present } : {}),
    ...(typeof t.progress === 'number' && t.progress >= 0 && t.progress <= 1 ? { progress: t.progress } : {}),
    ...(typeof t.eta === 'number' && t.eta > 0 && t.eta < 30 * 86400 ? { etaS: Math.round(t.eta) } : {}),
    ...(Number.isSafeInteger(t.seeds) && Number(t.seeds) >= 0 ? { seeds: t.seeds as number } : {}),
    ...(typeof t.created_at === 'string' && Number.isFinite(Date.parse(t.created_at)) ? { createdAtMs: Date.parse(t.created_at) } : {}),
  };
}

/** O item da conta que corresponde ao hash (inclui alternative_hashes). Prefere um pronto. */
export function findInAccount(list: AccountTorrent[], hash: string): AccountTorrent | undefined {
  const all = list.filter(t => t.hash === hash || t.alternatives.includes(hash));
  return all.find(t => t.ready) ?? all[0];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const HASH = /^[a-f0-9]{40}$/;
const MD5 = /^[a-f0-9]{32}$/;

/** Web download da conta (frente AW). `ready` = há arquivo e o TorBox diz que terminou/está presente. */
export interface WebItem { id: number; hash: string; ready: boolean; files: AccountFile[]; state?: string; /** link pedido, se o TorBox informar */ url?: string }

function toWebItem(raw: unknown): WebItem | undefined {
  if (!obj(raw) || !Number.isSafeInteger(raw.id)) return undefined;
  const t: Obj = typeof raw.hash === 'string' ? raw : { ...raw, hash: '' };
  const files = (Array.isArray(t.files) ? t.files : []).filter(obj).flatMap(f =>
    Number.isSafeInteger(f.id) && Number(f.id) >= 0
      ? [{ id: f.id as number, name: String(f.short_name ?? f.name ?? ''), ...(typeof f.size === 'number' ? { size: f.size } : {}) }]
      : []);
  const state = typeof t.download_state === 'string' && /^[A-Za-z0-9 ()_.-]{1,40}$/.test(t.download_state) ? t.download_state : undefined;
  // Visto na conta real (frente AT): leitura velha diz "downloading 0%" com tudo falso e `files` vazio. Sem arquivo, nunca pronto.
  const done = t.download_present === true || t.download_finished === true || t.cached === true || /complet|cached|upload/i.test(state ?? '');
  const url = [t.original_url, t.url, t.link].find((u): u is string => typeof u === 'string' && /^https:\/\/t\.me\//.test(u));
  return { id: t.id as number, hash: String(t.hash).toLowerCase(), ready: done && files.length > 0, files, ...(state ? { state } : {}), ...(url ? { url } : {}) };
}

/** Retry-After em segundos ou data HTTP; inválido ou zero vira 30 s. */
function pauseMs(header: string | null, now: number): number {
  if (header && /^\d+$/.test(header.trim()) && +header > 0) return Math.min(+header * 1000, MAX_PAUSE_MS);
  const date = header ? Date.parse(header) : NaN;
  if (Number.isFinite(date) && date > now) return Math.min(date - now, MAX_PAUSE_MS);
  return DEFAULT_PAUSE_MS;
}

export class TorBox {
  private pausedUntil = 0;
  private seen = new Map<string, { until: number; entry: CachedEntry | null }>();
  private webSeen = new Map<string, { ok: boolean; until: number }>();

  constructor(private readonly key: string, private readonly fetcher: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  private async request(path: string, init: { method?: string; body?: URLSearchParams | string; json?: boolean; signal?: AbortSignal } = {}): Promise<unknown> {
    if (this.pausedUntil > this.now()) throw this.limited(this.pausedUntil);
    try {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const res = await this.fetcher(`${API}${path}`, {
        method: init.method ?? 'GET',
        signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
        headers: { Authorization: `Bearer ${this.key}`, ...(init.body ? { 'Content-Type': init.json ? 'application/json' : 'application/x-www-form-urlencoded' } : {}) },
        ...(init.body ? { body: init.body } : {}),
      });
      if (res.status === 401 || res.status === 403) throw new TorBoxError('O TorBox recusou a chave.', 'access-denied', res.status);
      if (res.status === 429) {
        const until = this.now() + pauseMs(res.headers.get('retry-after'), this.now());
        this.pausedUntil = Math.max(this.pausedUntil, until);
        void res.body?.cancel().catch(() => {});
        throw this.limited(this.pausedUntil);
      }
      if (res.status >= 500) throw new TorBoxError('O TorBox está com falha no serviço.', 'service-unavailable', res.status);
      if (!res.ok) throw new TorBoxError('O TorBox recusou a operação.', 'operation-rejected', res.status);
      let value: unknown;
      try { value = await res.json(); } catch { throw new TorBoxError('Resposta do TorBox ilegível.', 'invalid-response'); }
      if (!obj(value)) throw new TorBoxError('Resposta do TorBox ilegível.', 'invalid-response');
      if (value.success === false || value.error) throw new TorBoxError('O TorBox recusou a operação.', 'operation-rejected');
      return value.data;
    } catch (error) {
      if (error instanceof TorBoxError) throw error;
      throw new TorBoxError('Não foi possível falar com o TorBox.', 'communication-failed');
    }
  }

  private limited(until: number) {
    return new TorBoxError('O TorBox limitou as requisições.', 'rate-limited', 429, until);
  }

  /** SÓ LEITURA: quais hashes o TorBox já tem em cache, com a lista de arquivos de cada um. */
  async cached(hashes: string[], opts: { signal?: AbortSignal; fresh?: boolean } = {}): Promise<Map<string, CachedEntry>> {
    const unique = [...new Set(hashes.map(h => h.toLowerCase()).filter(h => HASH.test(h)))].slice(0, 80);
    const out = new Map<string, CachedEntry>();
    const missing: string[] = [];
    for (const hash of unique) {
      const hit = this.seen.get(hash);
      if (!opts.fresh && hit && hit.until > this.now()) { if (hit.entry) out.set(hash, hit.entry); }
      else missing.push(hash);
    }
    if (!missing.length) return out;
    const data = await this.request('/torrents/checkcached?format=list&list_files=true', {
      method: 'POST', json: true, body: JSON.stringify({ hashes: missing }), ...(opts.signal ? { signal: opts.signal } : {}),
    });
    if (!Array.isArray(data) || data.some(v => !obj(v) || typeof v.hash !== 'string' || !Array.isArray(v.files)))
      throw new TorBoxError('Resposta do TorBox ilegível.', 'invalid-response');
    const byHash = new Map(data.filter(obj).map(v => [String(v.hash).toLowerCase(), v]));
    for (const hash of missing) {
      const record = byHash.get(hash);
      const entry: CachedEntry | null = record
        ? { files: (record.files as unknown[]).filter(obj).map(f => ({ name: String(f.name ?? ''), ...(typeof f.size === 'number' ? { size: f.size } : {}) })) }
        : null;
      if (this.seen.size >= 500) this.seen.delete(this.seen.keys().next().value!);
      this.seen.set(hash, { until: this.now() + (entry ? 60_000 : 20_000), entry });
      if (entry) out.set(hash, entry);
    }
    return out;
  }

  /**
   * SÓ LEITURA: torrents da conta. Medido em 12/11/2026: `bypass_cache=true` devolveu a lista VELHA
   * (sem o item recém-criado por 20 s+); `bypass_cache=1` e a consulta por id vieram atualizadas.
   */
  async account(opts: { signal?: AbortSignal } = {}): Promise<AccountTorrent[]> {
    const data = await this.request('/torrents/mylist?bypass_cache=1', opts.signal ? { signal: opts.signal } : {});
    if (!Array.isArray(data)) throw new TorBoxError('Resposta do TorBox ilegível.', 'invalid-response');
    return data.flatMap(t => toAccountTorrent(t) ?? []);
  }

  /** SÓ LEITURA: um torrent da conta pelo id (sai atualizado logo depois do add). Não achou = undefined. */
  async item(id: number): Promise<AccountTorrent | undefined> {
    try {
      return toAccountTorrent(await this.request(`/torrents/mylist?id=${id}&bypass_cache=1`));
    } catch (error) {
      if (error instanceof TorBoxError && error.reason === 'operation-rejected') return undefined;
      throw error;
    }
  }

  /** APAGA da conta (frente AA, 👤 14/11). Só `cleanup.ts` chama, e só para item do registro do próprio addon. */
  async remove(id: number): Promise<void> {
    await this.request('/torrents/controltorrent', { method: 'POST', json: true, body: JSON.stringify({ torrent_id: id, operation: 'delete' }) });
  }

  /** ESCREVE na conta. `onlyIfCached` faz o próprio TorBox recusar (409) o que não está em cache. Devolve o id criado (ou o já existente). */
  async add(hash: string, onlyIfCached: boolean): Promise<{ torrentId?: number; queued?: boolean }> {
    const form = new URLSearchParams({ magnet: `magnet:?xt=urn:btih:${hash}`, ...(onlyIfCached ? { add_only_if_cached: 'true' } : {}) });
    try {
      const data = await this.request('/torrents/createtorrent', { method: 'POST', body: form });
      const id = obj(data) ? data.torrent_id : undefined;
      if (Number.isSafeInteger(id) && Number(id) > 0) return { torrentId: id as number };
      // Plano com o limite de ativos cheio: o TorBox põe na fila e devolve `queued_id` em vez de `torrent_id`.
      return obj(data) && data.queued_id !== undefined ? { queued: true } : {};
    } catch (error) {
      if (error instanceof TorBoxError && error.status === 409) throw new TorBoxError('Fora do cache do TorBox.', 'not-cached', 409);
      throw error;
    }
  }

  // ---- Web downloads (frente AW: posts públicos do Telegram, hoster "Telegram" do TorBox) ----
  // Medido na frente AT (04/12): o `hash` de um web download é o md5 do link; `checkcached` acha o que o TorBox já
  // baixou (de qualquer conta) e responde certo; o `mylist?id=` pode vir VELHO logo depois ("downloading 0%").

  /**
   * SÓ LEITURA: quais links (md5) o TorBox já tem prontos. Um pedido por hash (são poucos): a resposta medida na
   * frente AT trouxe nome e tamanho, sem garantia do campo `hash`; com um hash só, lista não vazia = achado.
   */
  async webCached(hashes: string[], opts: { signal?: AbortSignal; cache?: boolean } = {}): Promise<Set<string>> {
    const unique = [...new Set(hashes.map(h => h.toLowerCase()).filter(h => MD5.test(h)))].slice(0, 8);
    const out = new Set<string>();
    // Com `cache` (a lista): lembra a resposta (achado 10 min, não achado 1 min) para não repetir os pedidos a cada
    // abertura e arriscar 429 (revisão AW, item 10). O /play relê sem cache.
    const t = this.now();
    const ask = unique.filter(hash => {
      const c = opts.cache ? this.webSeen.get(hash) : undefined;
      if (c && c.until > t) { if (c.ok) out.add(hash); return false; }
      return true;
    });
    await Promise.all(ask.map(async hash => {
      const q = new URLSearchParams({ hash, format: 'list' });
      const data = await this.request(`/webdl/checkcached?${q}`, opts.signal ? { signal: opts.signal } : {});
      const items = Array.isArray(data) ? data : obj(data) ? Object.values(data) : [];
      const ok = items.some(v => obj(v) && (typeof v.hash !== 'string' || v.hash.toLowerCase() === hash));
      if (ok) out.add(hash);
      if (this.webSeen.size >= 500) this.webSeen.delete(this.webSeen.keys().next().value!);
      this.webSeen.set(hash, { ok, until: this.now() + (ok ? 10 * 60_000 : 60_000) });
    }));
    return out;
  }

  /** SÓ LEITURA: os web downloads da conta. */
  async webAccount(opts: { signal?: AbortSignal } = {}): Promise<WebItem[]> {
    const data = await this.request('/webdl/mylist?bypass_cache=true', opts.signal ? { signal: opts.signal } : {});
    if (!Array.isArray(data)) throw new TorBoxError('Resposta do TorBox ilegível.', 'invalid-response');
    return data.flatMap(t => toWebItem(t) ?? []);
  }

  /** SÓ LEITURA: um web download pelo id. Não achou = undefined. */
  async webItem(id: number): Promise<WebItem | undefined> {
    try {
      return toWebItem(await this.request(`/webdl/mylist?id=${id}&bypass_cache=true`));
    } catch (error) {
      if (error instanceof TorBoxError && error.reason === 'operation-rejected') return undefined;
      throw error;
    }
  }

  /** ESCREVE na conta: pede ao TorBox que baixe o link (gasta 1 dos 100 links/dia do hoster). Devolve o id. */
  async webAdd(link: string): Promise<{ id?: number }> {
    const data = await this.request('/webdl/createwebdownload', { method: 'POST', body: new URLSearchParams({ link }) });
    const id = obj(data) ? (data.webdownload_id ?? data.id) : undefined;
    return Number.isSafeInteger(id) && Number(id) > 0 ? { id: id as number } : {};
  }

  /** Link http do arquivo de um web download. */
  async webLink(webId: number, fileId: number): Promise<string> {
    const q = new URLSearchParams({ token: this.key, web_id: String(webId), file_id: String(fileId), redirect: 'false' });
    const url = await this.request(`/webdl/requestdl?${q}`);
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new TorBoxError('O TorBox não devolveu um link válido.', 'invalid-response');
    return url;
  }

  /** Link http do arquivo (vale por algumas horas). */
  async link(torrentId: number, fileId: number): Promise<string> {
    const q = new URLSearchParams({ token: this.key, torrent_id: String(torrentId), file_id: String(fileId), zip_link: 'false' });
    const url = await this.request(`/torrents/requestdl?${q}`);
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new TorBoxError('O TorBox não devolveu um link válido.', 'invalid-response');
    return url;
  }
}
