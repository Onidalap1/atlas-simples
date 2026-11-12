import { randomBytes } from 'node:crypto';
import { readFile, writeFile, rename, unlink, copyFile } from 'node:fs/promises';
import { normalizeConfig, type Config } from './config.js';

export interface PrivateProfile { config: Config; torboxApiKey: string; name?:string; }
export const isProfileId = (id: string): boolean => /^p_[a-f0-9]{48}$/.test(id);

/** Private storage. Only the loopback/token-protected manager can list summaries. */
export class ProfileStore {
  private profiles: Record<string, PrivateProfile> = {};
  private writes: Promise<void> = Promise.resolve();
  private constructor(private readonly file: string) {}

  static async open(file: string): Promise<ProfileStore> {
    const store = new ProfileStore(file);
    try {
      const data = JSON.parse(await readFile(file, 'utf8'));
      if (data.version !== 1 || !data.profiles || typeof data.profiles !== 'object' || Array.isArray(data.profiles)) throw new Error();
      for (const [id, value] of Object.entries(data.profiles)) {
        const profile = value as PrivateProfile;
        if (!isProfileId(id) || !profile || typeof profile.torboxApiKey !== 'string' || !profile.config) throw new Error();
        store.profiles[id] = { config: normalizeConfig(profile.config), torboxApiKey: profile.torboxApiKey, ...(typeof profile.name==='string'?{name:profile.name.slice(0,60)}:{}) };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Não foi possível ler os perfis privados. Confira .atlas-profiles.json; nenhum perfil foi sobrescrito.');
    }
    return store;
  }

  get(id: string): PrivateProfile | undefined { return this.profiles[id]; }
  summaries(){return Object.entries(this.profiles).map(([id,p],i)=>({id,name:p.name||`Perfil ${i+1}`,sites:p.config.torrentSites.length+p.config.httpSources.length,tmdbConfigured:!!p.config.tmdbKey,torboxConfigured:!!p.torboxApiKey}));}

  async save(profile: PrivateProfile, existingId?: string, action: 'save' | 'rotate' | 'delete' = 'save'): Promise<string> {
    const operation = this.writes.then(async () => {
      if (!existingId && Object.keys(this.profiles).length >= 100) throw new Error('Limite de perfis atingido.');
      if (existingId && !this.profiles[existingId]) throw new Error('Perfil nao encontrado.');
      const id = existingId && action === 'save' ? existingId : `p_${randomBytes(24).toString('hex')}`;
      const next = { ...this.profiles, [id]: profile };
      if (existingId && action !== 'save') delete next[existingId];
      if (action === 'delete') delete next[id];
      const temporary = `${this.file}.${randomBytes(8).toString('hex')}.tmp`;
      try {
        try { await copyFile(this.file, this.file + '.backup'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
        await writeFile(temporary, JSON.stringify({ version: 1, profiles: next }, null, 2), { mode: 0o600, flag: 'wx' });
        await rename(temporary, this.file);
      } finally { await unlink(temporary).catch(() => {}); }
      this.profiles = next;
      return id;
    });
    this.writes = operation.then(() => {}, () => {});
    return operation;
  }
}
