import { pickFile, type Want } from './episode-file.js';
import { TorBox, TorBoxError, findInAccount } from './torbox.js';
import type { PlayClaim, Tokens } from './tokens.js';

export interface PlayRedirect { status: 302; location: string }
export interface PlayFailure { status: number; message: string; retryAfterS?: number }
export type PlayOutcome = PlayRedirect | PlayFailure;

interface Options {
  torbox: TorBox;
  tokens: Tokens;
  /** ATLAS_PREPARE=1: deixa baixar na conta o que NÃO está em cache. Sem isso, nada é baixado. */
  prepare?: boolean;
  onLog?: (line: string) => void;
  now?: () => number;
}

const LINK_TTL_MS = 5 * 60_000;
const fail = (status: number, message: string, retryAfterS?: number): PlayFailure => ({ status, message, ...(retryAfterS ? { retryAfterS } : {}) });

/**
 * Quem age é o /play (a busca só lê). Fluxo:
 * token válido → na conta e pronto? → senão checa o cache e a lista de arquivos → confirma o episódio
 * → só então adiciona (e só se estiver em cache, salvo ATLAS_PREPARE=1) → pede o link do arquivo → 302.
 */
export function createPlay(o: Options): (token: string) => Promise<PlayOutcome> {
  const now = o.now ?? Date.now;
  const done = new Map<string, { until: number; out: PlayRedirect }>();
  const running = new Map<string, Promise<PlayOutcome>>();

  async function resolve(c: PlayClaim): Promise<PlayOutcome> {
    const want: Want = { type: c.k, ...(c.s !== undefined ? { season: c.s } : {}), ...(c.e !== undefined ? { episode: c.e } : {}), exactRelease: !!c.x };
    const episodeName = c.e !== undefined ? `${c.s !== undefined ? 'S' + String(c.s).padStart(2, '0') : ''}E${String(c.e).padStart(2, '0')}` : 'filme';
    const missing = fail(404, `O episódio ${episodeName} não está neste pacote do TorBox. Escolha outra fonte.`);
    const notCached = fail(503, 'Este torrent ainda não está no cache do TorBox, então nada foi baixado. Escolha uma fonte com ⚡ ou ligue ATLAS_PREPARE=1 para preparar na sua conta.');
    const preparing = fail(503, 'O TorBox ainda está preparando este torrent. Tente de novo em alguns minutos.', 60);

    let item = findInAccount(await o.torbox.account(), c.h);
    // Expirado (arquivos já saíram do servidor): trata como ausente e adiciona de novo do cache.
    if (item && !item.ready && item.state === 'expired') item = undefined;
    if (!item) {
      const hit = (await o.torbox.cached([c.h], { fresh: true })).get(c.h);
      if (hit) { if (!pickFile(hit.files, want)) { log(c, 'sem episódio'); return missing; } }
      else if (!o.prepare) { log(c, 'sem cache'); return notCached; }
      let added: { torrentId?: number };
      try { added = await o.torbox.add(c.h, !o.prepare); }
      catch (error) { if (error instanceof TorBoxError && error.reason === 'not-cached') { log(c, 'sem cache'); return notCached; } throw error; }
      // A lista inteira pode vir velha logo depois do add (medido na conta real); o item pelo id vem atualizado.
      item = (added.torrentId !== undefined ? await o.torbox.item(added.torrentId) : undefined) ?? findInAccount(await o.torbox.account(), c.h);
    }
    if (!item?.ready) {
      // Só estado seguro: nada de nome de arquivo, URL ou chave. Ajuda a ver por que um item "em cache" não ficou pronto.
      log(c, `preparando (conta=${item ? 'sim' : 'nao'}${item ? ` estado=${item.state ?? '?'} finished=${item.finished ?? '?'} present=${item.present ?? '?'}` : ''})`);
      return preparing;
    }
    const file = pickFile(item.files, want);
    if (!file) { log(c, 'sem episódio'); return missing; }
    const location = await o.torbox.link(item.id, file.id);
    log(c, 'ok');
    return { status: 302, location };
  }

  function log(c: PlayClaim, what: string) {
    o.onLog?.(`play ${c.h.slice(0, 8)} ${c.k}${c.e !== undefined ? ` ${c.s ?? ''}x${c.e}` : ''} -> ${what}`);
  }

  function describe(error: unknown, c: PlayClaim): PlayFailure {
    if (!(error instanceof TorBoxError)) { log(c, 'erro interno'); return fail(500, 'Erro interno no addon.'); }
    log(c, `erro ${error.reason}`);
    switch (error.reason) {
      case 'rate-limited': {
        const s = Math.max(1, Math.ceil(((error.retryAt ?? now()) - now()) / 1000));
        return fail(503, `O TorBox limitou as requisições. Tente de novo em ${s} s.`, s);
      }
      case 'access-denied': return fail(502, 'O TorBox recusou a chave. Confira TORBOX_API_KEY e as permissões da conta.');
      case 'service-unavailable': return fail(502, 'O TorBox está com problemas. Tente de novo em instantes.');
      case 'communication-failed': return fail(502, 'Não consegui falar com o TorBox. Confira a conexão e tente de novo.');
      case 'not-cached': return fail(503, 'Este torrent não está no cache do TorBox.');
      default: return fail(502, 'O TorBox recusou a operação ou respondeu algo inesperado. Tente de novo; se repetir, confira a conta.');
    }
  }

  return async function play(token: string): Promise<PlayOutcome> {
    const v = o.tokens.verify(token);
    if (!v.ok) {
      return v.reason === 'expired'
        ? fail(410, 'Este link expirou. Abra o episódio de novo no seu aplicativo.')
        : fail(403, 'Link inválido. Abra o episódio de novo no seu aplicativo.');
    }
    const c = v.claim;
    const key = [c.h, c.k, c.s, c.e].join(':');
    const hit = done.get(key);
    if (hit && hit.until > now()) return hit.out;
    const current = running.get(key);
    if (current) return current;
    const job = resolve(c)
      .then(out => {
        if (out.status === 302) {
          if (done.size >= 200) done.delete(done.keys().next().value!);
          done.set(key, { until: now() + LINK_TTL_MS, out: out as PlayRedirect });
        }
        return out;
      })
      .catch(error => describe(error, c))
      .finally(() => running.delete(key));
    running.set(key, job);
    return job;
  };
}
