import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import { createAccounts, encodeConfig, parseConfig } from '../src/userconfig.js';
import { channelName, createSeal } from '../src/telegram-seal.js';
import { createTelegram, matchTelegram, searchTexts, TgError } from '../src/telegram.js';
import { createTelegramLogin } from '../src/telegram-login.js';
import { installLogScrub, scrubLog } from '../src/scrub.js';
import type { Query } from '../src/types.js';
import { fakeTorbox, newState, newWeb, type FakeState } from './fake-torbox.js';
import { API_HASH, API_ID, CHANNEL, CODE, NEVER_GIVE_UP, PASSWORD, PHONE, SESSION, fakeLogin, fakeTelegram } from './fake-telegram.js';

/**
 * Frente AW (👤 04/12): Telegram como fonte. Busca pela sessão do link (cifrada pelo servidor), vídeo pelo TorBox (webdl).
 * Tudo com Telegram e TorBox falsos: nenhuma conta real.
 */
const SECRET = 'c'.repeat(64);
const KEY = 'aaaaaaaa-1111-2222-3333-444444444444';
const creds = { apiId: API_ID, apiHash: API_HASH, session: SESSION, channels: [CHANNEL] };
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const LINK = `https://t.me/${CHANNEL}/9035`;
const NGU: Query = { type: 'series', id: 'tt30000000', title: 'Never Give Up', season: 1, episode: 1 };

describe('sessão cifrada no link (telegram-seal)', () => {
  const seal = createSeal(SECRET);
  it('ida e volta; o blob não mostra sessão nem api_hash; outro servidor ou link alterado não abre', () => {
    const blob = seal.seal(creds);
    expect(seal.open(blob)).toEqual(creds);
    const raw = Buffer.from(blob, 'base64url').toString('latin1');
    for (const s of [SESSION, API_HASH, CHANNEL, 'SESSAOFALSA']) { expect(blob).not.toContain(s); expect(raw).not.toContain(s); }
    expect(createSeal('d'.repeat(64)).open(blob)).toBeUndefined();
    const flip = blob.slice(0, 40) + (blob[40] === 'A' ? 'B' : 'A') + blob.slice(41);
    expect(seal.open(flip)).toBeUndefined();
    expect(seal.open('lixo')).toBeUndefined();
    expect(seal.seal(creds)).not.toBe(blob); // IV novo a cada vez
  });
  it('recusa credenciais inválidas', () => {
    expect(() => seal.seal({ ...creds, apiHash: 'x' })).toThrow();
    expect(() => seal.seal({ ...creds, channels: [] })).toThrow();
    expect(() => seal.seal({ ...creds, channels: ['a b'] })).toThrow();
  });
  it('nome do canal como a pessoa escreve', () => {
    expect(channelName('@VariadosReservaRaposa')).toBe(CHANNEL);
    expect(channelName('t.me/VariadosReservaRaposa')).toBe(CHANNEL);
    expect(channelName('https://t.me/VariadosReservaRaposa/9035')).toBe(CHANNEL);
    expect(channelName('a b')).toBeUndefined();
    expect(channelName('abc')).toBeUndefined();
  });
  it('config canônica com tg: só a ordem torbox, tg vale', () => {
    const blob = seal.seal(creds);
    const seg = encodeConfig({ torbox: KEY, tg: blob });
    expect(parseConfig(seg)).toEqual({ torbox: KEY, tg: blob });
    expect(parseConfig(Buffer.from(JSON.stringify({ tg: blob, torbox: KEY })).toString('base64url'))).toBeUndefined();
    expect(parseConfig(Buffer.from(JSON.stringify({ torbox: KEY, tg: 'a+b' })).toString('base64url'))).toBeUndefined();
    expect(parseConfig(Buffer.from(JSON.stringify({ torbox: KEY, tg: 5 })).toString('base64url'))).toBeUndefined();
  });
});

describe('casamento "<título> Ep NN"', () => {
  it('acha o episódio certo e recusa outra obra, outro episódio, faixa e temporada errada', () => {
    expect(matchTelegram('TALED FANSUB - Never Give Up Ep 01.mp4', NGU)).toBe(true);
    expect(matchTelegram('Never Give Up EP01 [1080p]', NGU)).toBe(true);
    expect(matchTelegram('Never Give Up - Episódio 1', NGU)).toBe(true);
    expect(matchTelegram('Never Give Up Ep 02', NGU)).toBe(false);
    expect(matchTelegram('Never Give Up Ep 10', NGU)).toBe(false);
    expect(matchTelegram('Never Give Up Ep 01-16 completo', NGU)).toBe(false);
    expect(matchTelegram('Never Give Up Ep 01 ao 16', NGU)).toBe(false);
    expect(matchTelegram('EP 01 - Her Private Life', NGU)).toBe(false);
    expect(matchTelegram('Never Give Up (2023) · 40 episódios', NGU)).toBe(false);
    expect(matchTelegram('Never Give Up S02E01', NGU)).toBe(false);
    expect(matchTelegram('Never Give Up 2ª Temporada Ep 01', NGU)).toBe(false);
    const s2 = { ...NGU, season: 2 };
    expect(matchTelegram('Never Give Up S02E01', s2)).toBe(true);
    expect(matchTelegram('Never Give Up 2ª Temporada Ep 01', s2)).toBe(true);
    expect(matchTelegram('Never Give Up Ep 01', s2)).toBe(false); // sem marca de temporada, só a 1ª
  });
  it('título de uma palavra e obra derivada não casam com outra obra (revisão AW, item 4)', () => {
    const dark: Query = { type: 'series', id: 'tt5753856', title: 'Dark', season: 1, episode: 1 };
    expect(matchTelegram('Dark Ep 01', dark)).toBe(true);
    expect(matchTelegram('Dark Matter Ep 01', dark)).toBe(false);
    expect(matchTelegram('O Lado Dark Ep 01', dark)).toBe(false);
    const op: Query = { type: 'series', id: 'tt11737520', title: 'One Piece', season: 1, episode: 1 };
    expect(matchTelegram('One Piece Ep 01', op)).toBe(true);
    expect(matchTelegram('LEGO One Piece Ep 01', op)).toBe(false);
    // Legenda sem o nome, arquivo com o nome: vale o arquivo.
    expect(matchTelegram('Ep 01 #legendado', NGU, 'TALED FANSUB - Never Give Up Ep 01.mp4')).toBe(true);
  });
  it('título PT também casa; filme precisa do ano (±1)', () => {
    expect(matchTelegram('Nunca Desista Ep 01', { ...NGU, altTitles: ['Nunca Desista'] })).toBe(true);
    const movie: Query = { type: 'movie', id: 'tt1', title: 'Hidden Love', year: 2023 };
    expect(matchTelegram('Hidden Love (2023) Filme.mp4', movie)).toBe(true);
    expect(matchTelegram('Hidden Love (2019).mp4', movie)).toBe(false);
    expect(matchTelegram('Hidden Love Ep 01 2023', movie)).toBe(false);
  });
  it('o que se pede ao Telegram', () => {
    expect(searchTexts(NGU)).toEqual(['Never Give Up Ep 01']);
    expect(searchTexts({ ...NGU, episode: 12, altTitles: ['Nunca Desista'] })).toEqual(['Never Give Up Ep 12', 'Nunca Desista Ep 12']);
    expect(searchTexts({ ...NGU, episode: undefined })).toEqual([]);
  });
});

describe('busca no Telegram (pool, cache, FloodWait)', () => {
  it('acha só o episódio pedido, guarda em cache e reaproveita a conexão', async () => {
    const tg = fakeTelegram({ [CHANNEL]: NEVER_GIVE_UP });
    const s = createTelegram({ connect: tg.connect });
    const r = await s.find(creds, NGU, AbortSignal.timeout(2000));
    expect(r.found).toEqual([{ post: `${CHANNEL}/9035`, name: 'TALED FANSUB - Never Give Up Ep 01.mp4', size: 241_404_520 }]);
    expect(tg.calls).toEqual([{ channel: CHANNEL, text: 'Never Give Up Ep 01', limit: 20 }]);
    const again = await s.find(creds, NGU, AbortSignal.timeout(2000));
    expect(again.fromCache).toBe(true);
    expect(tg.calls).toHaveLength(1);
    await s.find(creds, { ...NGU, episode: 2 }, AbortSignal.timeout(2000));
    expect(tg.state.connects).toBe(1);
  });
  it('canal que escreve diferente: busca o título e filtra aqui', async () => {
    const tg = fakeTelegram({ [CHANNEL]: [{ id: 7, text: 'Never Give Up • Episódio 1', fileName: 'ngu.mp4', size: 1, mime: 'video/mp4' }] });
    const r = await createTelegram({ connect: tg.connect }).find(creds, NGU, AbortSignal.timeout(2000));
    expect(r.found.map(f => f.post)).toEqual([`${CHANNEL}/7`]);
    expect(tg.calls.map(c => c.text)).toEqual(['Never Give Up Ep 01', 'Never Give Up']);
  });
  it('FloodWait pausa a conta sem esperar dentro do prazo; sessão encerrada não é tentada de novo', async () => {
    let flood = true;
    const tg = fakeTelegram({ [CHANNEL]: NEVER_GIVE_UP }, { fail: () => (flood ? new TgError('FLOOD_WAIT', 120) : undefined) });
    const lines: string[] = [];
    const s = createTelegram({ connect: tg.connect, onLog: l => lines.push(l) });
    expect((await s.find(creds, NGU, AbortSignal.timeout(2000))).error).toBe('FLOOD_WAIT');
    flood = false;
    const n = tg.calls.length;
    expect((await s.find(creds, NGU, AbortSignal.timeout(2000))).error).toBe('FLOOD_WAIT');
    expect(tg.calls.length).toBe(n); // pausada: nem perguntou
    expect(lines.every(l => l === 'telegram: FLOOD_WAIT')).toBe(true);

    const dead = fakeTelegram({ [CHANNEL]: NEVER_GIVE_UP });
    const s2 = createTelegram({ connect: dead.connect });
    const other = { ...creds, session: SESSION.replace('SESSAOFALSA', 'OUTRASESSAO') };
    expect((await s2.find(other, NGU, AbortSignal.timeout(2000))).error).toBe('AUTH_KEY_UNREGISTERED');
    expect((await s2.find(other, NGU, AbortSignal.timeout(2000))).error).toBe('SESSAO_ENCERRADA');
    expect(dead.state.connects).toBe(1);
  });
});

describe('servidor: link com Telegram + TorBox', () => {
  const closers: (() => void)[] = [];
  afterEach(() => { closers.splice(0).forEach(c => c()); vi.restoreAllMocks(); });

  async function boot(o: { state?: FakeState; posts?: Record<string, typeof NEVER_GIVE_UP>; webWaitMs?: number; login?: ReturnType<typeof fakeLogin>; tgHang?: boolean; releases?: { title: string; hash: string }[] } = {}) {
    const lines: string[] = [];
    const state = o.state ?? newState();
    const tb = fakeTorbox(state);
    const tokens = createTokens(SECRET);
    const accounts = createAccounts({ tokens, client: k => new TorBox(k, tb.api), onLog: l => lines.push(l), play: { webWaitMs: o.webWaitMs ?? 1000, webPollMs: 0, sleep: async () => {} } });
    const tg = fakeTelegram(o.posts ?? { [CHANNEL]: NEVER_GIVE_UP }, { hang: !!o.tgHang });
    const seal = createSeal(SECRET);
    const login = o.login ?? fakeLogin();
    const HASH = 'e'.repeat(40);
    const app = createApp({
      search: createSearch({ sources: [{ id: 'br', origin: 'brasileira', search: async () => o.releases ? o.releases.map(r => ({ ...r, magnet: `magnet:?xt=urn:btih:${r.hash}`, source: 'br' })) : [
        { title: 'Never Give Up S01E01 Dublado 1080p', hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 'br' },
        { title: 'Never Give Up S01E01 Legendado 720p', hash: 'f'.repeat(40), magnet: `magnet:?xt=urn:btih:${'f'.repeat(40)}`, source: 'br' },
      ] }] }),
      resolve: async () => NGU,
      accounts, onLog: l => lines.push(l),
      telegram: { seal, search: createTelegram({ connect: tg.connect, onLog: l => lines.push(l) }), login: createTelegramLogin({ connect: login.connect, seal, onLog: l => lines.push(l) }), qrSvg: async t => `<svg><text>${t}</text></svg>` },
    });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const get = (p: string, init: RequestInit = {}) => fetch(origin + p, { redirect: 'manual', ...init });
    const post = (p: string, body: unknown, type = 'application/json') => fetch(origin + p, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });
    const cfg = encodeConfig({ torbox: KEY, tg: seal.seal(creds) });
    const streams = async (prefix = `/${cfg}`) => ((await (await get(`${prefix}/stream/series/tt30000000:1:1.json`)).json()) as { streams: Record<string, any>[] }).streams;
    return { origin, get, post, streams, lines, tb, tg, state, cfg, seal, login };
  }
  const tgStreams = (ss: Record<string, any>[]) => ss.filter(s => String(s.title).includes('Telegram'));

  it('stream do Telegram: url /play do addon, legendado, depois do dublado e antes do legendado de torrent; só o episódio certo', async () => {
    const t = await boot();
    const ss = await t.streams();
    expect(ss).toHaveLength(3);
    expect(ss[0]!.title).toContain('🇧🇷');
    expect(ss[1]!.title).toContain('💬 Legendado (Telegram)');
    expect(ss[1]!.title).toContain('⏳ Telegram: abrir manda o TorBox baixar');
    expect(ss[2]!.title).toContain('Legendado 720p');
    const s = ss[1]!;
    expect(s.url).toMatch(new RegExp(`^${t.origin}/${t.cfg}/play/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`));
    for (const campo of ['infoHash', 'sources', 'fileIdx']) expect(s[campo]).toBeUndefined();
    expect(JSON.stringify(ss)).not.toMatch(/Her Private Life|Ep 02/);
    expect(t.lines.some(l => /telegram:1 \d+ms/.test(l))).toBe(true);
    // A busca só lê no TorBox: nenhum download pedido.
    expect(t.tb.callsTo('/webdl/createwebdownload')).toHaveLength(0);
    expect(t.tb.callsTo('/webdl/checkcached')).toHaveLength(1);
  });

  it('já baixado pelo TorBox: ⚡ na lista', async () => {
    const state = newState();
    state.web = newWeb();
    state.web.cached.add(md5(LINK));
    const t = await boot({ state });
    expect(tgStreams(await t.streams())[0]!.title).toContain('⚡ Em cache no TorBox');
  });

  it('lista: o checkcached do Telegram não se repete a cada abertura (cache curto) e vai no máximo 3 por lista (revisão AW, item 10)', async () => {
    const posts = { [CHANNEL]: Array.from({ length: 6 }, (_, i) => ({ id: 9100 + i, text: 'Never Give Up Ep 01', fileName: `Fansub${i} - Never Give Up Ep 01 ${480 + i * 120}p.mp4`, size: 2e8 + i * 3e7, mime: 'video/mp4' })) };
    const t = await boot({ posts });
    expect(tgStreams(await t.streams()).length).toBeGreaterThanOrEqual(4);
    const first = t.tb.callsTo('/webdl/checkcached').length;
    expect(first).toBeLessThanOrEqual(3);
    await t.streams();
    expect(t.tb.callsTo('/webdl/checkcached').length).toBe(first);
  });

  it('Telegram travado: a lista volta dentro dos 8 s com os torrents e o log diz TIMEOUT (revisão AW, item 5)', async () => {
    const t = await boot({ tgHang: true });
    const t0 = Date.now();
    const ss = await t.streams();
    expect(Date.now() - t0).toBeLessThan(8000);
    expect(ss.length).toBeGreaterThanOrEqual(2);
    expect(tgStreams(ss)).toHaveLength(0);
    expect(t.lines.some(l => / telegram:TIMEOUT\/0 /.test(l))).toBe(true);
    // Revisão AW2, achado 2: depois do TIMEOUT a conta descansa um pouco; a próxima lista não espera de novo os ~6 s.
    const t1 = Date.now();
    expect((await t.streams()).length).toBeGreaterThanOrEqual(2);
    expect(Date.now() - t1).toBeLessThan(1500);
  }, 15_000);

  it('com legendado do Telegram não entra o recuo "🌐 Sem PT" (👤 AV: só quando não há nenhum PT; revisão AW2, achado 6)', async () => {
    const t = await boot({ releases: [{ title: 'Never Give Up S01E01 1080p WEB-DL x264', hash: 'a'.repeat(40) }] });
    const ss = await t.streams();
    expect(tgStreams(ss).length).toBeGreaterThanOrEqual(1);
    expect(ss.some(s => String(s.title).includes('Sem PT'))).toBe(false);
  });

  it('Telegram sem TorBox no link não busca (não teria como tocar); cifra de outro servidor = 404', async () => {
    const t = await boot();
    const onlyTg = encodeConfig({ tg: t.seal.seal(creds) });
    const ss = await t.streams(`/${onlyTg}`);
    expect(tgStreams(ss)).toHaveLength(0);
    expect(ss[0]!.infoHash).toBeDefined();
    expect(t.tg.calls).toHaveLength(0);
    const foreign = encodeConfig({ torbox: KEY, tg: createSeal('d'.repeat(64)).seal(creds) });
    expect((await t.get(`/${foreign}/manifest.json`)).status).toBe(404);
  });

  it('/play: HEAD não age; GET pede UM download do post, espera ficar pronto (mylist velho) e dá 302 para o TorBox', async () => {
    const state = newState();
    state.web = { ...newWeb(), readyAfter: 2 };
    const t = await boot({ state });
    const url = tgStreams(await t.streams())[0]!.url as string;
    const path = new URL(url).pathname;
    expect((await t.get(path, { method: 'HEAD' })).status).toBe(200);
    expect(t.tb.calls().filter(c => c.path.startsWith('/webdl/') && c.path !== '/webdl/checkcached')).toHaveLength(0);
    const [a, b] = await Promise.all([t.get(path), t.get(path)]); // o Nuvio manda GET duas vezes seguidas
    expect(a.status).toBe(302);
    expect(b.status).toBe(302);
    expect(a.headers.get('location')).toMatch(/^https:\/\/cdn\.fake\.test\/web\/\d+\/0$/);
    const adds = t.tb.callsTo('/webdl/createwebdownload');
    expect(adds).toHaveLength(1);
    expect(new URLSearchParams(String(adds[0]!.init?.body)).get('link')).toBe(LINK);
    // De novo: já na conta, nada é pedido.
    expect((await t.get(path)).status).toBe(302);
    expect(t.tb.callsTo('/webdl/createwebdownload')).toHaveLength(1);
    expect(t.lines.some(l => /play tg:[a-f0-9]{8} series 1x1 -> telegram: ok/.test(l))).toBe(true);
  });

  it('/play: ainda baixando no prazo = 503 com Retry-After, sem pedir de novo depois', async () => {
    const state = newState();
    state.web = { ...newWeb(), readyAfter: 1000 };
    const t = await boot({ state, webWaitMs: 0 });
    const path = new URL(tgStreams(await t.streams())[0]!.url).pathname;
    const r = await t.get(path);
    expect(r.status).toBe(503);
    expect(r.headers.get('retry-after')).toBe('60');
    expect(await r.text()).toContain('baixando');
    await t.get(path);
    expect(t.tb.callsTo('/webdl/createwebdownload')).toHaveLength(1);
  });

  it('/play: pedido já feito que o addon não acha na conta não é pedido de novo (revisão AW, item 3)', async () => {
    const state = newState();
    state.web = { ...newWeb(), readyAfter: 1000, lost: true };
    const t = await boot({ state, webWaitMs: 0 });
    const path = new URL(tgStreams(await t.streams())[0]!.url).pathname;
    expect((await t.get(path)).status).toBe(503);
    expect((await t.get(path)).status).toBe(503);
    expect(t.tb.callsTo('/webdl/createwebdownload')).toHaveLength(1);
  });

  it('/play: TorBox recusa (limite de 100/dia) = 503 e não tenta de novo por 1 h', async () => {
    const state = newState();
    state.web = { ...newWeb(), refuse: true };
    const t = await boot({ state });
    const path = new URL(tgStreams(await t.streams())[0]!.url).pathname;
    const r = await t.get(path);
    expect(r.status).toBe(503);
    expect(await r.text()).toContain('100 links por dia');
    await t.get(path);
    expect(t.tb.callsTo('/webdl/createwebdownload')).toHaveLength(1);
  });

  it('login por telefone: código errado, certo, senha de 2 etapas → sessão volta só cifrada e vira link que funciona', async () => {
    const login = fakeLogin({ password: true });
    const t = await boot({ login });
    const st = (id: string) => t.post('/telegram/login/status', { id }).then(r => r.json() as Promise<Record<string, any>>);
    const until = async (id: string, step: string) => { for (let i = 0; i < 100; i++) { const s = await st(id); if (s.step === step) return s; await new Promise(r => setTimeout(r, 5)); } throw new Error('não chegou em ' + step); };
    const start = await (await t.post('/telegram/login', { method: 'phone', apiId: String(API_ID), apiHash: API_HASH, phone: '+55 (11) 98765-4321', channels: ['@' + CHANNEL, 't.me/' + CHANNEL] })).json() as { id: string };
    expect(start.id).toMatch(/^[A-Za-z0-9_-]{24}$/);
    await until(start.id, 'code');
    await t.post('/telegram/login/input', { id: start.id, code: '11111' });
    const wrong = await until(start.id, 'code');
    expect(wrong.error).toBe('PHONE_CODE_INVALID');
    await t.post('/telegram/login/input', { id: start.id, code: CODE });
    expect((await until(start.id, 'password')).hint).toBe('dica');
    await t.post('/telegram/login/input', { id: start.id, password: PASSWORD });
    const done = await until(start.id, 'done');
    expect(login.seen.phone).toBe(PHONE);
    expect(JSON.stringify(done)).not.toContain(SESSION);
    expect(t.seal.open(done.tg)).toEqual(creds); // canais repetidos viram um
    expect(login.seen.closes).toBe(1);
    expect((await t.post('/telegram/login/status', { id: start.id })).status).toBe(404); // entregue uma vez
    const cfg = encodeConfig({ torbox: KEY, tg: done.tg });
    expect(tgStreams(await t.streams(`/${cfg}`))).toHaveLength(1);
  });

  it('limite de logins por IP usa o IP que o Caddy acrescentou, não o 127.0.0.1 da VM (revisão AW, item 2)', async () => {
    const t = await boot();
    const start = (xff: string) => fetch(t.origin + '/telegram/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff }, body: JSON.stringify({ method: 'phone', apiId: API_ID, apiHash: API_HASH, phone: PHONE, channels: [CHANNEL] }) }).then(r => r.json() as Promise<Record<string, unknown>>);
    // 6 pessoas diferentes atrás do proxy: nenhuma barrada (o limite é 5 por IP).
    for (let i = 1; i <= 6; i++) expect((await start(`10.0.0.${i}`)).error).toBeUndefined();
    // A mesma pessoa (o cliente pode pôr um IP falso antes; vale o último, que é o do Caddy): a 6ª é barrada.
    for (let i = 1; i <= 4; i++) expect((await start(`9.9.9.${i}, 10.0.0.1`)).error).toBeUndefined();
    expect((await start('8.8.8.8, 10.0.0.1')).error).toBe('LIMITE');
  });

  it('login só da própria página: sem CORS no preflight e Origin de fora recusada (revisão AW, item 6)', async () => {
    const t = await boot();
    const pre = await fetch(t.origin + '/telegram/login', { method: 'OPTIONS', headers: { Origin: 'https://evil.test', 'Access-Control-Request-Method': 'POST' } });
    expect(pre.headers.get('access-control-allow-origin')).toBeNull();
    const body = JSON.stringify({ method: 'qr', apiId: API_ID, apiHash: API_HASH, channels: [CHANNEL] });
    const evil = await fetch(t.origin + '/telegram/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.test' }, body });
    expect(evil.status).toBe(403);
    const same = await fetch(t.origin + '/telegram/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: t.origin }, body });
    expect(same.status).toBe(200);
  });

  it('login por QR: o QR vem como imagem SVG; dados ruins e método errado são recusados', async () => {
    const t = await boot({ login: fakeLogin({ qrScanAfter: 60 }) });
    const { id } = await (await t.post('/telegram/login', { method: 'qr', apiId: API_ID, apiHash: API_HASH, channels: [CHANNEL] })).json() as { id: string };
    let s: Record<string, any> = {};
    for (let i = 0; i < 50 && s.step !== 'qr'; i++) { s = await (await t.post('/telegram/login/status', { id })).json() as Record<string, any>; await new Promise(r => setTimeout(r, 2)); }
    expect(s.qrSvg).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(s.qr).toBeUndefined();
    expect((await (await t.post('/telegram/login', { method: 'qr', apiId: 'x', apiHash: API_HASH, channels: [CHANNEL] })).json() as any).error).toBe('DADOS_INVALIDOS');
    expect((await (await t.post('/telegram/login', { method: 'qr', apiId: API_ID, apiHash: API_HASH, channels: ['a b'] })).json() as any).error).toBe('CANAIS_INVALIDOS');
    expect((await t.post('/telegram/login', { method: 'qr' }, 'text/plain')).status).toBe(400);
    expect((await t.get('/telegram/login')).status).toBe(405);
  });

  it('nenhum segredo do Telegram em log: sessão, api_hash, telefone, código, senha, link e config', async () => {
    const printed: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { printed.push(a.map(String).join(' ')); });
    installLogScrub(); // o mesmo filtro do cli.ts, por cima do console
    const state = newState();
    state.web = { ...newWeb(), readyAfter: 1 };
    const login = fakeLogin({ password: true });
    const t = await boot({ state, login });
    const { id } = await (await t.post('/telegram/login', { method: 'phone', apiId: API_ID, apiHash: API_HASH, phone: PHONE, channels: [CHANNEL] })).json() as { id: string };
    for (const step of ['code', 'password']) {
      for (let i = 0; i < 100; i++) { const s = await (await t.post('/telegram/login/status', { id })).json() as any; if (s.step === step) break; await new Promise(r => setTimeout(r, 5)); }
      await t.post('/telegram/login/input', { id, ...(step === 'code' ? { code: CODE } : { password: PASSWORD }) });
    }
    const path = new URL(tgStreams(await t.streams())[0]!.url).pathname;
    expect((await t.get(path)).status).toBe(302);
    // Tudo que o addon logou passa pelo console (como no cli.ts) e é o que sairia do processo.
    for (const l of t.lines) console.log(l);
    const all = printed.join('\n');
    expect(t.lines.length).toBeGreaterThan(3);
    for (const secret of [SESSION, 'SESSAOFALSA', API_HASH, PHONE, '987654321', CODE, PASSWORD, t.cfg, KEY, LINK, path]) expect(all).not.toContain(secret);
  });
});

describe('scrub: a sessão do Telegram some do log em qualquer lugar', () => {
  it('sessão crua, JSON do login, parâmetros, api_hash e telefone', () => {
    const line = [`sessao ${SESSION} fim`, JSON.stringify({ apiId: API_ID, apiHash: API_HASH, phone: PHONE, code: CODE, password: PASSWORD, session: SESSION }),
      `session=${SESSION}&api_hash=${API_HASH}`, `hash ${API_HASH}`, `tel ${PHONE}`].join('\n');
    const out = scrubLog(line);
    for (const s of [SESSION, 'SESSAOFALSA', API_HASH, PHONE, CODE, PASSWORD, String(API_ID)]) expect(out).not.toContain(s);
    // Sem falso positivo no que o addon loga de verdade.
    expect(scrubLog('play tg:1a2b3c4d series 1x1 -> telegram: ok')).toBe('play tg:1a2b3c4d series 1x1 -> telegram: ok');
    expect(scrubLog('Never Give Up 1x1 -> 3/2 completo [metadados:3ms br:2 1ms] torbox:⚡0 2ms telegram:1 4ms total 9ms'))
      .toBe('Never Give Up 1x1 -> 3/2 completo [metadados:3ms br:2 1ms] torbox:⚡0 2ms telegram:1 4ms total 9ms');
  });
});
