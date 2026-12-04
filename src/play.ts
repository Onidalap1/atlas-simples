import { pickFile, type Want } from './episode-file.js';
import { createHash } from 'node:crypto';
import { TorBox, TorBoxError, findInAccount, type AccountFile, type AccountTorrent, type CachedEntry, type WebItem } from './torbox.js';
import { telegramLink, type PlayClaim, type Tokens } from './tokens.js';

export interface PlayRedirect { status: 302; location: string }
/** Vídeos curtos de aviso em `avisos/` (12 s: o Nuvio não salva progresso de vídeo de até 2 min). */
export type Notice = 'baixando' | 'procurando' | 'sem-seeders' | 'fila-cheia' | 'fora-do-cache' | 'sem-episodio';
export const NOTICES: readonly Notice[] = ['baixando', 'procurando', 'sem-seeders', 'fila-cheia', 'fora-do-cache', 'sem-episodio'];
export interface PlayFailure { status: number; message: string; retryAfterS?: number; notice?: Notice }
export type PlayOutcome = PlayRedirect | PlayFailure;

interface Options {
  torbox: TorBox;
  tokens: Tokens;
  /** ATLAS_PREPARE=1: deixa baixar na conta o que NÃO está em cache. Sem isso, nada é baixado. */
  prepare?: boolean;
  /** Frente Y: no máximo N downloads fora do cache ativos na conta ao mesmo tempo (padrão 2). Cheio = 503 sem adicionar. */
  prepareLimit?: number;
  /** Frente Y: avisa o que o addon mandou baixar (hash + id), para a limpeza que só o usuário aprova. Nunca apaga nada. */
  onPrepared?: (entry: { hash: string; torrentId?: number; at: number }) => void;
  /** Frente AA: a conta já lida no ramo do ATLAS_PREPARE, para a limpeza (não espera). */
  onAccount?: (account: AccountTorrent[]) => void;
  onLog?: (line: string) => void;
  now?: () => number;
  /** Frente AW: quanto o GET espera o TorBox baixar do Telegram antes de responder 503 (padrão 25 s). */
  webWaitMs?: number;
  /** Intervalo entre releituras do web download (padrão 3 s). Testes passam 0. */
  webPollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Frente AW: TorBox recusou o pedido (limite de 100 links/dia do hoster, 👤 sem contador próprio): para de pedir por 1 h. */
const WEB_REFUSED_MS = 3600_000;
const VIDEO = /\.(mp4|mkv|m4v|mov|webm|avi|ts)$/i;
export const webHashOf = (post: string) => createHash('md5').update(telegramLink(post)).digest('hex');
/** O vídeo do post: o maior arquivo de vídeo (um post do Telegram tem um arquivo só). */
export function webVideo(files: AccountFile[]): AccountFile | undefined {
  const videos = files.filter(f => VIDEO.test(f.name));
  return (videos.length ? videos : files).reduce<AccountFile | undefined>((a, f) => (!a || (f.size ?? 0) > (a.size ?? 0) ? f : a), undefined);
}

const LINK_TTL_MS = 5 * 60_000;
/** Depois de mandar baixar um hash, não manda de novo por 6 h (a lista da conta pode vir velha). */
const ASKED_TTL_MS = 6 * 3600_000;
const STALLED = /stalled|no seeds|no peers/i;

/** Item na conta baixando de verdade (não pronto, não expirado): conta para o limite de ativos. */
// 👤 14/11: itens `incomplete` (sem arquivos, parados; não aparecem no site do TorBox) não contam.
const active = (t: AccountTorrent) => !t.ready && t.state !== 'expired' && t.state !== 'incomplete' && !(t.finished === true);
/** 👤 14/11: parado sem seeders há mais disto não ocupa lugar no limite (o addon nunca apaga nada da conta). */
const STALLED_FREE_MS = 30 * 60_000;
/** Conta para o limite de ativos: ativo e não parado sem seeders há mais de 30 min (sem data: conta, por segurança). */
export function countsInLimit(t: AccountTorrent, now: number): boolean {
  if (!active(t)) return false;
  return !(t.state && STALLED.test(t.state) && t.createdAtMs !== undefined && now - t.createdAtMs > STALLED_FREE_MS);
}

/** Aviso do 503 enquanto baixa: progresso e tempo quando o TorBox informa; Retry-After entre 30 s e 10 min. */
/** Medido em 14/11 (Ruptura): "stalled (no seeds)" por ~1 min logo após o pedido e depois baixou a ~4%/min. Antes disso, não é veredito. */
const STALL_GRACE_MS = 10 * 60_000;

export function preparingMessage(item?: AccountTorrent, queued = false, sinceAskMs?: number): PlayFailure {
  if (queued) return fail(503, '⏳ Na fila do TorBox (a conta já tem o máximo de downloads ativos). Volte em alguns minutos.', 300, 'fila-cheia');
  if (item?.state && STALLED.test(item.state))
    return sinceAskMs !== undefined && sinceAskMs < STALL_GRACE_MS
      ? fail(503, '⏳ O TorBox ainda procura quem compartilhe este torrent. Volte em alguns minutos.', 120, 'procurando')
      : fail(503, '⏳ O TorBox não acha quem compartilhe este torrent (sem seeders). Escolha outra fonte.', 600, 'sem-seeders');
  const pct = item?.progress !== undefined ? ` ${Math.floor(item.progress * 100)}%` : '';
  const eta = item?.etaS;
  const min = eta ? Math.max(1, Math.round(eta / 60)) : undefined;
  const when = min ? `volte em ~${min} min` : 'volte em alguns minutos';
  return fail(503, `⏳ Baixando no TorBox${pct} (preparando): ${when} e abra de novo.`, eta ? Math.min(600, Math.max(30, eta)) : 60, 'baixando');
}
const fail = (status: number, message: string, retryAfterS?: number, notice?: Notice): PlayFailure =>
  ({ status, message, ...(retryAfterS ? { retryAfterS } : {}), ...(notice ? { notice } : {}) });

const wantOf = (c: PlayClaim): Want =>
  ({ type: c.k, ...(c.s !== undefined ? { season: c.s } : {}), ...(c.e !== undefined ? { episode: c.e } : {}), exactRelease: !!c.x,
    ...(c.y !== undefined ? { year: c.y } : {}), ...(c.a !== undefined ? { absolute: c.a } : {}) });

/** O que o TorBox já tem para este token. SÓ LEITURA (mylist + checkcached): o /play e a checagem do painel partem daqui. */
type Look =
  | { step: 'account'; item: AccountTorrent; file?: AccountFile }
  | { step: 'cache'; files: CachedEntry['files']; file?: CachedEntry['files'][number]; expired: boolean }
  | { step: 'none'; expired: boolean };

async function look(torbox: TorBox, c: PlayClaim, want: Want): Promise<Look> {
  const found = findInAccount(await torbox.account(), c.h);
  // Expirado (arquivos já saíram do servidor): trata como ausente e adiciona de novo do cache.
  const expired = !!found && !found.ready && found.state === 'expired';
  if (found && !expired) {
    const file = found.ready ? pickFile(found.files, want) : undefined;
    return { step: 'account', item: found, ...(file ? { file } : {}) };
  }
  const hit = (await torbox.cached([c.h], { fresh: true })).get(c.h);
  if (!hit) return { step: 'none', expired };
  const file = pickFile(hit.files, want);
  return { step: 'cache', files: hit.files, ...(file ? { file } : {}), expired };
}

/**
 * Quem age é o /play (a busca só lê). Fluxo:
 * token válido → na conta e pronto? → senão checa o cache e a lista de arquivos → confirma o episódio
 * → só então adiciona (e só se estiver em cache, salvo ATLAS_PREPARE=1) → pede o link do arquivo → 302.
 */
export function createPlay(o: Options): (token: string) => Promise<PlayOutcome> {
  const now = o.now ?? Date.now;
  const done = new Map<string, { until: number; out: PlayRedirect }>();
  const running = new Map<string, Promise<PlayOutcome>>();
  const asked = new Map<string, number>();
  const limit = Math.max(1, o.prepareLimit ?? 2);
  const webAsked = new Map<string, { id?: number; at: number }>();
  let webRefusedUntil = 0;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));

  /**
   * Frente AW: post do Telegram pelo TorBox (webdl). Na conta e pronto → link. Senão pede UM download (lembrado 6 h)
   * e espera até `webWaitMs` relendo o item (o `mylist` vem velho; o `checkcached` diz quando já terminou).
   */
  async function resolveWeb(c: PlayClaim): Promise<PlayOutcome> {
    const post = c.t!;
    const md5 = webHashOf(post);
    const deadline = now() + (o.webWaitMs ?? 25_000);
    const pollMs = o.webPollMs ?? 3000;
    const link = telegramLink(post);
    const find = async () => (await o.torbox.webAccount()).find(w => w.hash === md5 || w.url === link);
    let item: WebItem | undefined = await find();
    const asked = webAsked.get(md5);
    const askedRecently = !!asked && now() - asked.at < ASKED_TTL_MS;
    if (!item && asked?.id !== undefined && askedRecently) item = await o.torbox.webItem(asked.id);
    // Já pedido nas últimas 6 h e não achado (sem id, ou o mylist ainda não mostra): não pede de novo — gastaria 1 dos
    // 100/dia e um "operation-rejected" por duplicado viraria "limite" e travaria 1 h (revisão AW, item 3). Só espera.
    if (!item && askedRecently) log(c, 'telegram: já pedido, esperando');
    else if (!item) {
      if (webRefusedUntil > now()) { log(c, 'telegram: recusado antes, sem pedir'); return webRefused(); }
      let added: { id?: number };
      try { added = await o.torbox.webAdd(link); }
      catch (error) {
        if (error instanceof TorBoxError && error.reason === 'operation-rejected') { webRefusedUntil = now() + WEB_REFUSED_MS; log(c, 'telegram: TorBox recusou o pedido'); return webRefused(); }
        throw error;
      }
      if (webAsked.size >= 500) webAsked.delete(webAsked.keys().next().value!);
      webAsked.set(md5, { ...(added.id !== undefined ? { id: added.id } : {}), at: now() });
      log(c, 'telegram: pedido ao TorBox');
      item = added.id !== undefined ? await o.torbox.webItem(added.id) : await find();
    }
    while (!item?.ready && now() < deadline) {
      if (item?.state && /error|fail/i.test(item.state)) { log(c, `telegram: erro no TorBox (${item.state})`); return fail(502, 'O TorBox não conseguiu baixar este vídeo do Telegram. Escolha outra fonte.'); }
      // O checkcached responde certo; o item pode vir velho por alguns segundos: relê logo quando o cache já tem.
      const cached = (await o.torbox.webCached([md5])).has(md5);
      await sleep(cached ? Math.min(pollMs, 1000) : pollMs);
      const id = item?.id ?? webAsked.get(md5)?.id;
      item = (id !== undefined ? await o.torbox.webItem(id) : undefined) ?? await find();
    }
    if (!item?.ready) {
      log(c, `telegram: baixando (estado=${item?.state ?? '?'})`);
      return fail(503, '⏳ O TorBox está baixando este vídeo do Telegram (cerca de 1 min). Volte e abra de novo.', 60, 'baixando');
    }
    const file = webVideo(item.files);
    if (!file) { log(c, 'telegram: sem arquivo'); return fail(404, 'O TorBox baixou o post, mas não achei o vídeo nele.'); }
    const location = await o.torbox.webLink(item.id, file.id);
    log(c, 'telegram: ok');
    return { status: 302, location };
  }
  const webRefused = () => fail(503, 'O TorBox recusou baixar do Telegram agora (pode ser o limite de 100 links por dia). Tente mais tarde.', 3600);

  async function resolve(c: PlayClaim): Promise<PlayOutcome> {
    if (c.t) return resolveWeb(c);
    const want = wantOf(c);
    const episodeName = c.e !== undefined ? `${c.s !== undefined ? 'S' + String(c.s).padStart(2, '0') : ''}E${String(c.e).padStart(2, '0')}` : 'filme';
    const missing = fail(404, `O episódio ${episodeName} não está neste pacote do TorBox. Escolha outra fonte.`, undefined, 'sem-episodio');
    const notCached = fail(503, 'Este torrent ainda não está no cache do TorBox, então nada foi baixado. Escolha uma fonte com ⚡.', undefined, 'fora-do-cache');
    const full = fail(503, `⏳ Já há ${limit} downloads fora do cache na sua conta TorBox. Espere um terminar ou escolha uma fonte com ⚡.`, 300, 'fila-cheia');

    const seen = await look(o.torbox, c, want);
    let item = seen.step === 'account' ? seen.item : undefined;
    if (!item) {
      if (seen.step === 'cache') { if (!seen.file) { log(c, 'sem episódio'); return missing; } }
      else if (!o.prepare) { log(c, 'sem cache'); return notCached; }
      else {
        // Fora do cache com ATLAS_PREPARE: um add por hash (lembrado 6 h) e no máximo `limit` ativos na conta.
        const at = asked.get(c.h);
        if (at !== undefined && now() - at < ASKED_TTL_MS) { log(c, 'preparando (já pedido)'); return preparingMessage(); }
        const all = await o.torbox.account();
        o.onAccount?.(all);
        const list = all.filter(t => countsInLimit(t, now()));
        const busy = list.length;
        if (busy >= limit) {
          // Só rótulos seguros (estado/flags), nunca nome: para ver o que a conta tem "ativo".
          const kinds = new Map<string, number>();
          for (const t of list) { const k = `${t.state ?? '?'}/p=${t.present ?? '?'}/f=${t.finished ?? '?'}`; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
          log(c, `fila cheia (${busy}: ${[...kinds].map(([k, n]) => `${k}×${n}`).join(', ')})`);
          return full;
        }
      }
      let added: { torrentId?: number; queued?: boolean };
      try { added = await o.torbox.add(c.h, !o.prepare); }
      catch (error) { if (error instanceof TorBoxError && error.reason === 'not-cached') { log(c, 'sem cache'); return notCached; } throw error; }
      if (seen.step === 'none') {
        if (asked.size >= 500) asked.delete(asked.keys().next().value!);
        asked.set(c.h, now());
        o.onPrepared?.({ hash: c.h, ...(added.torrentId !== undefined ? { torrentId: added.torrentId } : {}), at: now() });
        log(c, added.queued ? 'baixar: na fila do TorBox' : 'baixar: pedido');
        if (added.queued) return preparingMessage(undefined, true);
      }
      // A lista inteira pode vir velha logo depois do add (medido na conta real); o item pelo id vem atualizado.
      item = (added.torrentId !== undefined ? await o.torbox.item(added.torrentId) : undefined) ?? findInAccount(await o.torbox.account(), c.h);
    }
    if (!item?.ready) {
      // Só estado seguro: nada de nome de arquivo, URL ou chave. Ajuda a ver por que um item "em cache" não ficou pronto.
      log(c, `preparando (conta=${item ? 'sim' : 'nao'}${item ? ` estado=${item.state ?? '?'} finished=${item.finished ?? '?'} present=${item.present ?? '?'}` : ''})`);
      const at = asked.get(c.h);
      return preparingMessage(item, false, at !== undefined ? now() - at : undefined);
    }
    const file = pickFile(item.files, want);
    if (!file) { log(c, 'sem episódio'); return missing; }
    const location = await o.torbox.link(item.id, file.id);
    log(c, 'ok');
    return { status: 302, location };
  }

  function log(c: PlayClaim, what: string) {
    o.onLog?.(`play ${c.t ? 'tg:' : ''}${c.h.slice(0, 8)} ${c.k}${c.e !== undefined ? ` ${c.s ?? ''}x${c.e}` : ''} -> ${what}`);
  }

  function describe(error: unknown, c: PlayClaim): PlayFailure {
    if (!(error instanceof TorBoxError)) { log(c, 'erro interno'); return fail(500, 'Erro interno no addon.'); }
    log(c, `erro ${error.reason}`);
    switch (error.reason) {
      case 'rate-limited': {
        const s = Math.max(1, Math.ceil(((error.retryAt ?? now()) - now()) / 1000));
        return fail(503, `O TorBox limitou as requisições. Tente de novo em ${s} s.`, s);
      }
      case 'access-denied': return fail(502, 'O TorBox recusou a chave. Gere o link de novo na página do addon com a chave certa do TorBox.');
      case 'service-unavailable': return fail(502, 'O TorBox está com problemas. Tente de novo em instantes.');
      case 'communication-failed': return fail(502, 'Não consegui falar com o TorBox. Confira a conexão e tente de novo.');
      case 'not-cached': return fail(503, 'Este torrent não está no cache do TorBox.', undefined, 'fora-do-cache');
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
    // Tudo que muda o arquivo escolhido (wantOf) entra na chave: numa coleção, o ano decide o filme (frente Z).
    const key = [c.h, c.k, c.s, c.e, c.x ? 1 : 0, c.y, c.a].join(':');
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

/** Resultado da checagem do painel: o que o GET /play faria, sem fazer. Só nomes, tamanhos e rótulos. */
export interface PlayCheck {
  token: 'ok' | 'invalid' | 'expired';
  claim?: { hash: string; type: PlayClaim['k']; season?: number; episode?: number; exactRelease: boolean };
  /** absent = fora da conta (ou expirado nela); preparing = na conta, ainda sem os arquivos; ready = pronto. */
  account?: 'absent' | 'expired' | 'preparing' | 'ready';
  /** Só consultado quando o item não está na conta (como no /play). */
  cached?: boolean;
  /** O arquivo do episódio dentro do torrent: só o nome e o tamanho. */
  file?: { name: string; size?: number };
  /** Episódio não achado (404): os arquivos do torrent (nome e tamanho, até 300), para ver por que o nome não foi reconhecido. */
  files?: { name: string; size?: number }[];
  /** O status que o GET responderia agora (302 = tocaria). */
  wouldStatus?: number;
  says: string;
  /** Rótulo do erro do TorBox (rate-limited, access-denied…), nunca a mensagem. */
  error?: string;
}

/**
 * Checagem do /play para o painel: SÓ LEITURA. Confere o token e usa o mesmo `look` do /play
 * (mylist + checkcached), mas nunca chama createtorrent nem requestdl e nunca devolve link.
 */
export function createPlayCheck(o: Pick<Options, 'torbox' | 'tokens' | 'prepare'>): (token: string) => Promise<PlayCheck> {
  return async function check(token) {
    const v = o.tokens.verify(token);
    if (!v.ok) return v.reason === 'expired'
      ? { token: 'expired', wouldStatus: 410, says: 'Token vencido (vale 6 h): busque de novo.' }
      : { token: 'invalid', wouldStatus: 403, says: 'Token inválido (não foi assinado por este addon).' };
    const c = v.claim;
    const out: PlayCheck = {
      token: 'ok', says: '',
      claim: { hash: c.h, type: c.k, ...(c.s !== undefined ? { season: c.s } : {}), ...(c.e !== undefined ? { episode: c.e } : {}), exactRelease: !!c.x },
    };
    const one = (f: { name: string; size?: number }) => ({ name: f.name, ...(f.size !== undefined ? { size: f.size } : {}) });
    if (c.t) {
      // Frente AW: só leitura (mylist + checkcached do webdl); nunca pede download nem link.
      try {
        const md5 = webHashOf(c.t);
        const item = (await o.torbox.webAccount()).find(w => w.hash === md5 || w.url === telegramLink(c.t!));
        if (item?.ready) { const f = webVideo(item.files); return { ...out, account: 'ready', ...(f ? { file: one(f) } : {}), wouldStatus: f ? 302 : 404, says: 'Telegram: já na conta do TorBox; o GET tocaria (302).' }; }
        if (item) return { ...out, account: 'preparing', wouldStatus: 503, says: 'Telegram: na conta, o TorBox ainda está baixando.' };
        const cached = (await o.torbox.webCached([md5])).has(md5);
        return { ...out, account: 'absent', cached, wouldStatus: 302, says: `Telegram: fora da conta${cached ? ' (em cache no TorBox)' : ''}; o GET pediria o download (gasta 1 dos 100/dia) e esperaria até ~25 s.` };
      } catch (error) {
        const reason = error instanceof TorBoxError ? error.reason : 'erro-interno';
        return { ...out, error: reason, says: `O TorBox falhou na checagem (${reason}).` };
      }
    }
    const fileOf = (f?: { name: string; size?: number }) => (f ? { file: one(f) } : {});
    const filesOf = (fs: { name: string; size?: number }[]) => ({ files: fs.slice(0, 300).map(one) });
    try {
      const seen = await look(o.torbox, c, wantOf(c));
      if (seen.step === 'account') {
        if (!seen.item.ready) return { ...out, account: 'preparing', wouldStatus: 503, says: 'Na conta, mas o TorBox ainda está preparando: o GET responderia 503.' };
        return seen.file
          ? { ...out, account: 'ready', ...fileOf(seen.file), wouldStatus: 302, says: 'Já na conta e pronto: o GET tocaria este arquivo (302).' }
          : { ...out, account: 'ready', ...filesOf(seen.item.files), wouldStatus: 404, says: 'Na conta, mas o episódio não está nos arquivos: o GET responderia 404.' };
      }
      const account = seen.expired ? 'expired' : 'absent';
      if (seen.step === 'none') {
        return o.prepare
          ? { ...out, account, cached: false, says: 'Fora do cache: com ATLAS_PREPARE=1 o GET mandaria baixar na conta (e responderia 503 até ficar pronto).', wouldStatus: 503 }
          : { ...out, account, cached: false, wouldStatus: 503, says: 'Fora do cache do TorBox: o GET responderia 503 e não baixaria nada.' };
      }
      return seen.file
        ? { ...out, account, cached: true, ...fileOf(seen.file), wouldStatus: 302, says: 'Em cache, fora da conta: o GET adicionaria do cache e tocaria este arquivo.' }
        : { ...out, account, cached: true, ...filesOf(seen.files), wouldStatus: 404, says: 'Em cache, mas o episódio não está neste pacote: o GET responderia 404 sem adicionar.' };
    } catch (error) {
      const reason = error instanceof TorBoxError ? error.reason : 'erro-interno';
      return { ...out, error: reason, says: `O TorBox falhou na checagem (${reason}).` };
    }
  };
}
