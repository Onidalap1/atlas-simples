/**
 * TorBox FALSO para a instância de teste (`npm run teste-nuvio`). Nenhuma rede, nenhuma conta, nenhuma chave.
 * Responde no formato da API real (o mesmo de `test/fake-torbox.ts`) para o `TorBox` do addon usar sem saber.
 *
 * - Em cache: só hashes que a busca devolveu, e só parte deles (decidido pelo hash: ~2 em cada 3).
 * - Arquivos: inventados a partir do release e do pedido (episódio único = 1 arquivo; pacote = S..E01..E24).
 * - requestdl: gera o vídeo local com o pedido escrito na tela e devolve o endereço dele na própria instância.
 */
import { episodeInName } from '../episode-file.js';
import type { PlayClaim } from '../tokens.js';
import type { Query, Release } from '../types.js';

export interface FakeFile { name: string; size: number }
interface Known { title: string; files: FakeFile[] }
interface Item { id: number; hash: string; files: (FakeFile & { id: number })[] }
/** O que vai escrito na tela do vídeo. */
export interface VideoRequest { title: string; claim?: PlayClaim; file: string; hash: string }

export interface FakeOptions {
  /** Gera (ou reaproveita) o vídeo e devolve o endereço http dele. */
  video: (req: VideoRequest) => Promise<string>;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clean = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\.(mkv|mp4|avi|m4v)$/i, '').replace(/\s+/g, ' ').trim().slice(0, 120);

/** ~2 em cada 3 hashes "em cache" (fixo por hash: o mesmo release dá sempre o mesmo ⚡). */
export const isCached = (hash: string) => parseInt(hash.slice(-2), 16) % 3 !== 0;

/** Arquivos inventados para o torrent, de um jeito que o `pickFile` real ache (ou não) o episódio. */
export function filesFor(release: Release, q: Query): FakeFile[] {
  const query = release.via === 'imdb' && q.asImdb ? q.asImdb : q;
  const title = clean(query.title) || 'Obra';
  if (query.type === 'movie' || query.episode === undefined) {
    return [
      { name: `${title}${query.year ? ` (${query.year})` : ''} [ATLAS TESTE].mp4`, size: 2_000_000_000 },
      { name: 'Sample/sample.mkv', size: 30_000_000 },
    ];
  }
  const label = release.detail ?? release.title;
  const mark = episodeInName(label, query.type === 'anime');
  if (mark && mark.from === mark.to) return [{ name: `${clean(label)}.mkv`, size: 900_000_000 }]; // release de um episódio só
  const season = query.season ?? q.asImdb?.season;
  const last = Math.max(24, (query.episode ?? 0) + 2);
  return Array.from({ length: last }, (_, i) => ({
    name: season !== undefined ? `${title}/${title} S${pad(season)}E${pad(i + 1)}.mkv` : `${title}/${title} - ${pad(i + 1)}.mkv`,
    size: 900_000_000 + i,
  }));
}

export function createFakeTorbox(o: FakeOptions) {
  const known = new Map<string, Known>();
  const account: Item[] = [];
  const claims = new Map<string, PlayClaim>();
  let nextId = 1;

  /** A busca devolveu este release: guarda o que o TorBox falso "sabe" dele. */
  function remember(release: Release, q: Query) {
    if (known.size >= 5000) known.delete(known.keys().next().value!);
    known.set(release.hash, { title: (release.via === 'imdb' && q.asImdb ? q.asImdb : q).title, files: filesFor(release, q) });
  }
  /** O /play conferiu este token: o vídeo mostra o pedido (temporada/episódio) que veio nele. */
  function claimed(c: PlayClaim) { claims.set(c.h, c); }

  const ok = (data: unknown) => Response.json({ success: true, data });
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.hostname !== 'api.torbox.app') throw new Error('o TorBox falso só atende api.torbox.app');
    const path = url.pathname.replace('/v1/api', '');
    if (path === '/torrents/checkcached') {
      const hashes: string[] = JSON.parse(String(init?.body ?? '{}')).hashes ?? [];
      return ok(hashes.flatMap(h => {
        const k = known.get(h);
        return k && isCached(h) ? [{ hash: h, name: k.title, size: 1, files: k.files }] : [];
      }));
    }
    if (path === '/torrents/mylist') {
      const view = (t: Item) => ({ id: t.id, hash: t.hash, download_present: true, download_finished: true, download_state: 'cached', files: t.files });
      const id = url.searchParams.get('id');
      if (id === null) return ok(account.map(view));
      const item = account.find(t => String(t.id) === id);
      return item ? ok(view(item)) : Response.json({ success: false, error: 'NOT_FOUND' }, { status: 404 });
    }
    if (path === '/torrents/createtorrent') {
      const form = new URLSearchParams(String(init?.body ?? ''));
      const hash = /btih:([a-f0-9]{40})/i.exec(form.get('magnet') ?? '')?.[1]?.toLowerCase();
      const k = hash && known.get(hash);
      if (!hash || !k || !isCached(hash)) return Response.json({ success: false, error: 'DOWNLOAD_SERVER_ERROR' }, { status: 409 });
      const existing = account.find(t => t.hash === hash);
      if (existing) return ok({ hash, torrent_id: existing.id });
      const item: Item = { id: nextId++, hash, files: k.files.map((f, i) => ({ ...f, id: i })) };
      account.push(item);
      return ok({ hash, torrent_id: item.id });
    }
    if (path === '/torrents/requestdl') {
      const item = account.find(t => String(t.id) === url.searchParams.get('torrent_id'));
      const file = item?.files.find(f => String(f.id) === url.searchParams.get('file_id'));
      if (!item || !file) return Response.json({ success: false, error: 'NOT_FOUND' }, { status: 404 });
      const claim = claims.get(item.hash);
      const link = await o.video({ title: known.get(item.hash)?.title ?? '?', file: file.name, hash: item.hash, ...(claim ? { claim } : {}) });
      return ok(link);
    }
    return Response.json({ success: false, error: 'ENDPOINT_NOT_FOUND' }, { status: 404 });
  };
  return { fetch: fetcher as typeof fetch, remember, claimed, account };
}
