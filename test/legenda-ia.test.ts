import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiSubtitles, createSigner, parseSrt, pickSource, toSrt } from '../src/ai-subtitles.js';
import { createSubtitles, ptLang } from '../src/subtitles.js';
import { encodeConfig, parseConfig } from '../src/userconfig.js';
import { createApp } from '../src/server.js';
import { scrubLog } from '../src/scrub.js';

/**
 * Frente AS (👤 04/12): legenda PT-BR por IA (Gemini, chave da pessoa no link), a partir da legenda que existir
 * (Never Give Up: só tcheco/malaio no OpenSubtitles). Tudo com fetch simulado: Gemini real só pelo usuário.
 */
const GKEY = 'AIza' + 'A'.repeat(35); // formato de chave, não é chave
const SECRET = 'b'.repeat(64);
const SRT_CES = '1\r\n00:00:01,000 --> 00:00:03,000\r\nAhoj.\r\n\r\n2\r\n00:00:04,000 --> 00:00:06,500\r\nJak se máš?\r\n\r\n3\r\n00:00:07,000 --> 00:00:08,000\r\n<i>Dobře.</i>\r\n\r\n4\r\n00:00:09,000 --> 00:00:10,000\r\nA ty?\r\n\r\n5\r\n00:00:11,000 --> 00:00:12,000\r\nTaky.\r\n\r\n6\r\n00:00:13,000 --> 00:00:14,000\r\nNashle.\r\n';
const SRC_URL = 'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/9001';

/** Gemini falso: traduz trocando cada fala por "PT:<fala>"; guarda as chamadas (sem olhar a chave no log). */
function fakeNet(opts: { status?: number; delayMs?: number } = {}) {
  const calls: { url: string; key?: string; body?: string }[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const key = (init?.headers as Record<string, string> | undefined)?.['x-goog-api-key'];
    calls.push({ url, ...(key ? { key } : {}), ...(init?.body ? { body: String(init.body) } : {}) });
    if (url === SRC_URL) return new Response(SRT_CES);
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      if (opts.delayMs) await new Promise(r => setTimeout(r, opts.delayMs));
      if (opts.status) return new Response('{}', { status: opts.status });
      const prompt = (JSON.parse(String(init!.body)) as { contents: { parts: { text: string }[] }[] }).contents[0]!.parts[0]!.text;
      const t = (JSON.parse(prompt.slice(prompt.lastIndexOf('{"t":'))) as { t: string[] }).t;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ t: t.map(x => `PT:${x}`) }) }] } }] });
    }
    return new Response('nada', { status: 404 });
  }) as typeof fetch;
  return { f, calls };
}

describe('frente AS — SRT e fonte', () => {
  it('lê SRT com CRLF e itálico; escreve de volta', () => {
    const cues = parseSrt(SRT_CES);
    expect(cues).toHaveLength(6);
    expect(cues[2]).toEqual({ start: '00:00:07,000', end: '00:00:08,000', text: '<i>Dobře.</i>' });
    expect(parseSrt(toSrt(cues))).toEqual(cues);
  });

  it('fonte: inglês primeiro; senão a que houver (tcheco); PT e outro episódio nunca', () => {
    const isPt = (l: unknown) => !!ptLang(l);
    const ngu = [{ id: 'c1', lang: 'ces', url: SRC_URL, season: 1, episode: 1 }];
    expect(pickSource(ngu, { season: 1, episode: 1 }, isPt)).toEqual({ id: 'c1', url: SRC_URL, lang: 'ces' });
    const mix = [{ id: 'm', lang: 'msa', url: SRC_URL }, { id: 'e', lang: 'eng', url: SRC_URL }, { id: 'p', lang: 'pob', url: SRC_URL }];
    expect(pickSource(mix, {}, isPt)!.id).toBe('e');
    expect(pickSource([{ id: 'x', lang: 'eng', url: SRC_URL, season: 1, episode: 2 }], { season: 1, episode: 1 }, isPt)).toBeUndefined();
    expect(pickSource([{ id: 'p', lang: 'pob', url: SRC_URL }], {}, isPt)).toBeUndefined();
  });

  it('token da rota /ia: assinado, vence, e só aceita legenda do provedor público', () => {
    let t = 1000;
    const s = createSigner(SECRET, () => t, 5000);
    const tok = s.sign({ id: 'c1', url: SRC_URL, lang: 'ces' });
    expect(s.verify(tok)).toEqual({ id: 'c1', url: SRC_URL, lang: 'ces' });
    expect(s.verify(tok.slice(0, -2) + 'xx')).toBeUndefined();
    expect(createSigner('c'.repeat(64)).verify(tok)).toBeUndefined();
    expect(s.verify(s.sign({ id: 'z', url: 'https://evil.example/a.srt', lang: 'eng' }))).toBeUndefined();
    t = 7000;
    expect(s.verify(tok)).toBeUndefined();
  });
});

describe('frente AS — tradução', () => {
  it('traduz do tcheco para PT-BR com a chave do link, avisa que é IA na 1ª fala e guarda em disco', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-ia-'));
    try {
      const { f, calls } = fakeNet();
      const lines: string[] = [];
      const ai = createAiSubtitles({ fetch: f, dir, onLog: l => lines.push(l) });
      const srt = await ai.serve({ id: 'c1', url: SRC_URL, lang: 'ces' }, GKEY);
      const cues = parseSrt(srt);
      expect(cues[0]!.text).toMatch(/traduzida por IA \(Gemini\) do tcheco/);
      expect(cues.slice(1).map(c => c.text)).toEqual(['PT:Ahoj.', 'PT:Jak se máš?', 'PT:<i>Dobře.</i>', 'PT:A ty?', 'PT:Taky.', 'PT:Nashle.']);
      expect(cues[2]!.start).toBe('00:00:04,000'); // tempos preservados
      const gem = calls.filter(c => c.url.includes('generativelanguage'));
      expect(gem).toHaveLength(1);
      expect(gem[0]!.key).toBe(GKEY); // a chave só vai no cabeçalho do Google…
      expect(gem[0]!.url).not.toContain(GKEY); // …nunca na URL
      expect(lines.join('\n')).not.toContain(GKEY);
      expect(readdirSync(dir).filter(x => x.endsWith('.srt'))).toHaveLength(1);
      // 2ª vez: do disco, sem chamar ninguém (vale também para uma instância nova)
      const again = createAiSubtitles({ fetch: f, dir });
      expect(await again.serve({ id: 'c1', url: SRC_URL, lang: 'ces' }, GKEY)).toBe(srt);
      expect(calls.filter(c => c.url.includes('generativelanguage'))).toHaveLength(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('tradução lenta: entrega o aviso "traduzindo" no prazo e a legenda pronta depois', async () => {
    const { f } = fakeNet({ delayMs: 150 });
    const ai = createAiSubtitles({ fetch: f, waitMs: 30 });
    const first = await ai.serve({ id: 'c1', url: SRC_URL, lang: 'ces' }, GKEY);
    expect(first).toMatch(/Traduzindo com IA/);
    await new Promise(r => setTimeout(r, 250));
    expect(await ai.serve({ id: 'c1', url: SRC_URL, lang: 'ces' }, GKEY)).toMatch(/PT:Ahoj\./);
  });

  it('chave recusada pelo Google: aviso claro na legenda, rótulo no log, sem a chave', async () => {
    const { f } = fakeNet({ status: 403 });
    const lines: string[] = [];
    const ai = createAiSubtitles({ fetch: f, onLog: l => lines.push(l) });
    expect(await ai.serve({ id: 'c1', url: SRC_URL, lang: 'ces' }, GKEY)).toMatch(/recusou a chave do Gemini/);
    expect(lines.join('\n')).toContain('ia:CHAVE_RECUSADA');
    expect(lines.join('\n')).not.toContain(GKEY);
  });
});

describe('frente AS (revisão da mestre) — falha de chave é de quem tem a chave', () => {
  it('chave A recusada / sem cota não vale para a chave B na mesma legenda', async () => {
    const KEY_B = 'AIza' + 'B'.repeat(35);
    for (const status of [403, 429]) {
      const good = fakeNet();
      const f = (async (input: string | URL, init?: RequestInit) => {
        const key = (init?.headers as Record<string, string> | undefined)?.['x-goog-api-key'];
        if (String(input).includes('generativelanguage') && key === GKEY) return new Response('{}', { status });
        return good.f(input, init);
      }) as typeof fetch;
      const ai = createAiSubtitles({ fetch: f });
      const src = { id: 'c1', url: SRC_URL, lang: 'ces' };
      expect(await ai.serve(src, GKEY)).toMatch(status === 403 ? /recusou a chave/ : /cota grátis/);
      const b = await ai.serve(src, KEY_B);
      expect(b).not.toMatch(/recusou a chave|cota grátis/);
      expect(b).toMatch(/PT:Ahoj\./);
      // e a chave A continua vendo o aviso dela (sem chamar o Google de novo por 10 min)
      expect(await ai.serve({ id: 'c2', url: SRC_URL + '2', lang: 'ces' }, GKEY)).toMatch(status === 403 ? /recusou a chave/ : /cota grátis/);
    }
  });
});

describe('frente AS — link e rotas', () => {
  it('config com Gemini: canônica (torbox, gemini), formato de chave do Google, e o filtro de log apaga a chave', () => {
    const cfg = encodeConfig({ torbox: 'tbkey-12345678', gemini: GKEY });
    expect(parseConfig(cfg)).toEqual({ torbox: 'tbkey-12345678', gemini: GKEY });
    expect(parseConfig(encodeConfig({ gemini: GKEY }))).toEqual({ gemini: GKEY });
    const reversed = Buffer.from(JSON.stringify({ gemini: GKEY, torbox: 'tbkey-12345678' })).toString('base64url');
    expect(parseConfig(reversed)).toBeUndefined(); // um link por config
    expect(parseConfig(Buffer.from(JSON.stringify({ gemini: 'abc' })).toString('base64url'))).toBeUndefined();
    expect(scrubLog(`erro com ${GKEY} aqui`)).not.toContain(GKEY);
  });

  let app: Server | undefined;
  afterEach(() => new Promise<void>(r => (app ? app.close(() => r()) : r())));

  it('/subtitles sem PT e com Gemini no link: oferece "pob" da rota /ia; sem Gemini, lista vazia; /ia sem Gemini = 404', async () => {
    const { f } = fakeNet();
    const provider = (async () => Response.json({ subtitles: [{ id: 'c1', lang: 'ces', url: SRC_URL, season: 1, episode: 1 }] })) as unknown as typeof fetch;
    const signer = createSigner(SECRET);
    const subtitles = createSubtitles({ fetch: provider, ai: signer });
    app = createApp({ search: async () => ({ releases: [], reports: [], complete: true, fromCache: false }), subtitles }, { signer, ai: createAiSubtitles({ fetch: f }) });
    await new Promise<void>(r => app!.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const withKey = encodeConfig({ gemini: GKEY });
    const r1 = (await (await fetch(`${origin}/${withKey}/subtitles/series/tt26743807:1:1.json`)).json()) as { subtitles: { id: string; url: string; lang: string }[] };
    expect(r1.subtitles).toHaveLength(1);
    expect(r1.subtitles[0]).toMatchObject({ id: 'atlas-ia-c1', lang: 'pob' });
    expect(r1.subtitles[0]!.url).toMatch(new RegExp(`^${origin}/${withKey}/ia/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.srt$`));
    const srt = await (await fetch(r1.subtitles[0]!.url)).text();
    expect(srt).toMatch(/PT:Ahoj\./);
    // sem a chave no link: nada de IA
    const r2 = (await (await fetch(`${origin}/subtitles/series/tt26743807:1:1.json`)).json()) as { subtitles: unknown[] };
    expect(r2.subtitles).toEqual([]);
    const path = new URL(r1.subtitles[0]!.url).pathname.replace(`/${withKey}`, '');
    expect((await fetch(`${origin}${path}`)).status).toBe(404);
    // HEAD só sonda (não traduz)
    expect((await fetch(r1.subtitles[0]!.url, { method: 'HEAD' })).status).toBe(200);
  });
});
