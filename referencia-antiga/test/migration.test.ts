import { it, expect } from 'vitest';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
it('migracao local consentida preserva origem e nao imprime chave, perfil ou URL', async () => {
    const source = await mkdtemp(join(tmpdir(), 'atlas-origem-'));
    const target = await mkdtemp(join(tmpdir(), 'atlas-destino-'));
    try {
        const original = JSON.stringify({ version: 1, profiles: { ['p_' + '1'.repeat(48)]: { config: { torrentSites: ['starck'], tmdbKey: 'ficticia-tmdb' }, torboxApiKey: 'ficticia-torbox' }, ['p_' + '2'.repeat(48)]: { config: { torrentSites: ['comando'] }, torboxApiKey: '' }, ['p_' + '3'.repeat(48)]: { config: { sites: ['starck'], sitesOnly: true }, torboxApiKey: '' } } });
        await writeFile(join(source, '.stream-hub-profiles.json'), original);
        await writeFile(join(source, 'addon.config.json'), JSON.stringify({ torrentSites: ['redetorrents'], upstreamAddons: ['https://example.test/manifest.json'], tmdbKey: 'geral-config-tmdb', torboxApiKey: 'geral-config-torbox' }));
        await writeFile(join(source, '.env'), 'TMDB_API_KEY=geral-env-tmdb\nTORBOX_API_KEY=geral-env-torbox\n');
        const args = ['--import', new URL('../node_modules/tsx/dist/loader.mjs', import.meta.url).href, fileURLToPath(new URL('../scripts/migrate.ts', import.meta.url)), '--from', source];
        const cancel = spawnSync(process.execPath, args, { cwd: target, input: 'n\n', encoding: 'utf8', windowsHide: true, timeout: 10000 });
        expect(cancel.status, cancel.stderr).toBe(0);
        await expect(readFile(join(target, '.atlas-profiles.json'))).rejects.toThrow();
        const result = spawnSync(process.execPath, args, { cwd: target, input: 's\n', encoding: 'utf8', windowsHide: true, timeout: 10000 });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).not.toMatch(/ficticia-|geral-env|p_[a-f0-9]{48}|\/manifest.json/);
        const data = JSON.parse(await readFile(join(target, '.atlas-profiles.json'), 'utf8'));
        expect(Object.values(data.profiles)).toMatchObject([
            { torboxApiKey: 'ficticia-torbox', config: { tmdbKey: 'ficticia-tmdb', torrentSites: ['redetorrents', 'starck'], overrideTorrentSites: true, upstreamAddons: ['https://example.test/manifest.json'] } },
            { torboxApiKey: 'geral-env-torbox', config: { tmdbKey: 'geral-env-tmdb', torrentSites: ['redetorrents', 'comando'], overrideTorrentSites: true } },
            { torboxApiKey: 'geral-env-torbox', config: { torrentSites: ['starck'], overrideTorrentSites: true } }
        ]);
        expect(await readFile(join(source, '.stream-hub-profiles.json'), 'utf8')).toBe(original);
    }
    finally {
        await rm(source, { recursive: true, force: true });
        await rm(target, { recursive: true, force: true });
    }
}, 25000);
it('origem antiga somente env preserva as fontes implicitas e Starck opcional', async () => {
    const source = await mkdtemp(join(tmpdir(), 'atlas-env-'));
    const target = await mkdtemp(join(tmpdir(), 'atlas-env-destino-'));
    try {
        await writeFile(join(source, '.env'), 'TMDB_API_KEY=ficticia-tmdb\nTORBOX_API_KEY=ficticia-torbox\nENABLE_STARCK=true\n');
        const args = ['--import', new URL('../node_modules/tsx/dist/loader.mjs', import.meta.url).href, fileURLToPath(new URL('../scripts/migrate.ts', import.meta.url)), '--from', source];
        const result = spawnSync(process.execPath, args, { cwd: target, input: 's\n', encoding: 'utf8', windowsHide: true, timeout: 10000 });
        expect(result.status, result.stderr).toBe(0);
        const data = JSON.parse(await readFile(join(target, '.atlas-profiles.json'), 'utf8'));
        expect(Object.values(data.profiles)).toMatchObject([{ torboxApiKey: 'ficticia-torbox', config: { tmdbKey: 'ficticia-tmdb', torrentSites: ['redetorrents', 'bludv', 'starck'], overrideTorrentSites: true } }]);
    }
    finally {
        await rm(source, { recursive: true, force: true });
        await rm(target, { recursive: true, force: true });
    }
}, 15000);
