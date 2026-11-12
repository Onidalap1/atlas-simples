import { describe, expect, it } from 'vitest';
import { TorBox, TorBoxError } from '../src/torbox.js';
import { createPlay } from '../src/play.js';
import { createTokens } from '../src/tokens.js';
import { FAKE_KEY, HASH, PACK, fakeTorbox, files, newState } from './fake-torbox.js';

const SECRET = 'a'.repeat(64);
const claim = { h: HASH, k: 'series' as const, s: 2, e: 3, x: false };

function setup(opts: { prepare?: boolean; now?: () => number; onLog?: (line: string) => void } = {}) {
  const state = newState();
  const fake = fakeTorbox(state);
  const torbox = new TorBox(FAKE_KEY, fake.api, opts.now);
  const tokens = createTokens(SECRET);
  const play = createPlay({ torbox, tokens, ...(opts.prepare !== undefined ? { prepare: opts.prepare } : {}), ...(opts.now ? { now: opts.now } : {}), ...(opts.onLog ? { onLog: opts.onLog } : {}) });
  return { state, fake, torbox, tokens, play, token: (c = claim) => tokens.sign(c) };
}

describe('TorBox: busca é só leitura', () => {
  it('cached() usa só checkcached e devolve os arquivos', async () => {
    const t = setup();
    t.state.cached.set(HASH, PACK);
    const out = await t.torbox.cached([HASH, 'cd'.repeat(20)]);
    expect([...out.keys()]).toEqual([HASH]);
    expect(out.get(HASH)?.files).toHaveLength(4);
    expect(t.fake.calls().map(c => c.path)).toEqual(['/torrents/checkcached']);
    expect(t.fake.callsTo('/torrents/checkcached')[0]!.url.searchParams.get('list_files')).toBe('true');
  });
});

describe('/play: fluxo do TorBox', () => {
  it('episódio certo em pacote em cache: adiciona só se em cache, pede o link do arquivo certo e manda 302', async () => {
    const t = setup();
    t.state.cached.set(HASH, PACK);
    const out = await t.play(t.token());
    expect(out).toEqual({ status: 302, location: expect.stringMatching(/^https:\/\/store\.fake\.test\/dl\/\d+\/2$/) });
    const create = t.fake.callsTo('/torrents/createtorrent');
    expect(create).toHaveLength(1);
    const form = new URLSearchParams(String(create[0]!.init!.body));
    expect(form.get('add_only_if_cached')).toBe('true');
    expect(form.get('magnet')).toContain(`btih:${HASH}`);
    expect(t.fake.callsTo('/torrents/requestdl')[0]!.url.searchParams.get('file_id')).toBe('2'); // S02E03 é o 3º arquivo
  });

  it('a chave só vai no cabeçalho Authorization e no requestdl, nunca em outra rota', async () => {
    const t = setup();
    t.state.cached.set(HASH, PACK);
    await t.play(t.token());
    for (const c of t.fake.calls()) {
      expect(new Headers(c.init?.headers).get('authorization')).toBe(`Bearer ${FAKE_KEY}`);
      if (c.path !== '/torrents/requestdl') expect(c.url.href).not.toContain(FAKE_KEY);
    }
  });

  it('já está na conta e pronto: não consulta cache nem cria torrent', async () => {
    const t = setup();
    t.state.account.push({ id: 5, hash: HASH, download_present: true, download_finished: true, files: PACK.map((f, i) => ({ id: i, name: f.name, size: f.size })) });
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 302 });
    expect(t.fake.callsTo('/torrents/checkcached')).toHaveLength(0);
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
    expect(t.fake.callsTo('/torrents/requestdl')[0]!.url.searchParams.get('torrent_id')).toBe('5');
  });

  it('pacote em cache SEM o episódio: 404 claro e nada é adicionado', async () => {
    const t = setup();
    t.state.cached.set(HASH, files('BB.S02E01.mkv', 'BB.S02E02.mkv', 'BB.S02E04.mkv'));
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 404, message: expect.stringMatching(/epis[óo]dio.*n[ãa]o est[áa]/i) });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
    expect(t.fake.callsTo('/torrents/requestdl')).toHaveLength(0);
  });

  it('não está em cache: 503 em português e nada é baixado', async () => {
    const t = setup();
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 503, message: expect.stringMatching(/cache/i) });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
    expect(t.fake.callsTo('/torrents/requestdl')).toHaveLength(0);
  });

  it('ATLAS_PREPARE=1: adiciona fora do cache (sem add_only_if_cached) e avisa que está preparando', async () => {
    const t = setup({ prepare: true });
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 503, message: expect.stringMatching(/preparando/i), retryAfterS: expect.any(Number) });
    const form = new URLSearchParams(String(t.fake.callsTo('/torrents/createtorrent')[0]!.init!.body));
    expect(form.get('add_only_if_cached')).not.toBe('true');
    expect(t.fake.callsTo('/torrents/requestdl')).toHaveLength(0);
  });

  it('se o TorBox recusar o add_only_if_cached (409), conta como fora do cache', async () => {
    const t = setup();
    t.state.cached.set(HASH, PACK);
    // o cache some entre a checagem e o add
    t.state.fail = path => { if (path === '/torrents/createtorrent') t.state.cached.delete(HASH); return undefined; };
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 503, message: expect.stringMatching(/cache/i) });
  });

  it('chamadas iguais ao mesmo tempo dividem o trabalho e o link fica guardado por pouco tempo', async () => {
    let now = 1_000_000;
    const t = setup({ now: () => now });
    t.state.cached.set(HASH, PACK);
    const token = t.token();
    const [a, b] = await Promise.all([t.play(token), t.play(token)]);
    expect(a).toEqual(b);
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
    await t.play(token);
    expect(t.fake.callsTo('/torrents/requestdl')).toHaveLength(1);
    now += 10 * 60_000;
    await t.play(token);
    expect(t.fake.callsTo('/torrents/requestdl')).toHaveLength(2);
  });
});

describe('/play: formato real do TorBox (medido em 12/11/2026)', () => {
  it('lista da conta velha depois do add: acha o item pelo torrent_id e manda 302 (era "preparando")', async () => {
    const t = setup();
    t.state.cached.set(HASH, PACK);
    t.state.staleList = true;
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 302 });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
    expect(t.fake.callsTo('/torrents/mylist').some(c => c.url.searchParams.get('id') === '100')).toBe(true);
  });

  it('item expirado na conta (finished=true, present=false) não conta como pronto: adiciona de novo do cache', async () => {
    const t = setup();
    t.state.cached.set(HASH, PACK);
    t.state.account.push({ id: 5, hash: HASH, download_present: false, download_finished: true, download_state: 'expired', files: PACK.map((f, i) => ({ id: i, name: f.name, size: f.size })) });
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 302 });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(1);
    expect(t.fake.callsTo('/torrents/requestdl')[0]!.url.searchParams.get('torrent_id')).not.toBe('5');
  });

  it('hash pedido aparece em alternative_hashes de um item pronto: usa esse item sem adicionar', async () => {
    const t = setup();
    t.state.account.push({ id: 7, hash: 'cd'.repeat(20), alternative_hashes: [HASH.toUpperCase()], download_present: true, download_finished: true, download_state: 'cached', files: PACK.map((f, i) => ({ id: i, name: f.name, size: f.size })) });
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 302 });
    expect(t.fake.callsTo('/torrents/createtorrent')).toHaveLength(0);
    expect(t.fake.callsTo('/torrents/requestdl')[0]!.url.searchParams.get('torrent_id')).toBe('7');
  });

  it('a lista da conta não usa bypass_cache=true (devolveu lista velha na conta real)', async () => {
    const t = setup();
    await t.torbox.account();
    expect(t.fake.callsTo('/torrents/mylist')[0]!.url.searchParams.get('bypass_cache')).not.toBe('true');
  });
});

describe('/play: diagnóstico seguro quando diz "preparando"', () => {
  it('item na conta mas não pronto: o log mostra o estado, sem nome de arquivo, URL nem chave', async () => {
    const lines: string[] = [];
    const t = setup({ onLog: l => lines.push(l) });
    t.state.account.push({ id: 5, hash: HASH, download_present: false, download_finished: false, download_state: 'cached', files: PACK.map((f, i) => ({ id: i, name: f.name, size: f.size })) });
    expect(await t.play(t.token())).toMatchObject({ status: 503, message: expect.stringMatching(/preparando/i) });
    const log = lines.join('\n');
    expect(log).toContain('-> preparando');
    expect(log).toContain('conta=sim');
    expect(log).toContain('estado=cached');
    expect(log).toContain('finished=false');
    expect(log).toContain('present=false');
    expect(log).not.toContain('Breaking.Bad');
    expect(log).not.toContain(FAKE_KEY);
    expect(log).not.toContain('http');
  });

  it('item que não aparece na conta depois do add: o log diz conta=nao', async () => {
    const lines: string[] = [];
    const t = setup({ onLog: l => lines.push(l) });
    t.state.cached.set(HASH, PACK);
    // a lista da conta não mostra o torrent recém-adicionado (ex.: atraso ou paginação)
    t.state.fail = path => (path === '/torrents/mylist' && t.state.account.length ? Response.json({ success: true, data: [] }) : undefined);
    expect(await t.play(t.token())).toMatchObject({ status: 503, message: expect.stringMatching(/preparando/i) });
    expect(lines.join('\n')).toContain('conta=nao');
  });

  it('estado fora do padrão não vai para o log', async () => {
    const lines: string[] = [];
    const t = setup({ onLog: l => lines.push(l) });
    t.state.account.push({ id: 5, hash: HASH, download_present: false, download_finished: false, download_state: 'https://privado.test/x?token=1', files: [] });
    await t.play(t.token());
    expect(lines.join('\n')).not.toContain('privado.test');
  });
});

describe('/play: erros do TorBox', () => {
  it('429: 503 com Retry-After, e para de chamar o TorBox até passar o prazo', async () => {
    let now = 1_000_000;
    const t = setup({ now: () => now });
    t.state.fail = () => new Response('dados privados', { status: 429, headers: { 'retry-after': '60' } });
    const first = await t.play(t.token());
    expect(first).toMatchObject({ status: 503, retryAfterS: 60, message: expect.stringMatching(/limit/i) });
    const callsAfterFirst = t.fake.mock.mock.calls.length;
    const second = await t.play(t.token({ ...claim, e: 4 }));
    expect(second).toMatchObject({ status: 503, retryAfterS: expect.any(Number) });
    expect(t.fake.mock.mock.calls.length).toBe(callsAfterFirst); // nenhuma chamada nova
    now += 61_000;
    t.state.fail = undefined;
    t.state.cached.set(HASH, PACK);
    expect(await t.play(t.token({ ...claim, e: 4 }))).toMatchObject({ status: 302 });
  });

  it('Retry-After inválido usa 30 s', async () => {
    const t = setup({ now: () => 5000 });
    t.state.fail = () => new Response('', { status: 429, headers: { 'retry-after': 'lixo' } });
    expect(await t.play(t.token())).toMatchObject({ status: 503, retryAfterS: 30 });
  });

  it.each([401, 403])('%i: 502 dizendo para conferir a chave', async status => {
    const t = setup();
    t.state.fail = () => new Response('segredo', { status });
    expect(await t.play(t.token())).toMatchObject({ status: 502, message: expect.stringMatching(/chave/i) });
  });

  it('5xx e rede caída: 502 sem vazar a chave nem o corpo', async () => {
    const t = setup();
    t.state.fail = () => new Response(`erro com ${FAKE_KEY}`, { status: 500 });
    const out = await t.play(t.token());
    expect(out).toMatchObject({ status: 502 });
    expect(JSON.stringify(out)).not.toContain(FAKE_KEY);
    const t2 = setup();
    t2.state.fail = () => { throw new TypeError(`falha em ${FAKE_KEY}`); };
    const out2 = await t2.play(t2.token());
    expect(out2).toMatchObject({ status: 502 });
    expect(JSON.stringify(out2)).not.toContain(FAKE_KEY);
  });

  it('TorBoxError não carrega a chave na mensagem', async () => {
    const t = setup();
    t.state.fail = () => new Response('x', { status: 418 });
    const err = await t.torbox.account().catch(e => e);
    expect(err).toBeInstanceOf(TorBoxError);
    expect(String(err.message)).not.toContain(FAKE_KEY);
  });
});

describe('/play: token', () => {
  it('inválido (adulterado ou de outro segredo): 403, sem chamar o TorBox', async () => {
    const t = setup();
    const bad = createTokens('b'.repeat(64)).sign(claim);
    expect(await t.play(bad)).toMatchObject({ status: 403, message: expect.stringMatching(/inv[áa]lido/i) });
    const real = t.token();
    expect(await t.play(real.slice(0, -2) + 'xx')).toMatchObject({ status: 403 });
    expect(await t.play('lixo')).toMatchObject({ status: 403 });
    expect(t.fake.mock).not.toHaveBeenCalled();
  });

  it('expirado: 410, sem chamar o TorBox', async () => {
    let now = 0;
    const tokens = createTokens(SECRET, { ttlMs: 1000, now: () => now });
    const state = newState();
    const fake = fakeTorbox(state);
    const play = createPlay({ torbox: new TorBox(FAKE_KEY, fake.api), tokens });
    const token = tokens.sign(claim);
    now = 1001;
    expect(await play(token)).toMatchObject({ status: 410, message: expect.stringMatching(/expirou|expirado/i) });
    expect(fake.mock).not.toHaveBeenCalled();
  });
});
