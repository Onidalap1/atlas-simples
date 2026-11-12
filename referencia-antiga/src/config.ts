import { normalizeAddonUrl } from './addon-url.js';
import { SITE_IDS, type SiteId } from './providers/sites.js';
import {PUBLIC_CHANNELS,type PublicChannel} from './providers/public-channels.js';

/**
 * Configuração embutida na URL (base64url de um JSON com chaves curtas),
 * no mesmo estilo do Pipe. Mantida para links antigos e uso interno.
 *
 * A tela atual salva um perfil privado no servidor e usa seu identificador na URL.
 */
export interface Config {
  onlyCached: boolean;
  prioritizeInstant: boolean;
  preferHttp:boolean;
  hideReadyP2P:boolean;
  allowPreparation: boolean;
  episodeOrder: 'strict' | 'cinemeta';
  torrentSites: SiteId[]; // sites — busca direta nos sites selecionados
  httpSources: ('thenkiri'|'telegram-public')[];
  telegramPublicChannels: PublicChannel[];
  overrideTorrentSites?: boolean; // sitesOnly — a seleção do perfil substitui os sites gerais
  upstreamAddons: string[]; // adns — URLs completas dos manifests das fontes
  excludedResolutions: string[]; // r
  excludedQualities: string[]; // q
  excludedCodecs: string[]; // c
  excludedVisuals: string[]; // v
  excludedAudio: string[]; // a
  excludedLanguages: string[]; // el
  excludedProviders: string[]; // p
  languagePriority: string[]; // l
  requiredAudioLanguages: string[]; // al — OR obrigatório; vazio não restringe áudio
  contentLanguagePolicy:'all'|'portuguese-with-asian-subtitles';
  minSeeders?: number; // ms
  maxSizeGb?: number; // s
  maxResultsPerQuality?: number; // m
  excludeUnknownSize: boolean; // u
  streamType: 'all' | 'http' | 'p2p'; // st
  limitHttp?: number; // lh
  limitP2P?: number; // lp
  torrentSort: 'quality' | 'seeders' | 'size'; // ts
  /** chave TMDB (v3 ou token v4) — fica na URL de configuração; nunca registrar em log */
  tmdbKey?: string; // tk
}

const SHORT = {
  excludedResolutions: 'r',
  excludedQualities: 'q',
  excludedCodecs: 'c',
  excludedVisuals: 'v',
  excludedAudio: 'a',
  excludedLanguages: 'el',
  excludedProviders: 'p',
  languagePriority: 'l',
  requiredAudioLanguages: 'al',
} as const;

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : [];

const posNum = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Normaliza qualquer objeto (chaves curtas ou longas) em um Config válido. */
export function normalizeConfig(input?: unknown): Config {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const lists = Object.fromEntries(
    Object.entries(SHORT).map(([long, short]) => [long, strList(o[short] ?? o[long])]),
  ) as Pick<Config, keyof typeof SHORT>;
  const st = o.st ?? o.streamType;
  const unknownSize = o.u ?? o.excludeUnknownSize;
  const cfg: Config = {
    ...lists,
    contentLanguagePolicy:(o.cp??o.contentLanguagePolicy)==='portuguese-with-asian-subtitles'?'portuguese-with-asian-subtitles':'all',
    onlyCached: (o.onlyCached ?? o.oc) === true,
    prioritizeInstant: (o.prioritizeInstant ?? o.pi) !== false,
    preferHttp:(o.preferHttp??o.ph)===true,
    hideReadyP2P:(o.hideReadyP2P??o.hp)===true,
    allowPreparation: (o.allowPreparation ?? o.ap) === true,
    episodeOrder: (o.episodeOrder ?? o.eo) === 'cinemeta' ? 'cinemeta' : 'strict',
    torrentSites: [...new Set(strList(o.sites ?? o.torrentSites).filter((s): s is SiteId => SITE_IDS.includes(s as SiteId)))],
    httpSources: [...new Set(strList(o.hs ?? o.httpSources).filter((s):s is 'thenkiri'|'telegram-public'=>s==='thenkiri'||s==='telegram-public'))],
    telegramPublicChannels: PUBLIC_CHANNELS.filter(s=>strList(o.tc??o.telegramPublicChannels).includes(s)),
    upstreamAddons: [...new Set(strList(o.adns ?? o.upstreamAddons).map(normalizeAddonUrl).filter((u): u is string => !!u))].slice(0, 10),
    excludeUnknownSize: unknownSize === true || unknownSize === 1,
    streamType: st === 'http' || st === 'p2p' ? st : 'all',
    torrentSort: (o.ts ?? o.torrentSort) === 'seeders' ? 'seeders' : (o.ts ?? o.torrentSort) === 'size' ? 'size' : 'quality',
  };
  const ms = posNum(o.ms ?? o.minSeeders);
  const s = posNum(o.s ?? o.maxSizeGb);
  const m = posNum(o.m ?? o.maxResultsPerQuality);
  const lh = posNum(o.lh ?? o.limitHttp);
  const lp = posNum(o.lp ?? o.limitP2P);
  if (ms !== undefined) cfg.minSeeders = ms;
  if (s !== undefined) cfg.maxSizeGb = s;
  if (m !== undefined) cfg.maxResultsPerQuality = m;
  if (lh !== undefined) cfg.limitHttp = lh;
  if (lp !== undefined && Number.isSafeInteger(lp)) cfg.limitP2P = lp;
  const tk = o.tk ?? o.tmdbKey;
  if (o.sitesOnly === true || o.overrideTorrentSites === true) cfg.overrideTorrentSites = true;
  if (typeof tk === 'string' && /^[\w.-]{8,600}$/.test(tk.trim())) cfg.tmdbKey = tk.trim();
  return cfg;
}

const b64urlEncode = (s: string): string => Buffer.from(s, 'utf8').toString('base64url');

/** Config -> segmento de URL ('' quando tudo é padrão). */
export function encodeConfig(cfg: Config): string {
  const out: Record<string, unknown> = {};
  if(cfg.onlyCached) out.oc=true;
  if(!cfg.prioritizeInstant) out.pi=false;
  if(cfg.preferHttp)out.ph=true;
  if(cfg.hideReadyP2P)out.hp=true;
  if(cfg.allowPreparation) out.ap=true;
  if(cfg.episodeOrder === 'cinemeta') out.eo='cinemeta';
  if (cfg.torrentSites.length) out.sites = cfg.torrentSites;
  if (cfg.httpSources.length) out.hs = cfg.httpSources;
  if (cfg.telegramPublicChannels.length || cfg.httpSources.includes('telegram-public')) out.tc = cfg.telegramPublicChannels;
  if(cfg.contentLanguagePolicy!=='all')out.cp=cfg.contentLanguagePolicy;
  if (cfg.overrideTorrentSites) out.sitesOnly = true;
  if (cfg.upstreamAddons.length) out.adns = cfg.upstreamAddons;
  for (const [long, short] of Object.entries(SHORT)) {
    const v = cfg[long as keyof typeof SHORT];
    if (v.length) out[short] = v;
  }
  if (cfg.minSeeders) out.ms = cfg.minSeeders;
  if (cfg.maxSizeGb) out.s = cfg.maxSizeGb;
  if (cfg.maxResultsPerQuality) out.m = cfg.maxResultsPerQuality;
  if (cfg.excludeUnknownSize) out.u = true;
  if (cfg.streamType !== 'all') out.st = cfg.streamType;
  if (cfg.limitHttp) out.lh = cfg.limitHttp;
  if (cfg.limitP2P) out.lp = cfg.limitP2P;
  if (cfg.torrentSort !== 'quality') out.ts = cfg.torrentSort;
  if (cfg.tmdbKey) out.tk = cfg.tmdbKey;
  return Object.keys(out).length ? b64urlEncode(JSON.stringify(out)) : '';
}

/** Segmento de URL -> Config. Segmento inválido cai no padrão (nunca lança). */
export function decodeConfig(segment: string): Config {
  const t = segment.trim();
  if (!t) return normalizeConfig();
  try {
    return normalizeConfig(JSON.parse(Buffer.from(t, 'base64url').toString('utf8')));
  } catch {
    return normalizeConfig();
  }
}

/** Variantes de português pedidas na configuração (prioridade ou não excluídas). Padrão: Brasil. */
export function ptVariants(cfg: Config): ('pt-BR' | 'pt-PT')[] {
  const prio = cfg.languagePriority.map((l) => l.toLowerCase());
  const out: ('pt-BR' | 'pt-PT')[] = [];
  const wantsBr = prio.length === 0 || prio.some((l) => l === 'portuguese' || l === 'portuguese (brazil)');
  const wantsPt = prio.some((l) => l === 'portuguese' || l === 'portuguese (portugal)');
  if (wantsBr || !wantsPt) out.push('pt-BR');
  if (wantsPt) out.push('pt-PT');
  return out;
}
