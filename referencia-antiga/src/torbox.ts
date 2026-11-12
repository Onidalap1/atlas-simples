import { createHash } from 'node:crypto';
import { absoluteEpisodeMatches, absoluteEpisodeNumbers, episodeMatches, hasEpisodeNumber, multipleEpisodes, seasonNumbers } from './torrents.js';
import { selectionIsCurrent, type FileSelectionContext } from './episode-mapping.js';
import { continuationConflict,partOrCourConflict } from './work-match.js';
import {retryAfter} from './source-policy.js';
const API = 'https://api.torbox.app/v1/api';
type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
export interface CachedTorrent {
    cached: boolean;
    files: unknown[];
}
export interface CachedVideo {
    filename: string;
    sizeBytes?: number;
}
const videoName = (f: Obj): string => String(f.short_name ?? f.name ?? '');
const workIdentity = (filename:string, names:string[]|undefined):number => {
    if(!names?.length)return 0;
    const components=filename.split(/[\\/]/);
    if(components.length>1){const scores=components.filter((part,i)=>i===components.length-1||hasEpisodeNumber(part)||seasonNumbers(part).length>0).map(part=>workIdentity(part,names));return scores.some(s=>s<0)?-1:Math.max(0,...scores);}
    const normalized=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    const leaf=filename.split(/[\\/]/).at(-1)!.replace(/^\[[^\]]+\][ ._-]*/,'');
    const prefix=normalized(leaf.replace(/\.(?:mkv|mp4|m4v|avi|mov|ts|webm)$/i,'').split(/\bS\d{1,3}(?=E|\b)|\b\d{1,3}x\d+|\b\d{1,3}(?:st|nd|rd|th|[ªºa])?[ .-]*(?:temporada|season)\b|\bseason[ ._-]*\d+|\b(?:absolute|episode|epis[oó]dio|ep|e)[ ._-]*\d+|[ ._]-[ .]*\d{1,4}|\b(?:19|20)\d{2}\b|\b\d{3,4}p\b|\b(?:web[ ._-]*dl|webrip|bluray|bdrip|x264|x265|hevc)\b/i)[0]!);
    if(!prefix||/^(?:video|movie|film|filme|file|episode|episodio|sample|main|\d+)$/.test(prefix))return 0;
    const technical=(suffix:string)=>!suffix.replace(/\b(?:directors?|cut|extended|edition|unrated|remastered|remaster|theatrical|special|final|imax|proper|repack|internal|readnfo|dual|audio|dublado|legendado|complete|pt|br|ptbr|multi|uncut)\b/g,'').trim();
    return names.map(normalized).some(n=>n===prefix||prefix.startsWith(n+' ')&&technical(prefix.slice(n.length+1)))?1:-1;
};
const videoFiles = (files: unknown, season?: number, episode?: number, release = '', context:FileSelectionContext = {}): Obj[] => {
    const mapped=context.mapping;
    if(mapped && (mapped.requested.season!==season||mapped.requested.episode!==episode||!Number.isSafeInteger(mapped.targetEpisode)||mapped.targetEpisode<1))return [];
    const targetSeason=mapped?.order==='tmdb-aired'?mapped.targetSeason:season;
    const targetEpisode=mapped?mapped.targetEpisode:episode;
    const matches=(name:string)=>mapped?.order==='absolute'?absoluteEpisodeMatches(name,mapped.absolute!):episodeMatches(name,targetSeason,targetEpisode);
    if (targetSeason !== undefined && seasonNumbers(release).some(s=>s!==targetSeason))return [];
    if (episode !== undefined && hasEpisodeNumber(release) && !matches(release))
        return [];
    // Count all main videos before discarding conflicting episode/season evidence.
    const main = !Array.isArray(files) ? [] : files.filter(obj).filter(f => !f.zipped && /\.(mkv|mp4|m4v|avi|mov|ts|webm)$/i.test(videoName(f)) && !/(?:\b|_)(sample|trailer|extras?)(?:\b|_)/i.test(String(f.name || '') + ' ' + videoName(f))).sort((a, b) => Number(b.size ?? 0) - Number(a.size ?? 0));
    const safe = main.filter(f => {
        const names = [String(f.name || ''), String(f.short_name || '')];
        return names.every(n => !n.split(/[\\/]/).some(part=>continuationConflict(part,context.canonicalNames??context.workNames??[])||partOrCourConflict(part,context.canonicalNames??context.workNames??[])||(mapped?.order==='absolute'&&absoluteEpisodeNumbers(part).length>0&&!absoluteEpisodeMatches(part,mapped.absolute!))||(episode!==undefined&&mapped?.order!=='absolute'&&!hasEpisodeNumber(part)&&absoluteEpisodeNumbers(part).length>0)) && workIdentity(n,context.workNames)>=0 && (mapped?.order==='absolute'?seasonNumbers(n).length===0:targetSeason === undefined || seasonNumbers(n).every(s => s === targetSeason)) && (episode === undefined || !hasEpisodeNumber(n) || matches(n)) && !multipleEpisodes(n));
    });
    if (episode === undefined) {
        if(context.workNames?.length&&main.length>1)return safe.filter(f=>[String(f.name||''),String(f.short_name||'')].some(n=>workIdentity(n,context.workNames)>0));
        return safe;
    }
    const exact = safe.filter(f => [String(f.name || ''), String(f.short_name || '')].some(matches));
    if (exact.length)
        return exact;
    if (!mapped && !multipleEpisodes(release) && main.length === 1 && safe.length === 1 && ![String(safe[0]!.name || ''), String(safe[0]!.short_name || '')].some(hasEpisodeNumber) && episodeMatches(release, season, episode))
        return safe;
    return [];
};
/** A lista de cache não garante que o episódio pedido esteja presente. */
export function cachedVideo(entry: CachedTorrent | undefined, season?: number, episode?: number, release = '', context:FileSelectionContext = {}): CachedVideo | undefined {
    if (!entry?.cached)
        return;
    const file = videoFiles(entry.files, season, episode, release, context)[0];
    if (!file)
        return;
    const size = file.size;
    return { filename: videoName(file).split(/[\\/]/).pop()!, ...(typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? { sizeBytes: size } : {}) };
}
export type TorBoxReason = 'preparing' | 'waiting-for-seeders' | 'file-unconfirmed' | 'mapping-expired'
    | 'download-paused'
    | 'access-denied' | 'rate-limited' | 'service-unavailable' | 'communication-failed'
    | 'invalid-response' | 'operation-rejected';
export class TorBoxError extends Error {
    constructor(message: string, public readonly status = 502, public readonly reason?: TorBoxReason, public readonly preparation?: PreparationSnapshot, public readonly retryAt?:number) { super(message); }
}
export interface PreparationSnapshot {
    state: 'ready' | 'preparing' | 'waiting-for-seeders' | 'paused' | 'file-unconfirmed' | 'not-in-account' | 'mapping-expired' | 'unknown';
    observedAt: string;
    progress?: number;
    seeders?: number;
}
export function selectVideoFile(files: unknown, season?: number, episode?: number, release = '', context:FileSelectionContext = {}): number {
    if (!Array.isArray(files))
        throw new TorBoxError('TorBox ainda não disponibilizou os arquivos.', 503, 'file-unconfirmed');
    const ids=new Set<number>();
    for(const f of files.filter(obj)){
        if(Number.isSafeInteger(f.id)&&Number(f.id)>=0){if(ids.has(f.id as number))throw new TorBoxError('TorBox retornou identificadores de arquivo duplicados.');ids.add(f.id as number);}
    }
    const candidates = videoFiles(files, season, episode, release, context).filter(f => Number.isSafeInteger(f.id)&&Number(f.id)>=0);
    if (!candidates.length)
        throw new TorBoxError('Nenhum arquivo de vídeo correspondente ao filme/episódio foi encontrado.', 503, 'file-unconfirmed');
    return candidates[0]!.id as number;
}
function preparationSnapshot(item: Obj | undefined, season?: number, episode?: number, release = '', context: FileSelectionContext = {}): PreparationSnapshot {
    const snapshot: PreparationSnapshot = { state: 'not-in-account', observedAt: new Date().toISOString() };
    if (!item) return snapshot;
    if (typeof item.progress === 'number' && Number.isFinite(item.progress) && item.progress >= 0 && item.progress <= 1) snapshot.progress = item.progress;
    if (typeof item.seeds === 'number' && Number.isSafeInteger(item.seeds) && item.seeds >= 0) snapshot.seeders = item.seeds;
    if (item.download_finished === true || item.download_present === true) {
        try {
            selectVideoFile(item.files, season, episode, release, context);
            if (!Number.isSafeInteger(item.id)) throw new TorBoxError('TorBox retornou um identificador inválido.', 502, 'invalid-response');
            snapshot.state = 'ready';
        } catch (error) {
            if (!(error instanceof TorBoxError) || error.reason !== 'file-unconfirmed') throw error;
            snapshot.state = 'file-unconfirmed';
        }
    } else {
        const state = String(item.download_state ?? '');
        snapshot.state = /^stalled \(no seeds\)$/i.test(state) ? 'waiting-for-seeders'
            : /^paused$/i.test(state) ? 'paused'
            : /^(downloading|metaDL|checkingResumeData)$/i.test(state) ? 'preparing' : 'unknown';
    }
    return snapshot;
}
export class TorBox {
    private static recoveries = new WeakMap<typeof fetch, Map<string,number>>();
    private static adding = new Map<string, Promise<void>>();
    private pending = new Map<string, Promise<string>>();
    private preparationJobs = new Map<string, { until: number; job: Promise<PreparationSnapshot> }>();
    private cache = new Map<string, {
        value: CachedTorrent;
        until: number;
    }>();
    constructor(private readonly key: string, private readonly fetcher: typeof fetch = fetch, private readonly now:()=>number=Date.now) { }
    private accountRecovery():{states:Map<string,number>;scope:string} {
        let states=TorBox.recoveries.get(this.fetcher);
        if(!states){states=new Map();TorBox.recoveries.set(this.fetcher,states);}
        for(const[key,until]of states)if(until<=this.now())states.delete(key);
        return{states,scope:createHash('sha256').update(this.key).digest('hex')};
    }
    private limited(until:number):TorBoxError {
        return new TorBoxError('O TorBox limitou a quantidade de requisições. Aguarde antes de refazer a busca e tentar novamente.',502,'rate-limited',undefined,until);
    }
    /** Consulta somente um item já selecionado. Nunca cria torrent nem pede link de vídeo. */
    inspectPreparation(hash: string, season?: number, episode?: number, release = '', context: FileSelectionContext = {}): Promise<PreparationSnapshot> {
        const expired = () => !!context.mapping && !selectionIsCurrent(context.mapping);
        if (expired()) return Promise.resolve({ state: 'mapping-expired', observedAt: new Date().toISOString() });
        const scope = JSON.stringify([hash, season, episode, release, context]);
        const current = this.preparationJobs.get(scope);
        if (current && current.until > Date.now()) return current.job;
        let entry: { until: number; job: Promise<PreparationSnapshot> };
        const job = (async () => {
            const list = await this.request('/torrents/mylist?bypass_cache=true', AbortSignal.timeout(8000));
            if (expired()) return { state: 'mapping-expired' as const, observedAt: new Date().toISOString() };
            if (!Array.isArray(list) || list.some(item => !obj(item) || typeof item.hash !== 'string'))
                throw new TorBoxError('TorBox retornou uma lista que não pôde ser lida.', 502, 'invalid-response');
            return preparationSnapshot(list.filter(obj).find(item => String(item.hash).toLowerCase() === hash.toLowerCase()), season, episode, release, context);
        })().finally(() => { entry.until = Date.now() + 5000; });
        entry = { until: Date.now() + 15000, job };
        if (this.preparationJobs.size >= 100) this.preparationJobs.delete(this.preparationJobs.keys().next().value!);
        this.preparationJobs.set(scope, entry);
        return entry.job;
    }
    private async request(path: string, signal: AbortSignal, body?: URLSearchParams | {
        hashes: string[];
    }): Promise<unknown> {
        try {
            signal.throwIfAborted();
            const recovery=this.accountRecovery();
            const until=recovery.states.get(recovery.scope);
            if(until&&until>this.now())throw this.limited(until);
            const res = await this.fetcher(`${API}${path}`, {
                method: body ? 'POST' : 'GET', signal,
                headers: { Authorization: `Bearer ${this.key}`, ...(body ? { 'Content-Type': body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json' } : {}) },
                ...(body ? { body: body instanceof URLSearchParams ? body : JSON.stringify(body) } : {}),
            });
            if (res.status === 401 || res.status === 403)
                throw new TorBoxError('O acesso ao TorBox foi recusado; confira a chave e as permissões da conta.', 502, 'access-denied');
            if (res.status === 429) {
                const retryAt=Math.max(recovery.states.get(recovery.scope)??0,retryAfter(res.headers.get('retry-after'),this.now())??this.now()+30000);
                recovery.states.set(recovery.scope,retryAt);
                // A cloned response may await its other tee consumer; cancellation must not delay the safe error.
                void res.body?.cancel().catch(()=>{});
                throw this.limited(retryAt);
            }
            if (res.status >= 500)
                throw new TorBoxError('O TorBox apresentou uma falha no serviço. Aguarde e tente novamente.', 502, 'service-unavailable');
            if (!res.ok)
                throw new TorBoxError('O TorBox recusou a operação sem confirmar o motivo. Confira o estado da conta no serviço antes de tentar novamente.', 502, 'operation-rejected');
            // O corpo pode conter credenciais ou URLs pessoais; só motivos locais saem daqui.
            let value: unknown;
            try { value = await res.json(); }
            catch (error) {
                if (error instanceof SyntaxError)
                    throw new TorBoxError('O TorBox retornou uma resposta que não pôde ser lida. Aguarde e tente novamente.', 502, 'invalid-response');
                throw error;
            }
            if (!obj(value))
                throw new TorBoxError('O TorBox retornou uma resposta que não pôde ser lida. Aguarde e tente novamente.', 502, 'invalid-response');
            if (value.success === false || value.error)
                throw new TorBoxError('O TorBox recusou a operação sem confirmar o motivo. Confira o estado da conta no serviço antes de tentar novamente.', 502, 'operation-rejected');
            return value.data;
        }
        catch (error) {
            if (error instanceof TorBoxError)
                throw error;
            throw new TorBoxError('Não foi possível completar a comunicação com o TorBox. Confira a conexão e tente novamente.', 502, 'communication-failed');
        }
    }
    /** Consulta somente disponibilidade. Não adiciona, pausa nem exclui torrents da conta. */
    async inspect(hashes: string[]): Promise<Map<string, CachedTorrent>> {
        const unique = [...new Set(hashes.map(h => h.toLowerCase()).filter(h => /^[a-f\d]{40}$/.test(h)))].slice(0, 80);
        const out = new Map<string, CachedTorrent>();
        const missing: string[] = [];
        for (const hash of unique) {
            const entry = this.cache.get(hash);
            if (entry && entry.until > Date.now())
                out.set(hash, entry.value);
            else
                missing.push(hash);
        }
        if (!missing.length)
            return out;
        try {
            // O padrão da API omite files; o hash sozinho não confirma o episódio.
            const data = await this.request('/torrents/checkcached?format=list&list_files=true', AbortSignal.timeout(5000), { hashes: missing });
            if (!Array.isArray(data) || data.some(v => !obj(v) || typeof v.hash !== 'string' || !Array.isArray(v.files)))
                return out;
            const byHash = new Map(data.filter(obj).map(v => [String(v.hash).toLowerCase(), v]));
            for (const hash of missing) {
                const record = byHash.get(hash);
                const value: CachedTorrent = { cached: !!record, files: record ? record.files as unknown[] : [] };
                if (this.cache.size >= 500)
                    this.cache.delete(this.cache.keys().next().value!);
                this.cache.set(hash, { value, until: Date.now() + (value.cached ? 60000 : 20000) });
                out.set(hash, value);
            }
        }
        catch { /* Uma falha no diagnóstico do cache não elimina os resultados da busca. */ }
        return out;
    }
    resolve(magnet: string, hash: string, season?: number, episode?: number, release = '', allowPreparation = false, context:FileSelectionContext = {}): Promise<string> {
        const scope = JSON.stringify([hash,season,episode,release,allowPreparation,context]);
        const current = this.pending.get(scope);
        if (current)
            return current;
        const job = this.resolveOnce(magnet, hash, season, episode, release, allowPreparation,context).finally(() => this.pending.delete(scope));
        this.pending.set(scope, job);
        return job;
    }
    private async resolveOnce(magnet: string, hash: string, season?: number, episode?: number, release = '', allowPreparation = false, context:FileSelectionContext = {}): Promise<string> {
        if(context.mapping&&!selectionIsCurrent(context.mapping))throw new TorBoxError('O mapa de episódios expirou ou mudou. Faça uma nova busca.',503,'mapping-expired');
        const signal = AbortSignal.timeout(30000);
        const list = await this.request('/torrents/mylist?bypass_cache=true', signal);
        let item = Array.isArray(list) ? list.filter(obj).find(v => String(v.hash).toLowerCase() === hash) : undefined;
        if (!item) {
            if (!allowPreparation) {
                const cached = await this.inspect([hash]);
                if (!cachedVideo(cached.get(hash), season, episode, release,context))
                    throw new TorBoxError('Episodio nao confirmado no cache. Ative a preparacao explicitamente ou tente novamente.', 503,'file-unconfirmed');
            }
            const lock = createHash('sha256').update(this.key).update(hash).digest('hex');
            let adding = TorBox.adding.get(lock);
            if (!adding) {
                adding = (async () => {
                    const fresh = await this.request('/torrents/mylist?bypass_cache=true', signal);
                    if (Array.isArray(fresh) && fresh.some(v => obj(v) && String(v.hash).toLowerCase() === hash))
                        return;
                    await this.request('/torrents/createtorrent', signal, new URLSearchParams({ magnet }));
                })();
                TorBox.adding.set(lock, adding);
            }
            try {
                await adding;
            }
            finally {
                if (TorBox.adding.get(lock) === adding)
                    TorBox.adding.delete(lock);
            }
            const updated = await this.request('/torrents/mylist?bypass_cache=true', signal);
            item = Array.isArray(updated) ? updated.filter(obj).find(v => String(v.hash).toLowerCase() === hash) : undefined;
        }
        if (!item || (!item.download_finished && !item.download_present)) {
            const snapshot = preparationSnapshot(item, season, episode, release, context);
            if (snapshot.state === 'paused')
                throw new TorBoxError('O download está pausado no TorBox. Confira o estado no serviço ou escolha outra versão.', 503, 'download-paused', snapshot);
            if(item&&/stalled.*no seeds/i.test(String(item.download_state)))
                throw new TorBoxError('O download no TorBox está parado sem distribuidores ativos. Aguarde o serviço concluir e refaça a busca. O player não retoma automaticamente.',503,'waiting-for-seeders', snapshot);
            throw new TorBoxError('O vídeo ainda está em preparação no TorBox. Aguarde o serviço concluir e refaça a busca. O player não retoma automaticamente.', 503,'preparing', snapshot);
        }
        if (!Number.isSafeInteger(item.id))
            throw new TorBoxError('TorBox retornou um identificador inválido.');
        const file = selectVideoFile(item.files, season, episode, release,context);
        if(context.mapping&&!selectionIsCurrent(context.mapping))throw new TorBoxError('O mapa de episódios expirou ou mudou. Faça uma nova busca.',503,'mapping-expired');
        const params = new URLSearchParams({ token: this.key, torrent_id: String(item.id), file_id: String(file), zip_link: 'false' });
        const result = await this.request(`/torrents/requestdl?${params}`, signal);
        if (typeof result !== 'string' || !/^https?:\/\//i.test(result))
            throw new TorBoxError('TorBox não retornou um link de vídeo válido.');
        return result;
    }
}
