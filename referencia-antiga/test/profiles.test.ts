import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { ProfileStore } from '../src/profiles.js';
import { createApp } from '../src/server.js';
import { normalizeConfig } from '../src/config.js';

describe('perfil privado: formulário → manifest → stream → TorBox', () => {
  let directory: string;
  let file: string;
  let store: ProfileStore;
  let app: ReturnType<typeof createApp>;
  let base: string;
  let csrf: string;
  let firstPath: string;
  const tmdb = 'tmdb-private-example';
  const torbox = 'torbox-private-example';
  const resolveMeta = vi.fn(async (parsed, options) => parsed);
  const resolveVideo = vi.fn(async () => 'https://cdn.test/film.mkv');
  const torboxFactory = vi.fn((key: string) => ({ resolve: async (...args: unknown[]) => {
    expect([torbox, 'different-torbox-key']).toContain(key);
    await resolveVideo();
    return `https://cdn.test/${key === torbox ? 'first' : 'second'}.mkv`;
  } }));
  const start = async () => {
    app = createApp({
      providers: [{ id: 'demo', search: async () => [{ provider: 'demo', name: 'Demo', magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), extra: { infoHash: 'a'.repeat(40) } }] }],
      resolve: resolveMeta,
    }, { profiles: store, torboxFactory });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const response = await fetch(`${base}/configure`);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    const html = await response.text();
    csrf = JSON.parse(html.match(/const bootstrap = (.+);/)![1]!).csrf;
    expect(csrf).toMatch(/^[a-f0-9]{64}$/);
  };
  const post = (body: unknown, overrides: Record<string, string> = {}) => fetch(`${base}/api/profiles`, {
    method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', 'X-Config-Token': csrf, ...overrides }, body: JSON.stringify(body),
  });
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'stream-hub-profiles-'));
    file = join(directory, '.atlas-profiles.json');
    store = await ProfileStore.open(file);
    await start();
  });
  afterAll(async () => { await new Promise<void>(r => app.close(() => r())); await rm(directory, { recursive: true, force: true }); });

  it('salva as chaves localmente sem incluí-las na URL, HTML, manifest ou health', async () => {
    const response = await post({ config: { st: 'http', r: ['480p'] }, tmdbKey: tmdb, torboxApiKey: torbox });
    expect(response.status).toBe(201);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    firstPath = (await response.json()).path;
    expect(firstPath).toMatch(/^\/p_[a-f0-9]{48}\/manifest.json$/);
    for (const path of [firstPath, firstPath.replace('manifest.json', 'health'), firstPath.replace('manifest.json', 'configure')]) {
      const text = await (await fetch(base + path)).text();
      expect(text).not.toContain(tmdb);
      expect(text).not.toContain(torbox);
    }
    expect(JSON.parse(await readFile(file, 'utf8')).profiles[firstPath.split('/')[1]!].torboxApiKey).toBe(torbox);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await fetch(`${base}/.atlas-profiles.json`)).status).toBe(404);
  });

  it('usa TMDB do perfil, só chama TorBox ao reproduzir e mantém as contas separadas', async () => {
    const other = await post({ config: { st: 'http' }, torboxApiKey: 'different-torbox-key' });
    const otherPath = (await other.json()).path;
    const selected: string[] = [];
    for (const path of [firstPath, otherPath]) {
      const data = await (await fetch(base + path.replace('manifest.json', 'stream/movie/tt1234567.json'))).json();
      expect(data.streams).toHaveLength(1);
      selected.push(data.streams[0].url);
      expect(data.streams[0].url).not.toContain('private');
    }
    expect(resolveVideo).not.toHaveBeenCalled();
    expect(resolveMeta.mock.calls[0]![1]).toMatchObject({ tmdbKey: tmdb });
    const second = await fetch(selected[1]!, { redirect: 'manual' });
    expect(second.headers.get('location')).toBe('https://cdn.test/second.mkv');
    const first = await fetch(selected[0]!, { redirect: 'manual' });
    expect(first.headers.get('location')).toBe('https://cdn.test/first.mkv');
  });

  it('reabre depois de reiniciar e mantém chaves quando os campos ficam vazios', async () => {
    await new Promise<void>(r => app.close(() => r()));
    store = await ProfileStore.open(file);
    await start();
    expect((await fetch(base + firstPath)).status).toBe(200);
    const updated = await post({ profileId: firstPath.split('/')[1], config: { st: 'p2p' }, tmdbKey: '', torboxApiKey: '' });
    expect(updated.status).toBe(201);
    const path = (await updated.json()).path;
    const profile = store.get(path.split('/')[1]);
    expect(profile).toMatchObject({ torboxApiKey: torbox, config: { tmdbKey: tmdb, streamType: 'p2p' } });
    expect(path).toBe(firstPath);
  });

  it('bloqueia gravação por outras origens, sem token e por host de DNS rebinding', async () => {
    expect((await post({ config: {} }, { Origin: 'https://external.test' })).status).toBe(403);
    expect((await post({ config: {} }, { 'X-Config-Token': '' })).status).toBe(403);
    const untrusted = await new Promise<string>((resolve, reject) => {
      const req = request(`${base}/configure`, { headers: { Host: 'evil.test' } }, response => {
        let text = ''; response.setEncoding('utf8'); response.on('data', chunk => { text += chunk; }); response.on('end', () => resolve(text));
      });
      req.on('error', reject); req.end();
    });
    expect(untrusted).not.toContain(csrf);
    expect(untrusted).toContain('"canSave":false');
    expect((await fetch(`${base}/api/profiles`)).status).toBe(403);
    expect((await fetch(`${base}/p_${'f'.repeat(48)}/manifest.json`)).status).toBe(404);
    expect((await fetch(`${base}/p_invalid/stream/movie/tt1234567.json`)).status).toBe(404);
  });

  it('rejeita JSON, chaves e tamanhos inválidos sem ecoar credenciais', async () => {
    const invalid = await post({ config: {}, torboxApiKey: 'Bearer secret-test' });
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).not.toContain('secret-test');
    expect((await post({ config: {}, tmdbKey: 'a'.repeat(33000) })).status).toBe(413);
    expect((await post({ config: [], torboxApiKey: torbox })).status).toBe(400);
    const malformed = await fetch(`${base}/api/profiles`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', 'X-Config-Token': csrf }, body: '{private-broken' });
    expect(malformed.status).toBe(400);
    expect(await malformed.text()).not.toContain('private-broken');
  });

  it('gravações simultâneas não apagam perfis e arquivo corrompido não é sobrescrito', async () => {
    const [a, b] = await Promise.all([store.save({ config: normalizeConfig(), torboxApiKey: '' }), store.save({ config: normalizeConfig(), torboxApiKey: '' })]);
    const reopened = await ProfileStore.open(file);
    expect(reopened.get(a)).toBeDefined();
    expect(reopened.get(b)).toBeDefined();
    const broken = join(directory, 'broken.json');
    await writeFile(broken, '{private-broken');
    await expect(ProfileStore.open(broken)).rejects.toThrow('nenhum perfil foi sobrescrito');
    expect(await readFile(broken, 'utf8')).toBe('{private-broken');
  });
});
