import { identity } from './identity.js';
/**
 * Addon de streams. Os catálogos continuam a cargo dos addons do cliente.
 */
export function buildManifest(hasSources = false, assetOrigin?: string, subtitles = false): Record<string, unknown> {
  return {
    id: identity.id,
    version: identity.version,
    name: identity.name,
    description: 'Filmes, séries e animes em fontes brasileiras e internacionais. Reprodução pelo TorBox, com suas preferências de idioma e qualidade.',
    ...(assetOrigin ? { logo: new URL('/assets/atlas-mascot-rounded-v1.png', assetOrigin).href } : {}),
    resources: ['stream',...(subtitles?[{name:'subtitles',types:['movie','series'],idPrefixes:['tt']}]:[])],
    types: ['movie', 'series', 'anime'],
    catalogs: [],
    idPrefixes: ['tt', 'kitsu'],
    behaviorHints: { configurable: true, configurationRequired: !hasSources },
  };
}
