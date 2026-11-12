import { addonResourceUrl, normalizeAddonUrl } from '../addon-url.js';
import type { Provider, Stream, StreamQuery } from '../types.js';
import { streamLanguages } from '../languages.js';

type Obj = Record<string, unknown>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v : undefined;
const strings = (v: unknown): string[] | undefined => Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : undefined;
const number = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

function supports(manifest: Obj, q: StreamQuery): boolean {
  if (manifest.id === 'local.atlas-stream') return false; // Evita apontar o agregador para ele mesmo.
  const types = strings(manifest.types);
  if (types?.length && !types.includes(q.type)) return false;
  return Array.isArray(manifest.resources) && manifest.resources.some((r) => {
    if (r !== 'stream' && (!object(r) || r.name !== 'stream')) return false;
    const resource = object(r) ? r : {};
    const rt = strings(resource.types);
    const prefixes = strings(resource.idPrefixes) ?? strings(manifest.idPrefixes);
    return (!rt?.length || rt.includes(q.type)) && (!prefixes?.length || prefixes.some((p) => q.rawId.startsWith(p)));
  });
}

/** Preserva o objeto original; extrai somente metadados explícitos e tags comuns para os filtros. */
export function fromUpstream(raw: unknown, provider: string): Stream | null {
  if (!object(raw)) return null;
  const url = text(raw.url);
  const direct = url && /^https?:\/\//i.test(url) ? url : undefined;
  const hash = text(raw.infoHash);
  if (!direct && !hash && !text(raw.ytId) && !text(raw.externalUrl) && !object(raw.clientResolve)) return null;
  const hints = object(raw.behaviorHints) ? raw.behaviorHints : {};
  const label = [raw.name, raw.title, raw.description, hints.filename].filter((v) => typeof v === 'string').join(' ');
  const res = /\b(2160p|4k|1440p|1080p|720p|480p)\b/i.exec(label)?.[1]?.toLowerCase();
  const codec = /\b(?:x265|h[ .]?265|hevc)\b/i.test(label) ? 'x265'
    : /\b(?:x264|h[ .]?264|avc)\b/i.test(label) ? 'x264'
    : /\bav1\b/i.test(label) ? 'AV1' : /\bvp9\b/i.test(label) ? 'VP9' : undefined;
  const quality = /\bremux\b/i.test(label) ? 'BluRay REMUX' : /\bblu[ .-]?ray\b/i.test(label) ? 'BluRay'
    : /\bweb[ .-]?dl\b/i.test(label) ? 'WEB-DL' : /\bwebrip\b/i.test(label) ? 'WEBRip'
    : /\bhdtv\b/i.test(label) ? 'HDTV' : /\bdvdrip\b/i.test(label) ? 'DVDRip'
    : /\b(?:hd)?cam\b/i.test(label) ? 'CAM' : /\b(?:hd)?ts\b/i.test(label) ? 'TS' : undefined;
  const explicitAudio=strings(raw.audioLanguages)??strings(raw.languages);
  const langs = streamLanguages(explicitAudio, label, provider);
  const subtitleLanguages=strings(raw.subtitleLanguages)??(Array.isArray(raw.subtitles)?raw.subtitles.flatMap(s=>object(s)&&typeof s.lang==='string'?[s.lang]:[]):[]);
  const visuals = strings(raw.visuals) ?? [];
  if (!visuals.length) {
    if (/\bhdr10\+/i.test(label)) visuals.push('HDR10+');
    else if (/\bhdr(?:10)?\b/i.test(label)) visuals.push('HDR');
    if (/\b(?:dolby[ .]?vision|dovi|dv)\b/i.test(label)) visuals.push('Dolby Vision');
  }
  const audio = strings(raw.audio) ?? [];
  if (!audio.length) {
    if (/\batmos\b/i.test(label)) audio.push('Dolby Atmos');
    if (/\btruehd\b/i.test(label)) audio.push('Dolby TrueHD');
    if (/\b(?:ddp|eac3|e-ac-3)\b/i.test(label)) audio.push('Dolby Digital Plus (DDP)');
    if (/\b(?:dd|ac3|ac-3)\b/i.test(label)) audio.push('Dolby Digital (DD)');
    if (/\bdts(?:-hd)?\b/i.test(label)) audio.push('DTS');
    if (/\baac\b/i.test(label)) audio.push('AAC');
  }
  const size = /\b(\d+(?:[.,]\d+)?)\s*(TiB|GiB|MiB|TB|GB|MB)\b/i.exec(label);
  const sizePower = size?.[2]?.toLowerCase().startsWith('t') ? 4 : size?.[2]?.toLowerCase().startsWith('g') ? 3 : 2;
  const parsedSize = size?.[1] ? Number(size[1].replace(',', '.')) * 1024 ** sizePower : undefined;
  const seeds = /👤\s*(\d+)/u.exec(label)?.[1];
  return {
    provider, name: text(raw.title) ?? text(raw.description) ?? text(raw.name) ?? provider,
    ...(direct ? { url: direct } : {}),
    resolution: (text(raw.resolution) ?? res)?.toLowerCase().replace(/^2160p$/, '4k'),
    codec: text(raw.codec) ?? codec, quality: text(raw.quality) ?? quality,
    visuals, audio, languages: langs,subtitleLanguages,
    mediaHints:[...langs.map(language=>({kind:'audio' as const,language,provider,source:explicitAudio?.length?'provider-field' as const:'release-label' as const})),...subtitleLanguages.map(language=>({kind:'subtitle' as const,language,provider,source:'provider-field' as const}))],
    sizeBytes: number(raw.sizeBytes) ?? number(hints.videoSize) ?? parsedSize,
    seeders: number(raw.seeders) ?? (seeds ? Number(seeds) : undefined),
    extra: { ...raw },
  };
}

// Reutiliza o cache de manifests entre consultas; limita a retenção de configurações.
const providersByUrl = new Map<string, Provider>();
export function upstreamProvider(url: string): Provider {
  let provider = providersByUrl.get(url);
  if (!provider) {
    provider = createUpstreamProvider(url, providersByUrl.size);
    if (providersByUrl.size >= 100) providersByUrl.delete(providersByUrl.keys().next().value!);
    providersByUrl.set(url, provider);
  }
  return provider;
}

export function createUpstreamProvider(input: string, index = 0, fetcher: typeof fetch = fetch): Provider {
  const manifestUrl = normalizeAddonUrl(input);
  if (!manifestUrl) throw new Error('URL de addon inválida. Use http(s)://.../manifest.json');
  // URLs podem conter credenciais: nunca entram no nome público ou nas mensagens de erro.
  let cached: { value: Obj; until: number } | undefined;
  return {
    id: `addon-${index + 1}`,
    async search(query, signal) {
      let manifest = cached && cached.until > Date.now() ? cached.value : undefined;
      if (!manifest) {
        const res = await fetcher(manifestUrl, { signal });
        if (!res.ok) throw new Error('Fonte indisponível');
        const value: unknown = await res.json();
        if (!object(value)) throw new Error('Manifest inválido');
        manifest = value;
        cached = { value, until: Date.now() + 300_000 };
      }
      if (!supports(manifest, query)) return [];
      const res = await fetcher(addonResourceUrl(manifestUrl, query.type, query.rawId), { signal });
      if (!res.ok) throw new Error('Fonte indisponível');
      const body: unknown = await res.json();
      if (!object(body) || !Array.isArray(body.streams)) return [];
      const name = text(manifest.name) ?? `Addon ${index + 1}`;
      return body.streams.map((s) => fromUpstream(s, name)).filter((s): s is Stream => s !== null);
    },
  };
}
