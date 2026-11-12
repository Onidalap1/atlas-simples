/** O que o usuário pediu, já traduzido do ID do Stremio. */
export interface Query {
  type: 'movie' | 'series' | 'anime';
  id: string; // ex.: tt0903747 ou kitsu:1376
  title: string;
  year?: number;
  season?: number;
  episode?: number;
}

/** Um resultado bruto de uma fonte. */
export interface Release {
  title: string;
  hash: string; // infoHash em minúsculas
  magnet: string;
  source: string;
  sizeBytes?: number;
  seeders?: number;
}

export interface Source {
  id: string;
  /** Tipos que a fonte atende; sem isso, atende todos. */
  types?: Query['type'][];
  search(query: Query, signal: AbortSignal): Promise<Release[]>;
}

/** Um resultado já avaliado, pronto para mostrar. */
export interface Candidate extends Release {
  audioPt: boolean;
  subPt: boolean;
  resolution?: string;
}
