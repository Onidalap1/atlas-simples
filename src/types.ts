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
   * Anime japonês pelo IMDb (`anime`): o romaji dos títulos alternativos do TMDB ("Kusuriya no Hitorigoto", frente T).
   */
  aliases?: string[];
  /**
   * O TMDB não respondeu dentro da espera: a consulta seguiu sem o título PT, que completa em segundo plano
   * (frente Q). A busca guarda esse resultado por pouco tempo e o handler refaz a busca quando o título chega.
   */
  ptMissing?: true;
  year?: number;
  /**
   * Filme: outro ano aceito, o do TMDB (release_date) quando difere do Cinemeta (frente Q: Cidade de Deus = 2004
   * no Cinemeta, estreia nos EUA; 2002 no TMDB e nos releases). Vale nos filtros de ano das fontes e do rank.
   */
  altYears?: number[];
  season?: number;
  episode?: number;
  /**
   * Anime (Kitsu) que o Kitsu liga a um IMDb: a mesma obra/episódio como série ou filme do Cinemeta
   * (temporada e episódio do IMDb, título pt-BR do TMDB, romaji do Kitsu em `aliases`). Só as fontes com
   * `animeViaImdb` buscam e são julgadas por ela: os sites brasileiros publicam por temporada.
   */
  asImdb?: Query;
  /**
   * Série/filme do IMDb que é anime japonês (Cinemeta: gênero Animation e país Japan). Como o anime do Kitsu,
   * aceita legenda PT depois do áudio PT (👤 14/11, frente T: Apotecária 3x5 pelo IMDb sem nenhum dublado).
   */
  anime?: true;
}

/** Fonte brasileira (Comando...) ou internacional. Muda só como "dual áudio" é lido. */
export type Origin = 'brasileira' | 'internacional';

/** Um resultado bruto de uma fonte. */
export interface Release {
  /** Nome da publicação (post/release): usado para casar obra, episódio e idioma. */
  title: string;
  /** Rótulo do arquivo/magnet quando difere do título (ex.: "[1080p]"). */
  detail?: string;
  /**
   * Nome do arquivo (dn do magnet) quando a fonte o tem e ele não está em `detail`. Só para o idioma:
   * idiomas sem PT ou YTS no arquivo negam o "Dual Áudio" do post (`fileDeniesPt`, frente R).
   */
  file?: string;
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
  hints?: { audioPt?: boolean; subPt?: boolean; /** A página lista idioma(s) de áudio e nenhum é português. */ audioOther?: boolean; /** Nyaa: o "[PT-BR]" do nome é legenda de fansub (sem marca de dublagem), não áudio. */ tagIsSub?: boolean; source: 'page-label' | 'name-tag' };
  /** Achado pela consulta `Query.asImdb` (anime numa fonte brasileira): o rank e o /play usam a temporada/episódio dela. */
  via?: 'imdb';
}

export interface Source {
  id: string;
  /** Tipos que a fonte atende; sem isso, atende todos. */
  types?: Query['type'][];
  /** Brasileira ou internacional; sem isso, internacional (regra mais estrita). */
  origin?: Origin;
  /** Anime: busca pela `Query.asImdb` (série/filme do IMDb que o Kitsu informa); sem ela, a fonte fica de fora. */
  animeViaImdb?: boolean;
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
  /** Frente AV (👤 04/12): recuo "sem PT", só quando não há PT bom (CAM/TS não conta); sempre no fim da lista. */
  noPt?: boolean;
}
