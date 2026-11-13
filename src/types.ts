/** O que o usuário pediu, já traduzido do ID do Stremio. */
export interface Query {
  type: 'movie' | 'series' | 'anime';
  id: string; // ex.: tt0903747 ou kitsu:1376
  title: string;
  /**
   * Outros nomes da obra (hoje: o título pt-BR do TMDB, quando há TMDB_API_KEY e ele difere do original).
   * Só as fontes brasileiras buscam por eles; casar por eles é mais estrito (`matchesWork`).
   */
  altTitles?: string[];
  /**
   * Anime (Kitsu): outros nomes da obra ("The Apothecary Diaries Season 3"). Casam como o título
   * (`titleMatches`, mesma regra de temporada); o Aniraws busca por eles. Ninguém mais busca por eles.
   */
  aliases?: string[];
  year?: number;
  season?: number;
  episode?: number;
}

/** Fonte brasileira (Comando...) ou internacional. Muda só como "dual áudio" é lido. */
export type Origin = 'brasileira' | 'internacional';

/** Um resultado bruto de uma fonte. */
export interface Release {
  /** Nome da publicação (post/release): usado para casar obra, episódio e idioma. */
  title: string;
  /** Rótulo do arquivo/magnet quando difere do título (ex.: "[1080p]"). */
  detail?: string;
  hash: string; // infoHash em minúsculas
  magnet: string;
  source: string;
  sizeBytes?: number;
  seeders?: number;
  /** Origem da fonte; quem preenche é a busca (a partir de `Source.origin`) ou o próprio parser. */
  origin?: Origin;
  /**
   * Indício lido da página da fonte (ex.: trilhas do MediaInfo), não do nome do release.
   * Não é confirmação: o rank combina (áudio PT = nome || indício) e a saída diz de onde veio.
   */
  hints?: { audioPt?: boolean; subPt?: boolean; source: 'page-label' };
}

export interface Source {
  id: string;
  /** Tipos que a fonte atende; sem isso, atende todos. */
  types?: Query['type'][];
  /** Brasileira ou internacional; sem isso, internacional (regra mais estrita). */
  origin?: Origin;
  search(query: Query, signal: AbortSignal): Promise<Release[]>;
  /** Opcional: preparar DNS/conexão na partida (só leitura, GET/HEAD). Falha não derruba nada. */
  warm?(signal: AbortSignal): Promise<void>;
}

/** Um resultado já avaliado, pronto para mostrar. */
export interface Candidate extends Release {
  audioPt: boolean;
  subPt: boolean;
  resolution?: string;
  /** Pacote de temporada: o episódio precisa ser escolhido dentro do torrent. */
  pack: boolean;
  /** O idioma mostrado (áudio ou legenda PT) veio só do indício da página, não do nome. */
  ptFromPage?: boolean;
}
