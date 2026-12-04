import { vi } from 'vitest';
import { createHash } from 'node:crypto';

/** TorBox de mentira: nenhuma rede, nenhuma chave real. Guarda as chamadas para os testes olharem. */
export const FAKE_KEY = 'chave-falsa-do-teste';
export interface FakeFile { name: string; size: number }
export interface FakeState {
  /** hash -> arquivos do torrent que o TorBox já tem em cache. */
  cached: Map<string, FakeFile[]>;
  /** torrents já na conta (mylist). */
  account: { id: number; hash: string; download_present: boolean; download_finished: boolean; download_state?: string; alternative_hashes?: string[]; progress?: number; eta?: number; seeds?: number; created_at?: string; files: { id: number; name: string; short_name?: string; size: number }[] }[];
  /**
   * Formato real medido em 12/11/2026: `mylist?bypass_cache=true` devolveu a lista VELHA (sem o item recém-criado)
   * por 20 s+, enquanto `mylist?id=<torrent_id>` já trazia o item pronto. Com isso ligado, a lista inteira congela
   * no estado de quando o teste começou e só a consulta por id vê o que foi adicionado.
   */
  staleList?: boolean;
  /** createtorrent fora do cache cai na fila do TorBox (responde `queued_id`, sem `torrent_id`). */
  queueUncached?: boolean;
  /** força uma resposta de erro em qualquer rota (ex.: 429). */
  fail?: (path: string) => Response | undefined;
  /** Frente AW: web downloads (Telegram). */
  web?: FakeWeb;
}

/**
 * Frente AW: webdl como medido na frente AT. `readyAfter` = quantas leituras do item ainda vêm VELHAS
 * ("downloading", sem arquivos) depois do pedido; o `checkcached` já diz pronto `cachedAfter` leituras antes.
 */
export interface FakeWeb {
  /** md5 do link -> já baixado pelo TorBox (qualquer conta). */
  cached: Set<string>;
  items: { id: number; hash: string; link: string; download_state: string; download_present: boolean; download_finished: boolean; files: { id: number; name: string; short_name?: string; size: number }[]; reads: number }[];
  readyAfter?: number;
  /** createwebdownload recusado (ex.: limite de 100/dia). */
  refuse?: boolean;
  /** Frente AW2: createwebdownload sem `webdownload_id` e `mylist` (lista) sem o item: o addon não acha o pedido. */
  lost?: boolean;
}
export const newWeb = (): FakeWeb => ({ cached: new Set(), items: [] });

export const newState = (): FakeState => ({ cached: new Map(), account: [] });
export const files = (...names: string[]): FakeFile[] => names.map((name, i) => ({ name, size: 1_000_000 + i }));

export function fakeTorbox(state: FakeState) {
  let nextId = 100;
  let frozen: FakeState['account'] | undefined = state.staleList ? structuredClone(state.account) : undefined;
  const api = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/v1/api', '');
    const forced = state.fail?.(path);
    if (forced) return forced;
    const ok = (data: unknown) => Response.json({ success: true, data });
    if (path === '/torrents/checkcached') {
      const hashes: string[] = JSON.parse(String(init?.body)).hashes;
      return ok(hashes.filter(h => state.cached.has(h)).map(h => ({ hash: h, name: 'x', size: 1, files: state.cached.get(h) })));
    }
    if (path === '/torrents/mylist') {
      const id = url.searchParams.get('id');
      if (id !== null) {
        const item = state.account.find(t => String(t.id) === id);
        return item ? ok(item) : Response.json({ success: false, error: 'NOT_FOUND' }, { status: 404 });
      }
      return ok(state.staleList ? (frozen ??= structuredClone(state.account)) : state.account);
    }
    if (path === '/torrents/createtorrent') {
      const form = new URLSearchParams(String(init?.body));
      const hash = /btih:([a-f0-9]{40})/i.exec(form.get('magnet') ?? '')![1]!.toLowerCase();
      const cached = state.cached.get(hash);
      if (form.get('add_only_if_cached') === 'true' && !cached) return Response.json({ success: false, error: 'DOWNLOAD_SERVER_ERROR' }, { status: 409 });
      if (!cached && state.queueUncached) return ok({ hash, queued_id: nextId++ });
      const id = nextId++;
      state.account.push({
        id, hash, download_present: !!cached, download_finished: !!cached, download_state: cached ? 'cached' : 'downloading',
        files: (cached ?? []).map((f, i) => ({ id: i, name: `Pack/${f.name}`, short_name: f.name, size: f.size })),
      });
      return ok({ hash, torrent_id: id, auth_id: 'auth-falso' });
    }
    if (path === '/torrents/controltorrent') {
      const body = JSON.parse(String(init?.body));
      const i = state.account.findIndex(t => t.id === body.torrent_id);
      if (body.operation !== 'delete' || i < 0) return Response.json({ success: false, error: 'NOT_FOUND' }, { status: 404 });
      state.account.splice(i, 1);
      return ok(null);
    }
    if (path.startsWith('/webdl/')) {
      const web = state.web ??= newWeb();
      const tick = (it: FakeWeb['items'][number]) => {
        it.reads++;
        if (it.download_state !== 'completed' && it.reads > (web.readyAfter ?? 0)) {
          Object.assign(it, { download_state: 'completed', download_present: true, download_finished: true, files: [{ id: 0, name: `x/${it.hash}.mp4`, short_name: 'TALED FANSUB - Never Give Up Ep 01.mp4', size: 241_404_520 }] });
          web.cached.add(it.hash);
        }
        const { reads: _r, link: _l, ...out } = it;
        return out;
      };
      if (path === '/webdl/checkcached') {
        const hashes = (url.searchParams.get('hash') ?? '').split(',');
        return ok(hashes.filter(h => web.cached.has(h)).map(h => ({ hash: h, name: 'video.mp4', size: 241_404_520 })));
      }
      if (path === '/webdl/createwebdownload') {
        if (web.refuse) return Response.json({ success: false, error: 'BAD_REQUEST', detail: 'limite diário' }, { status: 400 });
        const link = new URLSearchParams(String(init?.body)).get('link')!;
        const hash = createHash('md5').update(link).digest('hex');
        const id = nextId++;
        web.items.push({ id, hash, link, download_state: 'downloading', download_present: false, download_finished: false, files: [], reads: 0 });
        return ok(web.lost ? { hash, auth_id: 'auth-falso' } : { webdownload_id: id, hash, auth_id: 'auth-falso' });
      }
      if (path === '/webdl/mylist') {
        const id = url.searchParams.get('id');
        if (id !== null) { const it = web.items.find(t => String(t.id) === id); return it ? ok(tick(it)) : Response.json({ success: false, error: 'NOT_FOUND' }, { status: 404 }); }
        return ok(web.items.filter(() => !web.lost).map(it => { const { reads: _r, link: _l, ...out } = it; return out; })); // a lista inteira não avança o estado (pode vir velha)
      }
      if (path === '/webdl/requestdl') return ok(`https://cdn.fake.test/web/${url.searchParams.get('web_id')}/${url.searchParams.get('file_id')}`);
    }
    if (path === '/torrents/requestdl') {
      return ok(`https://store.fake.test/dl/${url.searchParams.get('torrent_id')}/${url.searchParams.get('file_id')}`);
    }
    throw new Error('rota inesperada no teste: ' + path);
  });
  const calls = () => api.mock.calls.map(([u, i]) => ({ path: new URL(String(u)).pathname.replace('/v1/api', ''), url: new URL(String(u)), init: i as RequestInit | undefined }));
  const callsTo = (path: string) => calls().filter(c => c.path === path);
  return { api: api as unknown as typeof fetch, mock: api, calls, callsTo };
}

export const HASH = 'ab'.repeat(20);
export const PACK = files('Breaking.Bad.S02E01.Dublado.mkv', 'Breaking.Bad.S02E02.Dublado.mkv', 'Breaking.Bad.S02E03.Dublado.mkv', 'Breaking.Bad.S02E04.Dublado.mkv');
