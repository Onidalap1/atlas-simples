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
export interface AccountTorrent { id: number; hash: string; ready: boolean; files: AccountFile[]; state?: string; finished?: boolean; present?: boolean }

type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const HASH = /^[a-f0-9]{40}$/;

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

  /** SÓ LEITURA: torrents da conta. */
  async account(): Promise<AccountTorrent[]> {
    const data = await this.request('/torrents/mylist?bypass_cache=true');
    if (!Array.isArray(data)) throw new TorBoxError('Resposta do TorBox ilegível.', 'invalid-response');
    return data.filter(obj).flatMap(t => {
      if (!Number.isSafeInteger(t.id) || typeof t.hash !== 'string') return [];
      const files = (Array.isArray(t.files) ? t.files : []).filter(obj).flatMap(f =>
        Number.isSafeInteger(f.id) && Number(f.id) >= 0
          ? [{ id: f.id as number, name: String(f.name ?? f.short_name ?? ''), ...(typeof f.size === 'number' ? { size: f.size } : {}), ...(f.zipped ? { zipped: true } : {}) }]
          : []);
      return [{
        id: t.id as number, hash: t.hash.toLowerCase(), ready: t.download_finished === true || t.download_present === true, files,
        ...(typeof t.download_state === 'string' && /^[A-Za-z0-9 ()_.-]{1,40}$/.test(t.download_state) ? { state: t.download_state } : {}),
        ...(typeof t.download_finished === 'boolean' ? { finished: t.download_finished } : {}),
        ...(typeof t.download_present === 'boolean' ? { present: t.download_present } : {}),
      }];
    });
  }

  /** ESCREVE na conta. `onlyIfCached` faz o próprio TorBox recusar (409) o que não está em cache. */
  async add(hash: string, onlyIfCached: boolean): Promise<void> {
    const form = new URLSearchParams({ magnet: `magnet:?xt=urn:btih:${hash}`, ...(onlyIfCached ? { add_only_if_cached: 'true' } : {}) });
    try {
      await this.request('/torrents/createtorrent', { method: 'POST', body: form });
    } catch (error) {
      if (error instanceof TorBoxError && error.status === 409) throw new TorBoxError('Fora do cache do TorBox.', 'not-cached', 409);
      throw error;
    }
  }

  /** Link http do arquivo (vale por algumas horas). */
  async link(torrentId: number, fileId: number): Promise<string> {
    const q = new URLSearchParams({ token: this.key, torrent_id: String(torrentId), file_id: String(fileId), zip_link: 'false' });
    const url = await this.request(`/torrents/requestdl?${q}`);
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new TorBoxError('O TorBox não devolveu um link válido.', 'invalid-response');
    return url;
  }
}
