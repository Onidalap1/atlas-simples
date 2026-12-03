import type { Query, Release, Source } from '../types.js';
import { buildMagnet, normalizeHash } from '../magnet.js';
import { acceptsSubPt, splitSeason } from '../match.js';
import { getText, sourceFetch, SourceError } from './http.js';

/**
 * Aniraws (https://aniraws.org): índice de anime com API pública, só leitura, sem chave (`/api-faq`).
 * Cada item traz as trilhas de ÁUDIO e de LEGENDA lidas do próprio arquivo (o site processa o torrent),
 * então POR / PT-BR é indício de página, como o MediaInfo do TheRARBG — não depende do nome do release.
 * Medido em 13/11/2026: ~0,5 s por consulta, sem Cloudflare. "Dual-Audio" e "Multi-Subs" no nome não contam.
 */
const API = 'https://aniraws.org/api/v1/feed';
const LIMIT = 100; // máximo da API
const PT = /^(?:PT-BR|POR|PT-PT|PT)$/i;

interface Item {
  title?: unknown; info_hash?: unknown; magnet_uri?: unknown; seeders?: unknown; total_size?: unknown;
  num_files?: unknown; files?: { filename?: unknown }[] | null; audio?: unknown; subtitles?: unknown;
}

const hasPt = (langs: unknown) => Array.isArray(langs) && langs.some(l => typeof l === 'string' && PT.test(l.trim()));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** Lista da API → releases. Resposta que não é lista é erro com rótulo, nunca "vazio". */
export function parseFeed(raw: string): Release[] {
  let data: unknown;
  try { data = JSON.parse(raw); } catch { throw new SourceError('RESPOSTA_INVALIDA'); }
  if (!Array.isArray(data)) throw new SourceError('RESPOSTA_INVALIDA');
  const out: Release[] = [];
  for (const it of data as Item[]) {
    if (!it || typeof it.title !== 'string' || typeof it.info_hash !== 'string') continue;
    const hash = normalizeHash(it.info_hash);
    if (!hash) continue;
    const title = it.title.trim();
    const magnet = typeof it.magnet_uri === 'string' && it.magnet_uri.toLowerCase().startsWith(`magnet:?xt=urn:btih:${hash}`)
      ? it.magnet_uri : buildMagnet(hash, title);
    // Trilhas só existem depois de processado (audio null = pendente): sem lista, sem indício.
    const audioPt = hasPt(it.audio), subPt = hasPt(it.subtitles);
    const file = it.num_files === 1 && typeof it.files?.[0]?.filename === 'string' ? it.files[0].filename : undefined;
    out.push({
      title, hash, magnet, source: 'Aniraws',
      ...(file && file !== title ? { detail: file } : {}),
      ...(num(it.seeders) !== undefined ? { seeders: num(it.seeders) } : {}),
      ...(num(it.total_size) ? { sizeBytes: num(it.total_size) } : {}),
      ...(audioPt || subPt ? { hints: { audioPt, subPt, source: 'page-label' as const } } : {}),
    });
  }
  return out;
}

/**
 * Nomes para a busca: título e apelidos do Kitsu sem a temporada ("Kusuriya no Hitorigoto 3rd Season" →
 * "kusuriya no hitorigoto"), normalizados (a API exige todas as palavras no nome e recusa "|", "-", aspas).
 * No máximo 3 (+1 com apóstrofo, frente AQ); precisa de uma palavra de 3+ letras (senão a API dá 400).
 */
export function searchNames(q: Query): string[] {
  const seen = new Set<string>(), split: string[] = [];
  for (const name of [q.title, ...(q.aliases ?? [])]) {
    const { base } = splitSeason(name);
    if (base.split(' ').some(w => w.length >= 3)) seen.add(base);
    // Frente AQ: a API separa a palavra no apóstrofo quando o release o escreve ("JoJo's" = "jojo" + "s"): "jojos" não
    // acha o aKraa/Anime Time do Stone Ocean e "jojo s" acha. Quem escreve sem ("Frieren.Beyond.Journeys.End") só
    // volta com a forma junta: vão as duas (até 4 nomes; medido: 4 alternativas funcionam).
    if (/['’]/.test(name)) split.push(splitSeason(name.replace(/['’]/g, ' ')).base);
  }
  // A API recusa `q` com mais de 160 caracteres (400 "search must not exceed 160", medido no JoJo T6): entra
  // nome enquanto "(a|b|…)" couber.
  const out: string[] = [];
  for (const n of new Set([...[...seen].slice(0, 3), ...split])) {
    if (out.length < 4 && termOf([...out, n]).length <= MAX_TERM) out.push(n);
  }
  return out;
}

const MAX_TERM = 160;
const termOf = (names: string[]) => (names.length > 1 ? `(${names.join('|')})` : names[0] ?? '');

/**
 * Consultas, em paralelo: áudio PT-BR e POR (sem filtro de episódio, para pegar pacotes; a API não aceita os
 * dois juntos) e, só para anime (👤 13/11: legenda PT entra), legenda POR e PT-BR daquele episódio
 * (sem o filtro, as 100 primeiras são de outros episódios). O rank escolhe obra e episódio.
 */
export function feedUrls(q: Query): string[] {
  const names = searchNames(q);
  if (!names.length) return [];
  const term = termOf(names);
  const url = (extra: Record<string, string>) => `${API}?${new URLSearchParams({ q: term, limit: String(LIMIT), ...extra })}`;
  const urls = [url({ audio: 'PT-BR' }), url({ audio: 'POR' })];
  // Anime japonês pelo IMDb (frente T): o `episode_number` do Aniraws é o da temporada (S03E05 = 5), como o do Kitsu.
  if (acceptsSubPt(q) && q.episode !== undefined) {
    const ep = String(q.episode);
    urls.push(url({ subtitles: 'POR', episode_number: ep }), url({ subtitles: 'PT-BR', episode_number: ep }));
  }
  return urls;
}

export function createAniraws(f: typeof fetch = sourceFetch): Source {
  return {
    id: 'aniraws',
    origin: 'internacional',
    types: ['anime', 'series'],
    async search(q, signal) {
      const urls = feedUrls(q);
      if (!urls.length) return [];
      const pages = await Promise.allSettled(urls.map(u => getText(u, signal, 'application/json', 3_000_000, f)));
      const ok = pages.filter((p): p is PromiseFulfilledResult<string> => p.status === 'fulfilled');
      if (!ok.length) throw (pages[0] as PromiseRejectedResult).reason;
      const seen = new Set<string>();
      return ok.flatMap(p => parseFeed(p.value)).filter(r => !seen.has(r.hash) && !!seen.add(r.hash));
    },
  };
}

export const aniraws = createAniraws();
