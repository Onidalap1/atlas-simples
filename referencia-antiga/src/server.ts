import { identity } from './identity.js';
import { traces, streamDecision, bindStream, mediaEvidence, event, safeText } from './trace.js';
import {NativeIndexWarmup} from './native-warmup.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { handleStream, type HandlerDeps, type SearchDiagnostic } from './handler.js';
import { buildManifest } from './manifest.js';
import { providers } from './providers/index.js';
import { decodeConfig, encodeConfig, normalizeConfig } from './config.js';
import { randomBytes } from 'node:crypto';
import { streamLanguages } from './languages.js';
import { siteStatuses, SITES } from './providers/sites.js';
import { TorBoxError, TorBox, cachedVideo, type PreparationSnapshot } from './torbox.js';
import { selectionIsCurrent } from './episode-mapping.js';
import type { Stream, StreamQuery } from './types.js';
import { isProfileId, type ProfileStore } from './profiles.js';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import {thenkiriClient, validHttpSelection, type HttpSelection} from './providers/thenkiri.js';
import {weiClient,validWeiSelection,type WeiSelection} from './providers/wei.js';
import type {AddonAccess} from './addon-access.js';
import type {TelegramAccount} from './telegram-account.js';
import {parseStremioId} from './ids.js';
import {resolveMeta} from './meta.js';
import {byteRange,telegramContentType,TelegramMediaError,type TelegramSelection} from './telegram-media.js';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {subtitleRequest,type SubtitleClient} from './subtitles.js';
const RESERVED = new Set(['manifest.json', 'addon.manifest.json', 'configure', 'stream', 'subtitles', 'subtitle-file', 'diagnose', 'health', 'playback-status', 'play', 'http-play', 'telegram-play', 'api', 'assets', 'favicon.ico']);
const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
};
export const loopbackAddress=(address:string|undefined):boolean=>!!address&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);
function send(res: ServerResponse, code: number, body: string, type: string, cors = true): void {
    res.writeHead(code, { ...(cors ? CORS : {}), 'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', ...(type.startsWith('text/html') ? { 'Content-Security-Policy': "frame-ancestors 'none'" } : {}) });
    res.end(body);
}
type TorBoxClient = Pick<TorBox, 'resolve'> & Partial<Pick<TorBox, 'inspect' | 'inspectPreparation'>>;
export interface PlaybackDiagnostic {
    requestId: string;
    requestedAt: string;
    method: string;
    id?: string;
    source?: string;
    state: 'resolving' | 'available' | 'streaming' | 'redirect' | 'delivered' | 'pending' | 'failed' | 'expired' | 'unsupported-method';
    status?: number;
    durationMs: number;
    reason?: TorBoxError['reason'];
    retryAt?:string;
    preparation?: PreparationSnapshot;
}
export interface AppRuntime {
    subtitles?:SubtitleClient;
    telegramAccount?:TelegramAccount;
    torbox?: TorBoxClient;
    publicBaseUrl?: string;
    profiles?: ProfileStore;
    torboxFactory?: (key: string) => TorBoxClient;
    onPlayback?: (diagnostic: PlaybackDiagnostic) => void;
    onAddonAccess?: (diagnostic:AddonAccess)=>void;
}
export function createApp(deps: HandlerDeps = { providers }, runtime: AppRuntime = {}) {
    const subtitleTickets=new Map<string,{profileId:string;epoch:number;fileId:number;until:number;link?:Promise<string>}>();
    const nativeWarmup=deps.nativeWarmup??new NativeIndexWarmup();
    deps={...deps,nativeWarmup};
    const telegramTickets=new Map<string,{selection:TelegramSelection;profileId:string;epoch:number;until:number;query:StreamQuery}>();
    const httpTickets=new Map<string,{selection:HttpSelection|WeiSelection;until:number;profileId:string;epoch:number;query:StreamQuery}>();
    const tickets = new Map<string, {
        stream: Stream;
        query: StreamQuery;
        until: number;
        profileId: string;
        epoch: number;
        allowPreparation: boolean;
        torbox: TorBoxClient;
    }>();
    const epochs = new Map<string, number>();
    const validProfile = (id: string, epoch: number) => !id.startsWith('p_') || !!runtime.profiles?.get(id) && (epochs.get(id) || 0) === epoch;
    const profileClients = new Map<string, TorBoxClient>();
    const searches = new Map<string, SearchDiagnostic>();
    const playback = new Map<string, PlaybackDiagnostic>();
    const selectedTickets = new Map<string, { token: string; requestId: string }>();
    const recordPlayback = (profileId:string|undefined, diagnostic:PlaybackDiagnostic, startsAttempt = false) => {
        if(profileId!==undefined){
            if(playback.size>=1000&&!playback.has(profileId))playback.delete(playback.keys().next().value!);
            const previous=playback.get(profileId);
            if (!previous || previous.requestId === diagnostic.requestId || startsAttempt || diagnostic.state === 'resolving' || diagnostic.state === 'unsupported-method') playback.set(profileId, diagnostic);
        }
        try { runtime.onPlayback?.(diagnostic); }
        catch { console.error('Falha ao registrar o diagnóstico de reprodução.'); }
    };
    const csrf = randomBytes(32).toString('hex');
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]', ...Object.values(networkInterfaces()).flatMap(list => (list ?? []).map(a => a.address))]);
    const trustedHost = (req: IncomingMessage) => {
        try {
            return localHosts.has(new URL(`http://${req.headers.host}`).hostname);
        }
        catch {
            return false;
        }
    };
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        const requestedPath=(req.url??'').split('?')[0]??'';
        if(/(?:^|\/)manifest\.json(?:\/|$)|(?:^|\/)addon\.manifest\.json(?:\/|$)/i.test(requestedPath)){
            res.once('finish',()=>{
                const first=requestedPath.split('/').filter(Boolean)[0]??'';
                const missing=first.startsWith('p_')&&!runtime.profiles?.get(first);
                const status=res.statusCode;
                try{runtime.onAddonAccess?.({at:new Date().toISOString(),status,reason:status>=200&&status<300?'available':status===404&&missing?'profile-missing':status===405?'method-not-supported':status>=500?'internal-error':'path-unrecognized',method:req.method==='GET'||req.method==='HEAD'||req.method==='OPTIONS'?req.method:'other',client:loopbackAddress(req.socket.remoteAddress)?'local':'network'});}catch{/* Diagnostics do not affect addon responses. */}
            });
        }
        // O formulário e a API de gravação não permitem leitura por outras origens.
        if(requestedPath==='/api/telegram'){
            const reply=(code:number,data:unknown)=>send(res,code,JSON.stringify(data),'application/json',false);
            if(!loopbackAddress(req.socket.remoteAddress)||!trustedHost(req)||req.headers.origin!==`http://${req.headers.host}`||req.headers['x-config-token']!==csrf||req.headers['sec-fetch-site']==='cross-site')return reply(403,{error:'Abra a configuração pelo endereço 127.0.0.1 neste computador.'});
            if(req.method!=='POST')return reply(405,{error:'Use o formulário local.'});
            if(!runtime.telegramAccount||!runtime.profiles)return reply(503,{error:'A conexão Telegram não está disponível neste serviço.'});
            if(!req.headers['content-type']?.startsWith('application/json'))return reply(415,{error:'Formato inválido.'});
            try{
                let size=0;const chunks:Buffer[]=[];for await(const chunk of req){size+=chunk.length;if(size>8192)return reply(413,{error:'Pedido muito grande.'});chunks.push(Buffer.from(chunk));}
                const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
                const profile=typeof body?.profileId==='string'?runtime.profiles.get(body.profileId):undefined;
                if(!profile)return reply(404,{error:'Salve e abra um perfil existente primeiro.'});
                const id=body.profileId;const tg=runtime.telegramAccount;let data:unknown;
                switch(body.action){
                    case 'status':data={...tg.status(id),channels:tg.channels(id),destinations:tg.destinations(id),search:tg.latest(id)};break;
                    case 'begin':data=await tg.begin(id,body);break;
                    case 'answer':data=tg.answer(id,body.step,body.value);break;
                    case 'cancel':await tg.cancel(id);data=tg.status(id);break;
                    case 'channels':data={channels:await tg.refreshChannels(id),...tg.status(id)};break;
                    case 'select':data={channels:await tg.select(id,body.channels),...tg.status(id),destinations:tg.destinations(id),search:tg.latest(id)};break;
                    case 'authorize-destination':{const result=await tg.authorizeDestination(id,body.token);data={...result,...tg.status(id),destinations:tg.destinations(id),search:tg.latest(id)};break;}
                    case 'disconnect':data={...await tg.disconnect(id),destinations:tg.destinations(id),search:tg.latest(id)};break;
                    case 'search':{
                        if(typeof body.id!=='string'||body.id.length>100||!['movie','series','anime'].includes(body.type))return reply(400,{error:'Informe o tipo e o ID de catálogo, com temporada e episódio para séries.'});
                        const parsed=parseStremioId(body.type,body.id);if(!parsed)return reply(400,{error:'ID de catálogo inválido.'});
                        const controller=new AbortController();const disconnect=()=>{if(!res.writableEnded)controller.abort();};res.once('close',disconnect);
                        try{const query=await(deps.resolve??resolveMeta)(parsed,{...deps.metaOptions,...(profile.config.tmdbKey?{tmdbKey:profile.config.tmdbKey}:{})});if(runtime.profiles.get(id)!==profile)return reply(409,{error:'Perfil alterado. Reabra a configuração.'});await tg.search(id,query,profile.config,controller.signal);data={search:tg.latest(id),destinations:tg.destinations(id),...tg.status(id)};}finally{res.removeListener('close',disconnect);}break;
                    }
                    default:return reply(400,{error:'Ação inválida.'});
                }
                return reply(200,data);
            }catch{return reply(400,{error:'Não foi possível concluir a operação. Confira a etapa, os dados e a conexão. Se houver uma busca em andamento, aguarde. Nenhum código ou senha deve ser enviado pelo chat.'});}
        }
        if (req.url?.split('?')[0] === '/api/profiles') {
            const reply = (code: number, data: unknown) => send(res, code, JSON.stringify(data), 'application/json', false);
            if(req.method==='GET'){
                if(!runtime.profiles)return reply(503,{error:'O armazenamento de perfis não está ativo.'});
                if(!loopbackAddress(req.socket.remoteAddress)||!trustedHost(req)||req.headers['x-config-token']!==csrf||req.headers['sec-fetch-site']==='cross-site'||req.headers.origin!==undefined&&req.headers.origin!==`http://${req.headers.host}`)
                    return reply(403,{error:'Abra Meus perfis neste computador, pelo endereço 127.0.0.1.'});
                return reply(200,{profiles:runtime.profiles.summaries().map(p=>({...p,lastSearchAt:searches.get(p.id)?.requestedAt??null}))});
            }
            if (req.method !== 'POST')
                return reply(405, { error: 'Use o formulário de configuração.' });
            if (!runtime.profiles)
                return reply(503, { error: 'O armazenamento de perfis não está ativo.' });
            if (!trustedHost(req) || req.headers.origin !== `http://${req.headers.host}` || req.headers['x-config-token'] !== csrf || req.headers['sec-fetch-site'] === 'cross-site')
                return reply(403, { error: 'Reabra a configuração pelo endereço local mostrado no terminal.' });
            if (!req.headers['content-type']?.startsWith('application/json'))
                return reply(415, { error: 'Formato inválido.' });
            try {
                let size = 0;
                const chunks: Buffer[] = [];
                for await (const chunk of req) {
                    size += chunk.length;
                    if (size > 32768)
                        return reply(413, { error: 'Configuração muito grande.' });
                    chunks.push(Buffer.from(chunk));
                }
                const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                if (body && !['save', 'new', 'rotate', 'delete', undefined].includes(body.action))
                    return reply(400, { error: 'Acao invalida.' });
                if (!body || typeof body !== 'object' || !body.config || typeof body.config !== 'object' || Array.isArray(body.config))
                    return reply(400, { error: 'Configuração inválida.' });
                const previous = typeof body.profileId === 'string' ? runtime.profiles.get(body.profileId) : undefined;
                if (['delete', 'rotate'].includes(body.action) && !previous)
                    return reply(400, { error: 'Escolha um perfil existente.' });
                if (body.profileId && !previous)
                    return reply(404, { error: 'Perfil não encontrado.' });
                for (const key of [body.tmdbKey, body.torboxApiKey])
                    if (key !== undefined && (typeof key !== 'string' || (key.trim() && !/^[\w.-]{8,600}$/.test(key.trim()))))
                        return reply(400, { error: 'Confira as chaves: use apenas a chave ou o token, sem espaços ou prefixo Bearer.' });
                const config = normalizeConfig(body.config);
                if(body.profileName!==undefined&&(typeof body.profileName!=='string'||body.profileName.trim().length>60||/[\u0000-\u001f\u007f]/.test(body.profileName)))return reply(400,{error:'Use um nome com até 60 caracteres, sem quebras de linha.'});
                // Campos de chave separados: não aceitamos chaves ocultas em body.config.
                delete config.tmdbKey;
                const tmdbKey = body.tmdbKey?.trim() || previous?.config.tmdbKey;
                if (tmdbKey)
                    config.tmdbKey = tmdbKey;
                const existing = body.action === 'new' ? undefined : body.profileId;
                const profileName=body.profileName===undefined?previous?.name:body.profileName.trim()||undefined;
                if(previous&&['delete','rotate'].includes(body.action))await runtime.telegramAccount?.disconnect(body.profileId);
                const id = await runtime.profiles.save({ config, torboxApiKey: body.torboxApiKey?.trim() || previous?.torboxApiKey || '', ...(profileName?{name:profileName}:{}) }, existing, body.action === 'delete' ? 'delete' : body.action === 'rotate' ? 'rotate' : 'save');
                if (existing) {
                    runtime.telegramAccount?.profileUpdated(existing);
                    epochs.set(existing, (epochs.get(existing) || 0) + 1);
                    profileClients.delete(existing);
                    searches.delete(existing);
                    searches.delete(existing + ':test');
                    playback.delete(existing);
                    selectedTickets.delete(existing);
                    for (const [token, ticket] of tickets)
                        if (ticket.profileId === existing)
                            tickets.delete(token);
                    for(const [token,ticket] of httpTickets)if(ticket.profileId===existing)httpTickets.delete(token);
                }
                if (body.action === 'delete')
                    return reply(200, { deleted: true });
                return reply(201, { path: `/${id}/manifest.json` });
            }
            catch {
                return reply(400, { error: 'Não foi possível salvar. Confira os dados e a permissão de gravação da pasta (máximo de 100 perfis).' });
            }
        }
        if (req.method === 'OPTIONS')
            return send(res, 204, '', 'text/plain');
        const subtitlePath=/^\/subtitle-file\/([a-f\d]{48})$/.exec(new URL(req.url??'/', 'http://localhost').pathname);
        if(subtitlePath){
            if(!['GET','HEAD'].includes(req.method??''))return send(res,405,'Method not allowed','text/plain');
            const ticket=subtitleTickets.get(subtitlePath[1]!);
            if(!ticket||ticket.until<=Date.now()||!validProfile(ticket.profileId,ticket.epoch)||!runtime.subtitles)return send(res,410,'Seleção de legenda expirada.','text/plain; charset=utf-8');
            // HEAD must not consume a subtitle download quota.
            if(req.method==='HEAD')return send(res,200,'','application/octet-stream');
            try{
                ticket.link??=runtime.subtitles.download(ticket.fileId,AbortSignal.timeout(8000)).catch(error=>{ticket.link=undefined;throw error;});
                const url=await ticket.link;
                if(ticket.until<=Date.now()||!validProfile(ticket.profileId,ticket.epoch))return send(res,410,'Seleção de legenda expirada.','text/plain; charset=utf-8');
                res.writeHead(302,{...CORS,Location:url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end();
            }catch{return send(res,502,'Não foi possível obter a legenda. Confira acesso e cota do serviço.','text/plain; charset=utf-8');}
        }
        const telegramPath=/^\/telegram-play\/([a-f\d]{48})$/.exec(new URL(req.url??'/', 'http://localhost').pathname);
        if(telegramPath){
            if(!['GET','HEAD'].includes(req.method??''))return send(res,405,'Method not allowed','text/plain');
            const ticket=telegramTickets.get(telegramPath[1]!);
            if(!ticket||ticket.until<=Date.now()||!validProfile(ticket.profileId,ticket.epoch)||!runtime.telegramAccount)return send(res,410,'Seleção expirada. Refaça a busca.','text/plain; charset=utf-8');
            const controller=new AbortController();
            const disconnect=()=>{if(!res.writableEnded)controller.abort();};res.once('close',disconnect);
            const diagnostic={requestId:randomBytes(8).toString('hex'),requestedAt:new Date().toISOString(),method:req.method!,id:ticket.query.rawId,source:'Telegram conectado'};const started=Date.now();
            try{
                recordPlayback(ticket.profileId,{...diagnostic,state:'resolving',durationMs:0});
                const file=await runtime.telegramAccount.open(ticket.profileId,ticket.selection,controller.signal);
                if(!validProfile(ticket.profileId,ticket.epoch))throw new TelegramMediaError('expired');
                const etag='"'+telegramPath[1]+'"';
                const range=byteRange(req.method==='HEAD'||req.headers['if-range']&&req.headers['if-range']!==etag?undefined:req.headers.range,file.size);
                if(!range){res.setHeader('Content-Range',`bytes */${file.size}`);return send(res,416,'Intervalo de bytes inválido.','text/plain; charset=utf-8');}
                const status=range.partial?206:200;
                const headers={...CORS,'Access-Control-Expose-Headers':'Accept-Ranges, Content-Range, Content-Length, ETag','Content-Type':telegramContentType(file.filename),'Content-Length':range.end-range.start+1,'Accept-Ranges':'bytes','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',ETag:etag,...(range.partial?{'Content-Range':`bytes ${range.start}-${range.end}/${file.size}`}:{})};
                if(req.method==='HEAD'){res.writeHead(status,headers);res.end();recordPlayback(ticket.profileId,{...diagnostic,state:'available',status,durationMs:Date.now()-started});return;}
                const iterator=file.read(range.start,range.end,controller.signal)[Symbol.asyncIterator]();
                try{
                    // Permission/fetch errors remain HTTP errors until the first bounded chunk is ready.
                    const first=await iterator.next();if(first.done)throw new TelegramMediaError('unavailable');
                    if(!validProfile(ticket.profileId,ticket.epoch))throw new TelegramMediaError('expired');
                    res.writeHead(status,headers);
                    recordPlayback(ticket.profileId,{...diagnostic,state:'streaming',status,durationMs:Date.now()-started});
                    await pipeline(Readable.from((async function*(){yield first.value;for(;;){const next=await iterator.next();if(next.done)return;yield next.value;}})()),res,{signal:controller.signal});
                    recordPlayback(ticket.profileId,{...diagnostic,state:'delivered',status,durationMs:Date.now()-started});
                }finally{await iterator.return?.(undefined);}
                return;
            }catch(error){
                const code=error instanceof TelegramMediaError?error.status:502;
                recordPlayback(validProfile(ticket.profileId,ticket.epoch)?ticket.profileId:undefined,{...diagnostic,state:code===410?'expired':'failed',status:code,durationMs:Date.now()-started});
                if(res.destroyed||controller.signal.aborted)return;
                if(res.headersSent){res.destroy();return;}
                return send(res,code,error instanceof TelegramMediaError?error.message:'Não foi possível ler o arquivo no Telegram. Tente novamente ou escolha outra fonte.','text/plain; charset=utf-8');
            }finally{controller.abort();res.removeListener('close',disconnect);}
        }
        const httpPath=/^\/http-play\/([a-f\d]{48})$/.exec(new URL(req.url??'/', 'http://localhost').pathname);
        if(httpPath){
            if(!['GET','HEAD'].includes(req.method||''))return send(res,405,'Method not allowed','text/plain');
            const ticket=httpTickets.get(httpPath[1]!);
            if(!ticket||ticket.until<Date.now()||!validProfile(ticket.profileId,ticket.epoch))return send(res,410,'Link expirado. Refaca a busca.','text/plain; charset=utf-8');
            const started=Date.now();const diagnostic={requestId:randomBytes(8).toString('hex'),requestedAt:new Date().toISOString(),method:req.method!,id:ticket.query.rawId,source:ticket.selection.source==='wei'?'Wei / Pixeldrain':'Thenkiri / DramaKey'};
            const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(new DOMException('Prazo da fonte','TimeoutError')),20000);
            const disconnect=()=>{if(!res.writableEnded)controller.abort();};res.once('close',disconnect);
            try{
                recordPlayback(ticket.profileId,{...diagnostic,state:'resolving',durationMs:0});
                const url=ticket.selection.source==='wei'?await(deps.wei??weiClient).resolve(ticket.selection,controller.signal):await(deps.thenkiri??thenkiriClient).resolve(ticket.selection,controller.signal);
                if(!validProfile(ticket.profileId,ticket.epoch))return send(res,410,'Perfil alterado. Refaca a busca.','text/plain');
                recordPlayback(ticket.profileId,{...diagnostic,state:'redirect',status:302,durationMs:Date.now()-started});
                res.writeHead(302,{...CORS,Location:url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});return res.end();
            }catch{
                if(!validProfile(ticket.profileId,ticket.epoch))return send(res,410,'Perfil alterado. Refaca a busca.','text/plain');
                recordPlayback(ticket.profileId,{...diagnostic,state:'failed',status:502,durationMs:Date.now()-started});
                return send(res,502,'Nao foi possivel abrir esta fonte HTTP. Refaca a selecao ou escolha outra opcao.','text/plain; charset=utf-8');
            }finally{clearTimeout(timeout);res.removeListener('close',disconnect);}
        }
        if (req.method !== 'GET') {
            const token=/^\/play\/([a-f\d]{48})$/.exec(new URL(req.url??'/', 'http://localhost').pathname)?.[1];
            if(token){const ticket=tickets.get(token);recordPlayback(ticket?.profileId,{requestId:randomBytes(8).toString('hex'),requestedAt:new Date().toISOString(),method:safeText(req.method||'unknown',20),...(ticket?{id:ticket.query.rawId,source:safeText(ticket.stream.provider,60)}:{}),state:'unsupported-method',status:405,durationMs:0});}
            return send(res, 405, 'Method not allowed', 'text/plain');
        }
        try {
            const path = new URL(req.url ?? '/', 'http://localhost').pathname;
            const segs = path.split('/').filter(Boolean);
            // /[config]/<rota>
            const cfg = segs[0] && !RESERVED.has(segs[0]) ? (segs.shift() as string) : '';
            const [route, type, idFile] = segs;
            if(!cfg&&route==='favicon.ico'&&segs.length===1){
                res.writeHead(302,{Location:'/assets/atlas-mascot-rounded-v1.png','Cache-Control':'no-store'});return res.end();
            }
            if(!cfg&&route==='assets'&&segs.length===2&&['atlas-mascot.png','atlas-mascot-rounded-v1.png','atlas-icon.svg','telegram-configure.js'].includes(type||'')){
                const data=await readFile(fileURLToPath(new URL('./assets/'+type,import.meta.url)));res.writeHead(200,{'Content-Type':type!.endsWith('.js')?'text/javascript; charset=utf-8':type!.endsWith('.svg')?'image/svg+xml':'image/png','Access-Control-Allow-Origin':'*','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});return res.end(data);
            }
            if (!cfg && route === 'play' && type && segs.length === 2) {
                const ticket = tickets.get(type);
                const started=Date.now();
                const diagnostic={requestId:randomBytes(8).toString('hex'),requestedAt:new Date(started).toISOString(),method:'GET',...(ticket?{id:ticket.query.rawId,source:safeText(ticket.stream.provider,60)}:{})};
                const report=(state:PlaybackDiagnostic['state'],status?:number,reason?:TorBoxError['reason'],startsAttempt=false)=>recordPlayback(ticket&&validProfile(ticket.profileId,ticket.epoch)?ticket.profileId:undefined,{...diagnostic,state,status,...(reason?{reason}:{}),durationMs:Date.now()-started},startsAttempt);
                if (!ticket || ticket.until < Date.now() || !validProfile(ticket.profileId, ticket.epoch)) {
                    report('expired',404,undefined,true);
                    return send(res, 404, 'Link expirado. Consulte os streams novamente.', 'text/plain; charset=utf-8');
                }
                try {
                    report('resolving');
                    if (selectedTickets.size >= 1000 && !selectedTickets.has(ticket.profileId)) selectedTickets.delete(selectedTickets.keys().next().value!);
                    selectedTickets.set(ticket.profileId, { token: type, requestId: diagnostic.requestId });
                    const url = await ticket.torbox.resolve(ticket.stream.magnet!, String(ticket.stream.extra?.infoHash), ticket.query.season, ticket.query.episode, ticket.stream.display?.release || ticket.stream.name, ticket.allowPreparation,{mapping:ticket.stream.episodeSelection,workNames:ticket.stream.workNames,canonicalNames:ticket.stream.workCanonicalNames});
                    if (!validProfile(ticket.profileId, ticket.epoch)) {
                        report('expired',410);
                        return send(res, 410, 'Perfil alterado ou revogado. Consulte os streams novamente.', 'text/plain');
                    }
                    report('redirect',302);
                    res.writeHead(302, { ...CORS, Location: url, 'Cache-Control': 'no-store' });
                    return res.end();
                }
                catch (error) {
                    report(error instanceof TorBoxError&&error.status===503?'pending':'failed',error instanceof TorBoxError?error.status:502,error instanceof TorBoxError?error.reason:undefined);
                    const last = playback.get(ticket.profileId);
                    if (error instanceof TorBoxError && error.preparation && last?.requestId === diagnostic.requestId)
                        playback.set(ticket.profileId, { ...last, preparation: error.preparation });
                    if(error instanceof TorBoxError&&error.retryAt&&last?.requestId===diagnostic.requestId)playback.set(ticket.profileId,{...(playback.get(ticket.profileId)??last),retryAt:new Date(error.retryAt).toISOString()});
                    if (error instanceof TorBoxError && error.status === 503)
                        res.setHeader('Retry-After', '15');
                    return send(res, error instanceof TorBoxError ? error.status : 502, error instanceof TorBoxError ? error.message : 'Falha ao resolver o stream no TorBox.', 'text/plain; charset=utf-8');
                }
            }
            const profile = isProfileId(cfg) ? runtime.profiles?.get(cfg) : undefined;
            if (cfg.startsWith('p_') && !profile)
                return send(res, 404, 'Perfil não encontrado.', 'text/plain; charset=utf-8');
            const epoch = epochs.get(cfg) || 0;
            const config = profile?.config ?? decodeConfig(cfg);
            const segment = profile ? encodeConfig(config) : cfg;
            if (profile?.torboxApiKey && !profileClients.has(cfg))
                profileClients.set(cfg, (runtime.torboxFactory ?? (key => new TorBox(key)))(profile.torboxApiKey));
            const torbox = profile?.torboxApiKey ? profileClients.get(cfg) : runtime.torbox;
            const sites = config.overrideTorrentSites ? config.torrentSites : [...new Set([...(deps.torrentSites ?? []), ...config.torrentSites])];
            const telegramStatus=profile&&runtime.telegramAccount?runtime.telegramAccount.status(cfg):undefined;
            const telegramConfigured=!!telegramStatus?.connected&&(telegramStatus.selected??0)>0;
            const count = deps.providers.length + (deps.upstreamAddons?.length ?? 0) + config.upstreamAddons.length + sites.length+config.httpSources.length+Number(telegramConfigured);
            if (route === 'playback-status' && segs.length === 1) {
                const reply = (code: number, data: unknown) => send(res, code, JSON.stringify(data), 'application/json', false);
                if (!trustedHost(req) || req.headers['x-config-token'] !== csrf || req.headers['sec-fetch-site'] === 'cross-site' || req.headers.origin !== undefined && req.headers.origin !== `http://${req.headers.host}`)
                    return reply(403, { error: 'Reabra a configuração neste servidor.' });
                const selection = selectedTickets.get(cfg);
                const ticket = selection && tickets.get(selection.token);
                if (!selection || !ticket || ticket.until < Date.now() || !validProfile(cfg, ticket.epoch) || playback.get(cfg)?.requestId !== selection.requestId)
                    return reply(409, { reason: 'selection-expired' });
                if (req.headers['x-playback-request'] !== selection.requestId)
                    return reply(409, { reason: 'selection-changed' });
                if (!ticket.torbox.inspectPreparation) return reply(501, { reason: 'status-unavailable' });
                try {
                    const preparation = await ticket.torbox.inspectPreparation(String(ticket.stream.extra?.infoHash), ticket.query.season, ticket.query.episode, ticket.stream.display?.release || ticket.stream.name, { mapping: ticket.stream.episodeSelection, workNames: ticket.stream.workNames, canonicalNames: ticket.stream.workCanonicalNames });
                    const last = playback.get(cfg);
                    if (!validProfile(cfg, ticket.epoch) || last?.requestId !== selection.requestId)
                        return reply(409, { reason: 'selection-expired' });
                    playback.set(cfg, { ...last, preparation });
                    return reply(200, { preparation });
                } catch (error) {
                    const last = playback.get(cfg);
                    if (last?.requestId === selection.requestId) playback.set(cfg, { ...last, preparation: undefined });
                    return reply(502, { reason: error instanceof TorBoxError ? error.reason ?? 'communication-failed' : 'communication-failed' });
                }
            }
            if ((route === 'manifest.json' || route === 'addon.manifest.json') && segs.length === 1)
                return send(res, 200, JSON.stringify(buildManifest(count > 0, trustedHost(req) ? `http://${req.headers.host}` : runtime.publicBaseUrl ? new URL(runtime.publicBaseUrl).origin : undefined,!!profile&&!!runtime.subtitles)), 'application/json');
            if(route==='subtitles'&&(segs.length===3||segs.length===4)&&type&&idFile){
                if(!profile||!runtime.subtitles)return send(res,200,JSON.stringify({subtitles:[]}),'application/json');
                const extra=segs.length===4?segs[3]:undefined;
                if(extra&&!extra.endsWith('.json')||!extra&&!idFile.endsWith('.json'))return send(res,400,'Pedido de legenda inválido.','text/plain; charset=utf-8');
                const query=parseStremioId(type,extra?idFile:idFile.slice(0,-5));
                const request=query?subtitleRequest(query,extra?.slice(0,-5)??''):undefined;
                if(!request)return send(res,200,JSON.stringify({subtitles:[]}),'application/json');
                const origin=trustedHost(req)?`http://${req.headers.host}`:runtime.publicBaseUrl?new URL(runtime.publicBaseUrl).origin:undefined;
                if(!origin)return send(res,400,'Endereço local indisponível.','text/plain; charset=utf-8');
                const controller=new AbortController();const disconnected=()=>{if(!res.writableEnded)controller.abort();};res.once('close',disconnected);
                try{
                    const matches=await runtime.subtitles.search(request,controller.signal);
                    if(!validProfile(cfg,epoch))return send(res,410,'Perfil alterado.','text/plain; charset=utf-8');
                    const subtitles=matches.slice(0,10).map(match=>{
                        for(const [token,ticket]of subtitleTickets)if(ticket.until<=Date.now())subtitleTickets.delete(token);
                        if(subtitleTickets.size>=200)subtitleTickets.delete(subtitleTickets.keys().next().value!);
                        const token=randomBytes(24).toString('hex');subtitleTickets.set(token,{profileId:cfg,epoch,fileId:match.fileId,until:Date.now()+300000});
                        return{id:token,lang:match.lang,label:`${match.label} · hash indicado pela fonte`,url:origin+'/subtitle-file/'+token};
                    });
                    return send(res,200,JSON.stringify({subtitles}),'application/json');
                }catch{return send(res,502,JSON.stringify({subtitles:[],error:'Serviço de legendas indisponível.'}),'application/json');}finally{controller.abort();res.removeListener('close',disconnected);}
            }
            if (route === 'health' && segs.length === 1)
                return send(res, 200, JSON.stringify({ ...identity, status: 'ok', discoveryCache:deps.nativeCache?{enabled:true,...deps.nativeCache.stats()}:{enabled:false}, lastTest: searches.get(cfg + ':test') ?? null, lastPlayback: playback.get(cfg)??null, configuredSources: count, torrentSites: sites, torboxConfigured: !!torbox, lastSearch: searches.get(cfg) ?? null, siteStatusesScope: 'process-history', siteStatuses: siteStatuses().filter(s => sites.includes(s.id)) }), 'application/json');
            if (route === 'configure' && segs.length === 1) {
                let html = await readFile(fileURLToPath(new URL('./configure.html', import.meta.url)), 'utf8');
                const publicConfig = { ...config };
                delete publicConfig.tmdbKey;
                const initial = JSON.parse(Buffer.from(encodeConfig(publicConfig), 'base64url').toString('utf8') || '{}');
                const port = new URL(`http://${req.headers.host ?? '127.0.0.1:7001'}`).port;
                const bound = (server.address() as AddressInfo | null)?.address;
                const ips = bound === '0.0.0.0' || bound === '::'
                    ? ['127.0.0.1', ...Object.values(networkInterfaces()).flatMap(list => (list ?? []).filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address))]
                    : bound && !bound.includes(':') ? [bound] : ['127.0.0.1'];
                const addresses = [...new Set(ips)].map(ip => `http://${ip}${port ? ':' + port : ''}`);
                const bootstrap = { identity, initial, telegramConfigured, availableSites: Object.values(SITES).map(s => ({ id: s.id, name: s.name, experimental: s.experimental })), serverSites: deps.torrentSites ?? [], profileId: profile ? cfg : '', profileName:profile?.name||'', canManageProfiles:!!runtime.profiles&&trustedHost(req)&&loopbackAddress(req.socket.remoteAddress), tmdbConfigured: !!config.tmdbKey || !!deps.metaOptions?.tmdbKey, torboxConfigured: !!torbox, canSave: !!runtime.profiles && trustedHost(req), csrf: trustedHost(req) ? csrf : '', addresses };
                html = html.replace('/*SERVER_BOOTSTRAP*/ null', () => JSON.stringify(bootstrap).replaceAll('<', '\\u003c'));
                return send(res, 200, html, 'text/html; charset=utf-8', false);
            }
            if ((route === 'stream' || route === 'diagnose') && type && idFile && segs.length === 3 && idFile.endsWith('.json')) {
                let requestReport: SearchDiagnostic | undefined;
                const body = await handleStream(segment, type, idFile, {
                    ...deps,
                    indexFirst:route!=='diagnose'&&deps.indexFirst!==false,
                    ...(profile&&runtime.telegramAccount&&telegramConfigured?{telegramAccountSearch:(query:StreamQuery,signal:AbortSignal)=>runtime.telegramAccount!.streams(cfg,query,config,signal)}:{}),
                    onSearch: diagnostic => {
                        const entry = { ...diagnostic, origin: route === 'diagnose' ? 'test' as const : 'app' as const, torboxConfigured: !!torbox };
                        requestReport = entry;
                        if (!validProfile(cfg, epoch))
                            return;
                        const historyKey = route === 'diagnose' ? cfg + ':test' : cfg;
                        if (searches.size >= 1000 && !searches.has(historyKey))
                            searches.delete(searches.keys().next().value!);
                        // Pedidos simultâneos não substituem a consulta mais recente por uma antiga.
                        const previous = searches.get(historyKey);
                        if (!previous || previous.requestedAt <= diagnostic.requestedAt)
                            searches.set(historyKey, entry);
                        deps.onSearch?.(entry);
                    },
                    prepareStreams: async (streams, query) => {
                        const selected = await (deps.prepareStreams?.(streams, query) ?? streams);
                        const origin = runtime.publicBaseUrl ?? `http://${req.headers.host ?? '127.0.0.1:7001'}`;
                        const prepared=selected.flatMap(stream=>{
                            if(stream.telegramSource){
                                if(!profile||!runtime.telegramAccount||stream.telegramSource.source!=='telegram-account')return[];
                                for(const[key,ticket]of telegramTickets)if(ticket.until<=Date.now())telegramTickets.delete(key);
                                if(telegramTickets.size>=1000)telegramTickets.delete(telegramTickets.keys().next().value!);
                                const token=randomBytes(24).toString('hex');telegramTickets.set(token,{selection:stream.telegramSource,profileId:cfg,epoch,query,until:Date.now()+6*60*60000});
                                const direct:Stream={...stream,url:new URL(`/telegram-play/${token}`,origin).href};bindStream(stream,direct);return[direct];
                            }
                            if(!stream.httpSource)return[stream];
                            if(stream.httpSource.source==='wei'){
                                if(!config.httpSources.includes('telegram-public')||!config.telegramPublicChannels.includes('weifansub')||!validWeiSelection(stream.httpSource))return[];
                            }else if(!config.httpSources.includes('thenkiri')||!validHttpSelection(stream.httpSource))return[];
                            for(const [key,ticket]of httpTickets)if(ticket.until<Date.now())httpTickets.delete(key);
                            if(httpTickets.size>=1000)httpTickets.delete(httpTickets.keys().next().value!);
                            const token=randomBytes(24).toString('hex');httpTickets.set(token,{selection:stream.httpSource,query,profileId:cfg,epoch,until:Date.now()+6*60*60000});
                            const direct:Stream={...stream,url:new URL(`/http-play/${token}`,origin).href,extra:{...stream.extra,behaviorHints:{notWebReady:true,filename:stream.httpSource.filename,...(stream.sizeBytes?{videoSize:stream.sizeBytes}:{})}}};bindStream(stream,direct);return[direct];
                        });
                        if (!validProfile(cfg, epoch))
                            return [];
                        if (!torbox) {
                            if (!config.onlyCached)
                                return prepared;
                            return prepared.filter(stream => {
                                if (!stream.magnet || !stream.extra?.infoHash)
                                    return true;
                                const trace = traces.getStore();
                                if (trace)
                                    trace.rejected.TORBOX_NOT_CONFIGURED = (trace.rejected.TORBOX_NOT_CONFIGURED || 0) + 1;
                                streamDecision(stream, 'availability', 'TORBOX_NOT_CONFIGURED', 'rejected');
                                return false;
                            });
                        }
                        const hashes = prepared.filter(s => s.magnet && typeof s.extra?.infoHash === 'string').map(s => s.extra!.infoHash as string);
                        const availability = torbox.inspect && hashes.length ? await torbox.inspect(hashes).catch(() => { event('availability', 'TORBOX_UNAVAILABLE', 'unknown'); return new Map(); }) : new Map();
                        if (!validProfile(cfg, epoch))
                            return [];
                        return prepared.flatMap(stream => {
                            if(stream.episodeSelection&&!selectionIsCurrent(stream.episodeSelection)){streamDecision(stream,'episode','MAPPING_STALE','rejected');return [];}
                            if (!stream.magnet || !stream.extra?.infoHash)
                                return [stream];
                            const token = randomBytes(24).toString('hex');
                            for (const [key, ticket] of tickets)
                                if (ticket.until < Date.now())
                                    tickets.delete(key);
                            if (tickets.size >= 1000)
                                tickets.delete(tickets.keys().next().value!);
                            tickets.set(token, { stream, query, torbox, profileId: cfg, epoch, allowPreparation: config.allowPreparation && !config.onlyCached, until: Date.now() + 6 * 60 * 60000 });
                            const { infoHash, sources, fileIdx, ...extra } = stream.extra;
                            const cached = availability.get(String(infoHash));
                            const file = cachedVideo(cached, query.season, query.episode, stream.display?.release || stream.name,{mapping:stream.episodeSelection,workNames:stream.workNames,canonicalNames:stream.workCanonicalNames});
                            streamDecision(stream, 'availability', file ? 'VIDEO_CONFIRMED' : cached?.cached === false ? 'UNCACHED' : 'AVAILABILITY_UNKNOWN', file ? 'accepted' : 'unknown');
                            const trace = traces.getStore();
                            if (trace) {
                                const state = file ? 'instant' : cached?.cached === false ? 'uncached' : 'unknown';
                                trace.counts[state] = (trace.counts[state] || 0) + 1;
                            }
                            if (config.onlyCached && !file) {
                                if (trace)
                                    trace.rejected['CACHE_NOT_CONFIRMED'] = (trace.rejected['CACHE_NOT_CONFIRMED'] || 0) + 1;
                                tickets.delete(token);
                                streamDecision(stream, 'availability', 'CACHE_NOT_CONFIRMED', 'rejected');
                                return [];
                            }
                            if (cached?.cached && cached.files?.length && !file) {
                                if (trace)
                                    trace.rejected['VIDEO_NOT_FOUND'] = (trace.rejected['VIDEO_NOT_FOUND'] || 0) + 1;
                                tickets.delete(token);
                                streamDecision(stream, 'file', 'VIDEO_NOT_FOUND', 'rejected');
                                return [];
                            }
                            if (cached?.cached === false && !config.allowPreparation) {
                                if (trace)
                                    trace.rejected['PREPARATION_DISABLED'] = (trace.rejected['PREPARATION_DISABLED'] || 0) + 1;
                                tickets.delete(token);
                                streamDecision(stream, 'availability', 'PREPARATION_DISABLED', 'rejected');
                                return stream.seasonPack || stream.requiresFileSelection ? [] : [stream];
                            }
                            // Only the selected episode filename contributes this indication.
                            // File names are not inspection of embedded audio tracks.
                            const fileLanguages = file ? streamLanguages(undefined, file.filename, stream.provider) : [];
                            const direct: Stream = { ...stream, url: new URL(`/play/${token}`, origin).href,
                                nativeSelection:{infoHash:String(infoHash),...(Number.isSafeInteger(fileIdx)&&Number(fileIdx)>=0?{fileIdx:Number(fileIdx)}:{})},
                                languages: [...new Set([...(stream.languages ?? []), ...fileLanguages])],
                                ...(fileLanguages.length ? { mediaHints: [...(stream.mediaHints ?? []), ...fileLanguages.map(language => ({ kind: 'audio' as const, language, provider: stream.provider, source: 'filename' as const }))] } : {}),
                                // O tamanho total de um pacote não é o tamanho do episódio.
                                ...((stream.seasonPack || stream.requiresFileSelection) ? { sizeBytes: undefined } : {}),
                                ...(file?.sizeBytes ? { sizeBytes: file.sizeBytes } : {}),
                                ...(stream.display ? { display: { ...stream.display, allowPreparation: config.allowPreparation && !config.onlyCached, ...(file ? { filename: file.filename } : {}),
                                        torbox: file ? 'instant' : cached?.cached === false && config.allowPreparation ? 'prepare' : 'unknown',
                                        ...((stream.seasonPack || stream.requiresFileSelection) ? { episode: `T${query.season}E${query.episode}${stream.episodeSelection ? ` → ${stream.episodeSelection.order==='absolute'?`absoluto ${stream.episodeSelection.absolute}`:`TMDB T${stream.episodeSelection.targetSeason}E${stream.episodeSelection.targetEpisode}`} (mapa verificado)` : ''} — ${file ? 'episódio confirmado no cache' : 'arquivo será verificado ao selecionar'}` } : {}) } } : {}),
                                extra: { ...extra,
                                    ...((stream.seasonPack || stream.requiresFileSelection) ? { title: `T${query.season}E${query.episode} — episódio da temporada completa\n${typeof extra.title === 'string' ? extra.title : stream.name}` } : {}),
                                    name: `[TorBox] ${stream.provider} ${stream.resolution ?? ''}`.trim(), behaviorHints: { ...(typeof extra.behaviorHints === 'object' ? extra.behaviorHints : {}), notWebReady: true } } };
                            bindStream(stream, direct);
                            mediaEvidence(direct, Array.isArray(stream.extra?.languages) && stream.extra.languages.some(v => typeof v === 'string' && !!v.trim()));
                            return stream.seasonPack || stream.requiresFileSelection || config.onlyCached ? [direct] : [direct, stream];
                        });
                    },
                });
                if (!validProfile(cfg, epoch))
                    return send(res, 410, JSON.stringify({ error: 'PROFILE_REVOKED' }), 'application/json');
                return send(res, 200, JSON.stringify(route === 'diagnose' ? { report: requestReport } : body), 'application/json');
            }
            if (path === '/') {
                res.writeHead(302, { Location: '/configure' });
                return res.end();
            }
            return send(res, 404, 'Not found', 'text/plain');
        }
        catch {
            return send(res, 500, JSON.stringify({ streams: [] }), 'application/json');
        }
    });
    server.once('close',()=>{subtitleTickets.clear();nativeWarmup.close();void runtime.telegramAccount?.close();});
    return server;
}
