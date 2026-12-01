import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';

const closers: (() => void)[] = [];
afterEach(() => { closers.splice(0).forEach(c => c()); });
const KEY = 'K'.repeat(20) + '_-' + 'a'.repeat(21);

async function boot(accessKey?: string) {
  const app = createApp({ search: createSearch({ sources: [] }), resolve: async () => ({ type: 'movie' as const, id: 'tt1', title: 'x' }), ...(accessKey ? { accessKey } : {}) });
  await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
  closers.push(() => { app.closeAllConnections(); app.close(); });
  return `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
}

describe('vitrine pública em /', () => {
  it('com chave de acesso, / é pública, sem a chave no texto e com CSP fechada', async () => {
    const base = await boot(KEY);
    const r = await fetch(`${base}/`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await r.text();
    expect(html).toContain('<title>Atlas</title>');
    expect(html).not.toContain('Simples');
    expect(html).toContain('abra o seu link pessoal');
    expect(html).not.toContain(KEY);
    expect(html).not.toMatch(/stremio:\/\/|manifest\.json/);
    expect(html).not.toMatch(/<script/i);
  });
  it('só GET/HEAD; o resto continua atrás da chave', async () => {
    const base = await boot(KEY);
    expect((await fetch(`${base}/`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${base}/manifest.json`)).status).toBe(404);
    expect((await fetch(`${base}/x`)).status).toBe(404);
  });
  it('sem chave configurada também serve a vitrine', async () => {
    expect((await fetch(`${await boot()}/`)).status).toBe(200);
  });
});

describe('imagens da vitrine', () => {
  it('waifu e ícone são públicos e tipados; outro nome dá 404', async () => {
    const base = await boot(KEY);
    for (const f of ['waifu.webp', 'icone.webp']) {
      const r = await fetch(`${base}/${f}`);
      expect(r.status, f).toBe(200);
      expect(r.headers.get('content-type')).toBe('image/webp');
    }
    expect(await (await fetch(`${base}/`)).text()).toContain('src="/waifu.webp"');
    expect((await fetch(`${base}/waifu.png`)).status).toBe(404);
    expect((await fetch(`${base}/icone.png`)).status).toBe(404);
  });
});

describe('instalar dentro de /<chave>/', () => {
  it('a página com botões vem só com a chave certa; o HTML não tem a chave nem endereço', async () => {
    const base = await boot(KEY);
    for (const p of [`/${KEY}`, `/${KEY}/`, `/${KEY}/configure`]) {
      const r = await fetch(base + p);
      expect(r.status, p).toBe(200);
      expect(r.headers.get('cache-control')).toBe('no-store');
      const html = await r.text();
      expect(html).toContain('Instalar no Stremio');
      expect(html).toContain('location.pathname');
      expect(html).toContain('src="/waifu.webp"');
      expect(html).not.toContain(KEY);
      expect(html).not.toContain(base);
    }
    expect((await fetch(`${base}/${KEY}/nada`)).status).toBe(404);
    expect((await fetch(`${base}/${'K'.repeat(43)}/`)).status).toBe(404);
    expect((await fetch(`${base}/${KEY}/`, { method: 'POST' })).status).toBe(405);
  });
});
