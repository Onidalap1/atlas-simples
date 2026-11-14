import { TorBoxError, type AccountTorrent, type TorBox } from './torbox.js';

/** Uma linha de `atlas-preparados.local.json`: o que o PRÓPRIO addon mandou baixar (ATLAS_PREPARE). */
export interface PreparedEntry { hash: string; torrentId?: number; at: string }

/** 👤 14/11 (frente AA): só item do registro, parado sem seeders há mais de 24 h. Pronto fica. Automático. */
const STALLED_DELETE_MS = 24 * 3600_000;
const STALLED = /stalled|no seeds|no peers/i;
/** Sem timer: confere quando alguém já leu a conta, no máximo a cada 10 min. */
const EVERY_MS = 10 * 60_000;

interface Options {
  torbox: TorBox;
  read: () => PreparedEntry[];
  write: (entries: PreparedEntry[]) => void;
  onLog?: (line: string) => void;
  now?: () => number;
}

const matches = (e: PreparedEntry, t: AccountTorrent) =>
  (e.hash === t.hash || t.alternatives.includes(e.hash)) && (e.torrentId === undefined || e.torrentId === t.id);

/**
 * Recebe a conta já lida (mylist) e apaga o que é do addon e está parado há mais de 24 h.
 * Item que não está no registro (do usuário) nunca é tocado. Falha não lança: só rótulo no log.
 */
export function createCleanup(o: Options): (account: AccountTorrent[]) => Promise<void> {
  const now = o.now ?? Date.now;
  let last = -Infinity;
  let running = false;
  return async function cleanup(account) {
    if (running || now() - last < EVERY_MS) return;
    running = true; last = now();
    try {
      let entries: PreparedEntry[];
      try { entries = o.read(); } catch { return; }
      const gone = new Set<PreparedEntry>();
      for (const t of account) {
        if (t.ready || !t.state || !STALLED.test(t.state) || t.createdAtMs === undefined || now() - t.createdAtMs <= STALLED_DELETE_MS) continue;
        const mine = entries.filter(e => matches(e, t));
        if (!mine.length) continue;
        try {
          await o.torbox.remove(t.id);
          mine.forEach(e => gone.add(e));
          o.onLog?.(`limpeza ${t.hash.slice(0, 8)} -> apagado (parado sem seeders há ${Math.floor((now() - t.createdAtMs) / 3600_000)} h)`);
        } catch (error) {
          o.onLog?.(`limpeza ${t.hash.slice(0, 8)} -> erro ${error instanceof TorBoxError ? error.reason : 'interno'}`);
        }
      }
      if (gone.size) { try { o.write(entries.filter(e => !gone.has(e))); } catch { /* registro é ajuda */ } }
    } finally { running = false; }
  };
}
