import { TorBoxError, type AccountTorrent, type TorBox } from './torbox.js';

/** Uma linha de `atlas-preparados.local.json`: o que o PRÓPRIO addon mandou baixar (ATLAS_PREPARE). */
export interface PreparedEntry {
  hash: string; torrentId?: number; at: string;
  /** 👤 14/11 (frente AB): 1ª vez que o addon VIU o item parado sem seeders. Voltou a andar = some. */
  stalledSince?: string;
  /** Última vez que o addon o viu parado. Sem olhar por mais de 2 h, a contagem recomeça (não prova "contínuo"). */
  stalledSeen?: string;
}

/** 👤 14/11 (frente AA): só item do registro, parado sem seeders há mais de 24 h. Pronto fica. Automático. */
const STALLED_DELETE_MS = 24 * 3600_000;
const STALLED = /stalled|no seeds|no peers/i;
/** Intervalo máximo entre duas olhadas para a contagem continuar. */
const GAP_MS = 2 * 3600_000;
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
 * Recebe a conta já lida (mylist) e apaga o que é do addon e o addon VIU parado sem parar por mais de 24 h.
 * Item que não está no registro (do usuário) nunca é tocado. Falha não lança: só rótulo no log.
 */
export function createCleanup(o: Options): (account: AccountTorrent[]) => Promise<void> {
  const now = o.now ?? Date.now;
  let last = -Infinity;
  let running = false;
  const memory = new Map<string, { since: string; seen: string }>();
  return async function cleanup(account) {
    if (running || now() - last < EVERY_MS) return;
    running = true; last = now();
    try {
      let entries: PreparedEntry[];
      try { entries = o.read(); } catch { return; }
      const gone = new Set<PreparedEntry>();
      let changed = false;
      const iso = new Date(now()).toISOString();
      // Recuo seguro: se o registro não grava, a contagem fica em memória (reinício do addon recomeça, nunca apaga antes).
      for (const t of account) {
        const mine = entries.filter(e => matches(e, t));
        if (!mine.length) continue;
        const stalled = !t.ready && !!t.state && STALLED.test(t.state);
        if (!stalled) {
          for (const e of mine) if (e.stalledSince || e.stalledSeen) { delete e.stalledSince; delete e.stalledSeen; changed = true; }
          mine.forEach(e => memory.delete(e.hash));
          continue;
        }
        let oldest = Infinity;
        for (const e of mine) {
          const m = memory.get(e.hash);
          const s0 = e.stalledSince ?? m?.since;
          const seen = Date.parse(e.stalledSeen ?? m?.seen ?? '');
          e.stalledSince = s0 && now() - seen <= GAP_MS ? s0 : iso;
          e.stalledSeen = iso; changed = true;
          memory.set(e.hash, { since: e.stalledSince, seen: iso });
          oldest = Math.min(oldest, Date.parse(e.stalledSince));
        }
        if (now() - oldest <= STALLED_DELETE_MS) continue;
        try {
          await o.torbox.remove(t.id);
          mine.forEach(e => { gone.add(e); memory.delete(e.hash); });
          o.onLog?.(`limpeza ${t.hash.slice(0, 8)} -> apagado (visto parado sem seeders há ${Math.floor((now() - oldest) / 3600_000)} h)`);
        } catch (error) {
          o.onLog?.(`limpeza ${t.hash.slice(0, 8)} -> erro ${error instanceof TorBoxError ? error.reason : 'interno'}`);
        }
      }
      if (gone.size || changed) { try { o.write(entries.filter(e => !gone.has(e))); } catch { /* registro é ajuda; a memória segura */ } }
    } finally { running = false; }
  };
}
