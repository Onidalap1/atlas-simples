/** Tipo de conteúdo do Stremio. */
export type ContentType = 'movie' | 'series' | 'anime';
export interface WorkMedia {
  category:'anime'|'kdrama'|'cdrama'|'asian-drama'|'general'|'unknown';
  countries:string[];
  genres:string[];
  originalLanguages:string[];
  source:'cinemeta'|'kitsu'|'tmdb'|'tvmaze';
}

/** A returned metadata name; requested locale never proves the returned language. */
export interface TitleAlias {
  name: string;
  role: 'base' | 'localized' | 'original' | 'alternative';
  source: 'cinemeta' | 'kitsu' | 'tmdb' | 'tvmaze' | 'legacy';
  localeRequested?: string;
  country?: string;
  type?: string;
}

/** Pedido já resolvido a partir do id do Stremio (tt… ou kitsu:…). */
export interface StreamQuery {
  type: ContentType;
  /** id bruto do Stremio, ex.: "tt0133093", "tt0944947:1:2", "kitsu:1:5" */
  rawId: string;
  idKind: 'imdb' | 'kitsu';
  id: string;
  season?: number;
  episode?: number;
  /** preenchido pelo resolvedor de metadados quando disponível */
  title?: string;
  year?: number;
  /** TMDB solicitado em pt-BR; a API pode devolver o nome sem tradução. */
  titlePt?: string;
  /** TMDB solicitado em pt-PT, sujeito a fallback sem tradução. */
  titlePtPT?: string;
  /** título original (ex.: em inglês, japonês...) */
  titleOriginal?: string;
  /** títulos alternativos/regionais (TMDB), sem repetidos */
  aka?: string[];
  /** Structured names for planning queries, without inferring audio/subtitle language. */
  aliases?: TitleAlias[];
  /** Stable mapping evidence. The original id, season and episode are never rewritten. */
  episodeMapping?: import('./episode-mapping.js').EpisodeMapping;
  workMedia?:WorkMedia;
  /** Validated catalog coordinates, reused without a source-specific title registry. */
  seriesCatalog?:{source:'cinemeta';seasons:number[];requestedEpisodeKnown:boolean};
}

/** Item devolvido por um provedor. Tudo opcional exceto name e provider. */
export interface Stream {
  provider: string;
  name: string;
  /** URL reproduzível diretamente (HTTP). */
  url?: string;
  /** Native HTTP counterpart identity; internal only, never a TorBox file ID or addon field. */
  nativeSelection?:{infoHash:string;fileIdx?:number};
  /** Internal HTTP descriptor; never exported in a stream response. */
  httpSource?: import('./providers/thenkiri.js').HttpSelection | import('./providers/wei.js').WeiSelection;
  /** Local-only reference; channel/message/session identifiers never enter the addon response. */
  telegramSource?:import('./telegram-media.js').TelegramSelection;
  /** Magnet usado internamente pelo resolvedor TorBox. */
  magnet?: string;
  /** Pacote de temporada: exige seleção do arquivo pelo TorBox antes de reproduzir. */
  seasonPack?: boolean;
  requiresFileSelection?: boolean;
  /** Native HTTP selection only; never exported as Stremio fileIdx. */
  episodeSelection?: import('./episode-mapping.js').EpisodeSelection;
  /** Names tied to the validated native work; not copied into external cards. */
  workNames?: string[];
  workCanonicalNames?: string[];
  provenance?: string[];
  subtitleLanguages?: string[];
  /** Page/tag indications and separately identified manual listening evidence. */
  mediaHints?: {kind:'audio'|'subtitle';language:string;provider:string;source:'page-label'|'message-label'|'release-label'|'provider-field'|'filename'|'user-playback'}[];
  mediaContext?: {pageText?:string;sectionText?:string;messageText?:string;dubbedLanguage?:string;subtitleLanguage?:string};
  classification?: import('./media-classification.js').MediaClassification;
  /** Apresentação das fontes nativas; descrições de addons externos são preservadas. */
  display?: {
    release: string;
    context?: string;
    filename?: string;
    audioEvidence?: string;
    audioConfirmation?: {language:string;method:'user-playback';date:string};
    allowPreparation?: boolean;
    episode?: string;
    torbox?: 'instant' | 'prepare' | 'unknown';
    delivery?: 'http';
  };
  resolution?: string; // "4k" | "1080p" | "720p" | "480p" | "unknown"
  quality?: string; // "BluRay" | "WEB-DL" | "CAM" ...
  codec?: string; // "x265" | "x264" | "AV1" ...
  visuals?: string[]; // "HDR" | "Dolby Vision" ...
  audio?: string[]; // "Dolby Atmos" | "DDP" ...
  languages?: string[]; // nomes em inglês, ex.: "Portuguese"
  sizeBytes?: number;
  seeders?: number;
  /** Campos extras copiados para o stream final (ex.: o que o seu plugin precisar). */
  extra?: Record<string, unknown>;
}

/** Contrato que todo provedor implementa. */
export interface Provider {
  id: string;
  search(query: StreamQuery, signal: AbortSignal): Promise<Stream[]>;
}
