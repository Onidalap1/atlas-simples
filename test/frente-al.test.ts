import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';
import { TorBox } from '../src/torbox.js';
import { createTokens } from '../src/tokens.js';
import { createAccounts, encodeConfig, parseConfig } from '../src/userconfig.js';
import { PACK, fakeTorbox, files, newState, type FakeState } from './fake-torbox.js';

/** Frente AL (👤 01/12): config no link, cada pessoa com o próprio TorBox; link aberto; sem ATLAS_PREPARE. */
const HASH = 'a'.repeat(40);
const KEY_A = 'aaaaaaaa-1111-2222-3333-444444444444';
const KEY_B = 'bbbbbbbb-1111-2222-3333-444444444444';
const title = 'Breaking Bad 2ª Temporada Dublado';

describe('parseConfig', () => {
  it('ida e volta, e só a forma canônica vale', () => {
    const seg = encodeConfig({ torbox: KEY_A });
    expect(parseConfig(seg)).toEqual({ torbox: KEY_A });
    expect(parseConfig(Buffer.from(`{ "torbox":"${KEY_A}"}`).toString('base64url'))).toBeUndefined();
    expect(parseConfig(encodeConfig({}))).toBeUndefined(); // sem chave não há config: o link é /manifest.json
    expect(parseConfig(Buffer.from('{"torbox":"a b"}').toString('base64url'))).toBeUndefined();
    expect(parseConfig(Buffer.from('{"torbox":1}').toString('base64url'))).toBeUndefined();
    expect(parseConfig(Buffer.from('{"__proto__":{"torbox":"x"}}').toString('base64url'))).toBeUndefined();
    expect(parseConfig('eyJnaWJiZXJpc2gx')).toBeUndefined();
  });
});

describe('servidor com config no link', () => {
  const closers: (() => void)[] = [];
  afterEach(() => { closers.splice(0).forEach(c => c()); });

  async function boot(states: Record<string, FakeState>, opts: { newPerIp?: number; prepare?: boolean; prepareLimit?: number } = {}) {
    const lines: string[] = [];
    const fakes = Object.fromEntries(Object.entries(states).map(([k, s]) => [k, fakeTorbox(s)]));
    const tokens = createTokens('c'.repeat(64));
    const accounts = createAccounts({ tokens, client: k => new TorBox(k, fakes[k]?.api ?? fakeTorbox(newState()).api), onLog: l => lines.push(l), ...opts });
    const app = createApp({
      search: createSearch({ sources: [{ id: 't', search: async () => [{ title, hash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, source: 't' }] }] }),
      resolve: async () => ({ type: 'series', id: 'tt0903747', title: 'Breaking Bad', season: 2, episode: 3 }),
      accounts, onLog: l => lines.push(l),
    });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const get = (p: string) => fetch(origin + p, { redirect: 'manual' });
    const streams = async (prefix: string) => ((await (await get(`${prefix}/stream/series/tt0903747:2:3.json`)).json()) as { streams: Record<string, any>[] }).streams;
    return { origin, get, streams, lines, fakes };
  }

  it('sem config: aberto e torrent puro (contrato do modo sem TorBox)', async () => {
    const t = await boot({});
    expect((await t.get('/manifest.json')).status).toBe(200);
    const s = (await t.streams(''))[0]!;
    expect(s.infoHash).toMatch(/^[a-f0-9]{40}$/);
    expect(s.url).toBeUndefined();
    expect(s.fileIdx).toBeUndefined();
    expect(s.behaviorHints?.filename).toBeUndefined();
    expect((await t.get('/play/abc.def')).status).toBe(404);
  });

  it('com config: url /<cfg>/play/<token>, sem infoHash (contrato do modo TorBox)', async () => {
    const a = newState(); a.cached.set(HASH, PACK);
    const t = await boot({ [KEY_A]: a });
    const cfg = encodeConfig({ torbox: KEY_A });
    expect((await t.get(`/${cfg}/manifest.json`)).status).toBe(200);
    const s = (await t.streams(`/${cfg}`))[0]!;
    expect(s.url).toMatch(new RegExp(`^${t.origin}/${cfg}/play/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`));
    expect(s.infoHash).toBeUndefined();
    expect(s.title).toContain('⚡');
  });

  it('log com TorBox diz, por item, idioma + cache + resolução (sem título nem chave)', async () => {
    const a = newState(); a.cached.set(HASH, PACK);
    const t = await boot({ [KEY_A]: a });
    const cfg = encodeConfig({ torbox: KEY_A });
    await t.streams(`/${cfg}`);
    const line = t.lines.find(l => l.includes('lista:'));
    expect(line).toMatch(/lista:\[dub⚡/);
    expect(line).not.toContain(title);
    expect(line).not.toContain(KEY_A);
  });

  it('prepare (👤 17/12): fora do cache, clicar adiciona na conta DA PESSOA; sem prepare nada é adicionado', async () => {
    for (const prepare of [false, true]) {
      const a = newState();
      const t = await boot({ [KEY_A]: a }, { prepare });
      const cfg = encodeConfig({ torbox: KEY_A });
      const s = (await t.streams(`/${cfg}`))[0]!;
      expect(s.title).not.toContain('⏳');
      expect(s.title).not.toMatch(/cache/i);
      const before = a.account.length;
      await t.get(new URL(s.url).pathname);
      expect(a.account.length).toBe(prepare ? before + 1 : before);
    }
  });

  it('config inválida ou sem rota: 404 genérico', async () => {
    const t = await boot({});
    expect((await t.get(`/${Buffer.from('{"torbox":"a b c"}').toString('base64url')}/manifest.json`)).status).toBe(404);
    expect((await t.get(`/${encodeConfig({ torbox: KEY_A })}`)).status).toBe(404);
  });

  it('o /play de uma conta nunca entrega o link nem o estado de outra', async () => {
    const a = newState(); a.cached.set(HASH, PACK);
    const b = newState(); b.cached.set(HASH, files('Outra.Coisa.S05E01.mkv')); // na conta B o episódio não existe
    const t = await boot({ [KEY_A]: a, [KEY_B]: b });
    const ca = encodeConfig({ torbox: KEY_A }), cb = encodeConfig({ torbox: KEY_B });
    const token = new URL((await t.streams(`/${ca}`))[0]!.url).pathname.split('/').pop()!;
    const ra = await t.get(`/${ca}/play/${token}`);
    expect(ra.status).toBe(302);
    const rb = await t.get(`/${cb}/play/${token}`); // mesmo token, logo depois: o cache de 5 min é da conta A
    expect(rb.status).toBe(404);
    expect(t.fakes[KEY_B]!.callsTo('/torrents/requestdl')).toHaveLength(0);
    expect(rb.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('a chave nunca vai para o log, para erro nem para a página / (literal e em base64)', async () => {
    const a = newState(); a.cached.set(HASH, PACK);
    a.fail = p => (p === '/torrents/requestdl' ? Response.json({ success: false, error: 'BAD_TOKEN' }, { status: 403 }) : undefined);
    const t = await boot({ [KEY_A]: a });
    const cfg = encodeConfig({ torbox: KEY_A });
    const token = new URL((await t.streams(`/${cfg}`))[0]!.url).pathname.split('/').pop()!;
    const bodies = [await (await t.get(`/${cfg}/play/${token}`)).text(), await (await t.get('/')).text(),
      await (await t.get(`/${cfg}/painel/api/stream/series/tt0903747:2:3`)).text().then(x => JSON.stringify(JSON.parse(x).log ?? ''))];
    const all = t.lines.join('\n') + bodies.join('\n') + readFileSync(new URL('../src/site/index.html', import.meta.url), 'utf8');
    expect(t.lines.length).toBeGreaterThan(0);
    for (const secret of [KEY_A, cfg]) expect(all).not.toContain(secret);
  });

  it('chave recusada fica lembrada: segue sem TorBox e não chama mais a API', async () => {
    const a = newState();
    a.fail = () => Response.json({ success: false, error: 'BAD_TOKEN' }, { status: 403 });
    const t = await boot({ [KEY_A]: a });
    const cfg = encodeConfig({ torbox: KEY_A });
    await t.streams(`/${cfg}`);
    const n = t.fakes[KEY_A]!.mock.mock.calls.length;
    expect(n).toBeGreaterThan(0);
    const s = (await t.streams(`/${cfg}`))[0]!;
    expect(s.infoHash).toMatch(/^[a-f0-9]{40}$/);
    expect(t.fakes[KEY_A]!.mock.mock.calls.length).toBe(n);
  });

  it('limite de chaves novas por IP: a seguinte vai sem TorBox', async () => {
    const t = await boot({}, { newPerIp: 1 });
    expect((await t.streams(`/${encodeConfig({ torbox: KEY_A })}`))[0]!.url).toBeDefined();
    expect((await t.streams(`/${encodeConfig({ torbox: KEY_B })}`))[0]!.infoHash).toBeDefined();
  });

  it('página /: monta o link no navegador; só fala com o próprio addon, e só para o login do Telegram (CSP)', async () => {
    const t = await boot({});
    const r = await t.get('/');
    const csp = r.headers.get('content-security-policy')!;
    // Frente AW: connect-src 'self' (era 'none') só por causa do login do Telegram; nada sai para outro host.
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toMatch(/connect-src[^;]*(https?:|\*)/);
    expect(csp).toContain("form-action 'none'");
    const html = await r.text();
    expect(html).toContain('Instalar no Stremio');
    expect(html).toContain('Copiar link');
    expect(html).not.toMatch(/XMLHttpRequest|sendBeacon/);
    // Um único fetch, relativo, para o login do Telegram; a chave do TorBox nunca vai nele.
    expect(html.match(/fetch\(/g)).toHaveLength(1);
    expect(html).toContain("fetch('/telegram/login'");
  });

  it('página /: "Copiar" sempre mostra o link numa caixa (sem prompt, que o navegador pode bloquear calado)', async () => {
    const html = await (await (await boot({})).get('/')).text();
    expect(html).toMatch(/<textarea id="out"[^>]*readonly/);
    expect(html).not.toContain('prompt(');
    expect(html).toContain("execCommand('copy')");
  });
});
