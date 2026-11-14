/**
 * Bateria de busca (frente O): roda uma lista fixa de títulos contra uma instância do addon, mede cada um e
 * compara com a rodada anterior. O objetivo é sempre melhorar a partir do erro da rodada anterior.
 *
 * Só leitura: usa o relatório do painel (`runStream`), que marca ⚡/episódio pelo `checkcached` do TorBox
 * (lista de arquivos do cache). Nunca adiciona, apaga nem altera nada na conta.
 * O que é gravado tem só números, rótulos (`describeFailure`), nomes de release e hashes públicos:
 * nunca a chave de acesso, chave de API, URL do addon nem token do /play (`semSegredo`).
 */
import type { CacheMark } from './format.js';
import type { StreamReport } from './handler.js';

export type Grupo = 'serie' | 'filme-br' | 'filme-pt' | 'anime' | 'lancamento';
export interface Titulo { id: string; tipo: 'movie' | 'series' | 'anime'; nome: string; grupo: Grupo; esperaPt?: boolean; nota?: string }

/** Episódio do 1º resultado com áudio PT, conferido na lista de arquivos do cache do TorBox. */
export type Episodio = 'certo' | 'errado' | 'nao-conferido' | 'sem-pt';

export interface ItemBateria {
  posicao: number; fonte: string; release: string; detalhe?: string; resolucao?: string; hash: string;
  audioPt: boolean; ptPagina: boolean; pacote: boolean; cache?: CacheMark;
}

/** Uma consulta (a 1ª, "fria", é o que o usuário vê; a 2ª, "completa", já tem o que as fontes lentas trouxeram). */
export interface Medida {
  ms: number;
  /** Título e ano que os metadados devolveram (para ver id trocado ou ano diferente do dos sites). */
  obra?: string;
  ano?: number;
  /** Títulos pt-BR do TMDB usados na busca (só IMDb). Vazio = as fontes brasileiras buscaram só pelo título original. */
  titulosPt?: string[];
  metadados: { ms: number; erro?: string };
  releases: number; resultados: number; audioPt: number; legendaPt: number; cache: number;
  episodio: { certo: number; errado: number; naoConferido: number; primeiroPt: Episodio };
  fontes: { id: string; ok: boolean; achou: number; ms: number; erro?: string }[];
  pendentes: string[];
  /** Quantos resultados (após o rank) cada fonte trouxe. */
  porFonte: Record<string, number>;
  torbox?: { ms: number; erro?: string };
  vazio?: string;
  /** Falha da própria bateria ao falar com o addon (rótulo). */
  falha?: string;
}

export interface ResultadoTitulo {
  id: string; tipo: Titulo['tipo']; nome: string; grupo: Grupo; esperaPt: boolean;
  fria: Medida; completa?: Medida;
  /** Até 8 primeiros resultados da consulta completa (ou da fria): para a amostra e para achar a causa. */
  itens: ItemBateria[];
}

export interface Rodada {
  versao: 1;
  /** AAAA-MM-DD-HHMM (hora local). */
  nome: string;
  quando: string;
  torbox: boolean;
  totalMs: number;
  titulos: ResultadoTitulo[];
}

const MAX_ITENS = 8;
const LENTO_MS = 6000;

export function medir(r: StreamReport): Medida {
  const porFonte: Record<string, number> = {};
  for (const i of r.items) porFonte[i.source] = (porFonte[i.source] ?? 0) + 1;
  const marca = (m?: CacheMark): Episodio => (m === 'cached' ? 'certo' : m === 'missing-episode' ? 'errado' : 'nao-conferido');
  const pts = r.items.filter(i => i.audioPt);
  return {
    ms: r.totalMs,
    ...(r.query?.title ? { obra: r.query.title } : {}),
    ...(r.query?.year !== undefined ? { ano: r.query.year } : {}),
    ...(r.query && r.query.type !== 'anime' ? { titulosPt: r.query.altTitles ?? [] } : {}),
    metadados: { ms: r.meta.ms, ...(r.meta.error ? { erro: r.meta.error } : {}) },
    releases: r.releases, resultados: r.items.length, audioPt: pts.length,
    legendaPt: r.items.filter(i => !i.audioPt && i.subPt).length,
    cache: r.items.filter(i => i.cache === 'cached').length,
    episodio: {
      certo: r.items.filter(i => i.cache === 'cached').length,
      errado: r.items.filter(i => i.cache === 'missing-episode').length,
      naoConferido: r.items.filter(i => i.cache !== 'cached' && i.cache !== 'missing-episode').length,
      primeiroPt: pts.length ? marca(pts[0]!.cache) : 'sem-pt',
    },
    fontes: r.sources.map(s => ({ id: s.id, ok: s.ok, achou: s.count, ms: s.ms, ...(s.error ? { erro: s.error } : {}) })),
    pendentes: r.pending ?? [],
    porFonte,
    ...(r.torbox ? { torbox: { ms: r.torbox.ms, ...(r.torbox.error ? { erro: r.torbox.error } : {}) } } : {}),
    ...(r.empty ? { vazio: r.empty } : {}),
  };
}

const itensDe = (r: StreamReport): ItemBateria[] => r.items.slice(0, MAX_ITENS).map((i, n) => ({
  posicao: n + 1, fonte: i.source, release: i.title, ...(i.detail ? { detalhe: i.detail } : {}),
  ...(i.resolution ? { resolucao: i.resolution } : {}), hash: i.hash,
  audioPt: i.audioPt, ptPagina: i.ptFromPage, pacote: i.pack, ...(i.cache ? { cache: i.cache } : {}),
}));

const medidaFalha = (falha: string, ms: number): Medida => ({
  ms, metadados: { ms: 0 }, releases: 0, resultados: 0, audioPt: 0, legendaPt: 0, cache: 0,
  episodio: { certo: 0, errado: 0, naoConferido: 0, primeiroPt: 'sem-pt' }, fontes: [], pendentes: [], porFonte: {}, falha,
});

export interface Opcoes {
  titulos: Titulo[];
  /** Pede o relatório do painel (`/painel/api/stream/<tipo>/<id>`) à instância de teste. Lança em falha. */
  buscar: (tipo: string, id: string) => Promise<StreamReport>;
  torbox: boolean;
  /** Repete cada título depois de todos (cache já completo pelas fontes lentas). Padrão: sim. */
  repetir?: boolean;
  agora?: () => Date;
  relogio?: () => number;
  /** Progresso no terminal (sem segredo: só nome e números). */
  aviso?: (linha: string) => void;
  /** Rótulo de falha a partir de um erro (padrão: nome do erro). */
  rotulo?: (erro: unknown) => string;
}

/** Falha HTTP do painel, com rótulo (nunca a URL, que leva a chave de acesso). */
export class FalhaPainel extends Error { constructor(readonly code: string) { super(code); this.name = 'FalhaPainel'; } }

/**
 * Cliente do painel da instância de bateria. `base` já leva `/<chave>` e fica só em memória.
 * `buscar` devolve SÓ o relatório: os streams (com os tokens do /play) nunca saem daqui.
 */
export function clientePainel(base: string, f: typeof fetch = fetch, ms = 30_000) {
  const json = async <T>(caminho: string, limite = ms): Promise<T> => {
    const res = await f(base + caminho, { signal: AbortSignal.timeout(limite) });
    if (!res.ok) throw new FalhaPainel(`HTTP_${res.status}`);
    return await res.json() as T;
  };
  return {
    info: () => json<{ torbox: boolean; prepare: boolean }>('/painel/api/info', 5000),
    buscar: async (tipo: string, id: string): Promise<StreamReport> => {
      const body = await json<{ report?: StreamReport }>(`/painel/api/stream/${tipo}/${encodeURIComponent(id)}`);
      if (!body.report || !Array.isArray(body.report.items)) throw new FalhaPainel('SEM_RELATORIO');
      return body.report;
    },
  };
}

export const nomeDaRodada =(d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

export async function rodarBateria(o: Opcoes): Promise<Rodada> {
  const relogio = o.relogio ?? Date.now;
  const rotulo = o.rotulo ?? ((e: unknown) => (e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'erro'));
  const inicio = o.agora?.() ?? new Date();
  const t0 = relogio();
  const uma = async (t: Titulo) => {
    const a = relogio();
    try {
      const r = await o.buscar(t.tipo, t.id);
      return { medida: medir(r), itens: itensDe(r) };
    } catch (e) {
      return { medida: medidaFalha(`BATERIA:${rotulo(e)}`, relogio() - a), itens: [] };
    }
  };
  const titulos: ResultadoTitulo[] = [];
  for (const [n, t] of o.titulos.entries()) {
    const { medida, itens } = await uma(t);
    titulos.push({ id: t.id, tipo: t.tipo, nome: t.nome, grupo: t.grupo, esperaPt: t.esperaPt !== false, fria: medida, itens });
    o.aviso?.(`${n + 1}/${o.titulos.length} ${t.nome}: ${medida.audioPt} PT de ${medida.resultados} em ${medida.ms} ms${medida.falha ? ` (${medida.falha})` : ''}`);
  }
  if (o.repetir !== false) {
    for (const [n, t] of o.titulos.entries()) {
      const { medida, itens } = await uma(t);
      const r = titulos[n]!;
      r.completa = medida;
      if (itens.length) r.itens = itens;
    }
    o.aviso?.('2ª consulta (cache completo) feita');
  }
  return { versao: 1, nome: nomeDaRodada(inicio), quando: inicio.toISOString(), torbox: o.torbox, totalMs: relogio() - t0, titulos };
}

/** A consulta que vale para resultado/episódio: a completa, se houver (a fria vale para tempo e para "o usuário viu PT?"). */
const melhor = (r: ResultadoTitulo) => r.completa ?? r.fria;

// ---------------------------------------------------------------- comparação

export type Veredito = 'melhorou' | 'piorou' | 'misto' | 'igual' | 'novo';
export interface Comparacao { veredito: Veredito; melhor: string[]; pior: string[] }

export function comparar(antes: ResultadoTitulo | undefined, agora: ResultadoTitulo): Comparacao {
  if (!antes) return { veredito: 'novo', melhor: [], pior: [] };
  const melhorou: string[] = [];
  const piorou: string[] = [];
  const [fa, fb] = [antes.fria, agora.fria];
  const [ca, cb] = [melhor(antes), melhor(agora)];
  if (!fa.audioPt && fb.audioPt) melhorou.push(`passou a ter áudio PT (${fb.audioPt})`);
  else if (fa.audioPt && !fb.audioPt) piorou.push(`perdeu o áudio PT (antes ${fa.audioPt})`);
  else if (cb.audioPt > ca.audioPt) melhorou.push(`mais áudio PT (${ca.audioPt} → ${cb.audioPt})`);
  else if (cb.audioPt < ca.audioPt) piorou.push(`menos áudio PT (${ca.audioPt} → ${cb.audioPt})`);
  const [ea, eb] = [ca.episodio.primeiroPt, cb.episodio.primeiroPt];
  if (ea === 'errado' && eb === 'certo') melhorou.push('episódio do 1º PT agora certo');
  if (ea === 'certo' && eb === 'errado') piorou.push('episódio do 1º PT agora errado');
  if (cb.episodio.errado < ca.episodio.errado) melhorou.push(`menos pacotes sem o episódio (${ca.episodio.errado} → ${cb.episodio.errado})`);
  if (cb.episodio.errado > ca.episodio.errado) piorou.push(`mais pacotes sem o episódio (${ca.episodio.errado} → ${cb.episodio.errado})`);
  if (fb.ms - fa.ms >= 2000 && fb.ms >= fa.ms * 1.5) piorou.push(`mais lento (${s(fa.ms)} → ${s(fb.ms)})`);
  if (fa.ms - fb.ms >= 2000 && fb.ms <= fa.ms / 1.5) melhorou.push(`mais rápido (${s(fa.ms)} → ${s(fb.ms)})`);
  const falhas = (m: Medida) => new Map(m.fontes.filter(f => !f.ok).map(f => [f.id, f.erro ?? 'erro']));
  const [xa, xb] = [falhas(fa), falhas(fb)];
  for (const [id, erro] of xb) if (!xa.has(id)) piorou.push(`fonte ${id} passou a falhar (${erro})`);
  for (const [id] of xa) if (!xb.has(id) && fb.fontes.some(f => f.id === id)) melhorou.push(`fonte ${id} voltou`);
  const veredito: Veredito = melhorou.length && piorou.length ? 'misto' : melhorou.length ? 'melhorou' : piorou.length ? 'piorou' : 'igual';
  return { veredito, melhor: melhorou, pior: piorou };
}

// ---------------------------------------------------------------- o que melhorar

export interface Melhoria { peso: number; tipo: 'sem-pt' | 'episodio-errado' | 'lento' | 'sem-cache'; titulo: string; id: string; causa: string }

const falhando = (m: Medida) => m.fontes.filter(f => !f.ok).map(f => `${f.id}:${f.erro ?? 'erro'}`);

/** Causa provável de não ter áudio PT na 1ª consulta. Só fatos do relatório; nada adivinhado. */
export function causaSemPt(r: ResultadoTitulo): string {
  const f = r.fria;
  const c = r.completa;
  if (f.falha) return `a bateria não falou com o addon (${f.falha})`;
  if (f.metadados.erro) return `metadados falharam (${f.metadados.erro}): nada buscado`;
  if (c && c.audioPt > 0) return `PT só chegou depois do prazo de 8 s (${c.audioPt} na 2ª consulta); atrasadas: ${f.pendentes.join(', ') || 'nenhuma listada'}`;
  const erros = falhando(f);
  if (f.fontes.length && f.fontes.every(x => !x.ok)) return `todas as fontes falharam (${erros.join(' ')})`;
  const fim = c ?? f;
  const extra = erros.length ? `; fontes com erro: ${erros.join(' ')}` : '';
  const semTituloPt = f.titulosPt && !f.titulosPt.length ? `; sem título PT do TMDB (metadados ${s(f.metadados.ms)}): as fontes brasileiras buscaram só "${f.obra}"` : '';
  const ano = (f.ano ? ` (metadados: "${f.obra}" ${f.ano}; conferir título/ano dos sites)` : '') + semTituloPt;
  if (!fim.releases) return `nenhuma fonte achou release${ano}${extra}`;
  if (fim.resultados && fim.legendaPt) return `só legenda PT (${fim.legendaPt}); nenhum release com marca de áudio PT${extra}`;
  if (!fim.resultados) return `${fim.releases} releases, nenhum da obra/episódio certo com português (match.ts / language.ts)${ano}${extra}`;
  return `${fim.resultados} resultados sem marca de áudio PT${extra}`;
}

export function oQueMelhorar(rodada: Rodada): Melhoria[] {
  const out: Melhoria[] = [];
  for (const r of rodada.titulos) {
    const f = r.fria;
    const m = melhor(r);
    const base = { titulo: r.nome, id: r.id };
    if (!f.audioPt && r.esperaPt) {
      out.push({ ...base, peso: m.audioPt ? 2.5 : 3, tipo: 'sem-pt', causa: causaSemPt(r) });
    }
    if (m.episodio.primeiroPt === 'errado') {
      const it = r.itens.find(i => i.audioPt);
      out.push({ ...base, peso: 2, tipo: 'episodio-errado', causa: `1º resultado PT está em cache mas a lista de arquivos não tem o episódio reconhecido${it ? `: "${it.release}" (${it.fonte})` : ''} (episode-file.ts / rank.ts)` });
    } else if (m.episodio.errado > 0) {
      out.push({ ...base, peso: 1.5, tipo: 'episodio-errado', causa: `${m.episodio.errado} resultado(s) em cache sem o episódio nos arquivos (pacote errado ou nome de arquivo não reconhecido)` });
    }
    if (!f.falha && (f.ms > LENTO_MS || f.pendentes.length)) {
      const lentas = [...f.fontes].sort((a, b) => b.ms - a.ms).slice(0, 2).map(x => `${x.id} ${s(x.ms)}`);
      out.push({ ...base, peso: 1, tipo: 'lento', causa: `${s(f.ms)} na 1ª consulta${f.pendentes.length ? `; atrasadas: ${f.pendentes.join(', ')}` : ''}${lentas.length ? `; mais lentas: ${lentas.join(', ')}` : ''}${f.metadados.ms > 2000 ? `; metadados ${s(f.metadados.ms)}` : ''}` });
    }
    if (rodada.torbox && m.audioPt > 0 && !r.itens.some(i => i.audioPt && i.cache === 'cached') && !m.torbox?.erro) {
      out.push({ ...base, peso: 0.5, tipo: 'sem-cache', causa: `nenhum dos ${m.audioPt} resultados PT está em cache no TorBox: episódio não conferido, demora para tocar` });
    }
    if (m.torbox?.erro) out.push({ ...base, peso: 0.5, tipo: 'sem-cache', causa: `TorBox não respondeu (${m.torbox.erro}): episódio não conferido` });
  }
  return out.sort((a, b) => b.peso - a.peso || a.titulo.localeCompare(b.titulo));
}

// ---------------------------------------------------------------- amostra para o ouvido

export interface ItemAmostra { titulo: string; id: string; release: string; fonte: string; cache?: CacheMark; ptPagina: boolean }

/** ~10 resultados que dizem ter áudio PT, de títulos e grupos diferentes, preferindo os ⚡ (tocam na hora). */
export function amostra(rodada: Rodada, n = 10): ItemAmostra[] {
  const porGrupo = new Map<Grupo, ResultadoTitulo[]>();
  for (const r of rodada.titulos) if (r.itens.some(i => i.audioPt)) porGrupo.set(r.grupo, [...(porGrupo.get(r.grupo) ?? []), r]);
  const fila = [...porGrupo.values()];
  const out: ItemAmostra[] = [];
  const fontesVistas = new Map<string, number>();
  while (out.length < n && fila.some(g => g.length)) {
    for (const g of fila) {
      const r = g.shift();
      if (!r || out.length >= n) continue;
      const pts = r.itens.filter(i => i.audioPt);
      // ⚡ primeiro; entre eles, a fonte menos usada na amostra (calibra cada fonte).
      const it = [...pts].sort((a, b) => Number(b.cache === 'cached') - Number(a.cache === 'cached') || (fontesVistas.get(a.fonte) ?? 0) - (fontesVistas.get(b.fonte) ?? 0) || a.posicao - b.posicao)[0]!;
      fontesVistas.set(it.fonte, (fontesVistas.get(it.fonte) ?? 0) + 1);
      out.push({ titulo: r.nome, id: r.id, release: it.release, fonte: it.fonte, ...(it.cache ? { cache: it.cache } : {}), ptPagina: it.ptPagina });
    }
  }
  return out;
}

// ---------------------------------------------------------------- boletim

const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const ICONE: Record<Veredito, string> = { melhorou: '✅', piorou: '⚠️', misto: '↔️', igual: '=', novo: '🆕' };
const EP: Record<Episodio, string> = { certo: '✅ certo', errado: '❌ errado', 'nao-conferido': '— não conferido', 'sem-pt': '' };
const cel = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function resumoNumeros(r: Rodada) {
  const n = r.titulos.length;
  const comPt = r.titulos.filter(t => t.fria.audioPt > 0).length;
  const comPtDepois = r.titulos.filter(t => melhor(t).audioPt > 0).length;
  const certo = r.titulos.filter(t => melhor(t).episodio.primeiroPt === 'certo').length;
  const errado = r.titulos.filter(t => melhor(t).episodio.primeiroPt === 'errado').length;
  const tempos = r.titulos.map(t => t.fria.ms).sort((a, b) => a - b);
  const mediana = tempos.length ? tempos[Math.floor(tempos.length / 2)]! : 0;
  const lentos = r.titulos.filter(t => t.fria.ms > LENTO_MS).length;
  return { n, comPt, comPtDepois, certo, errado, mediana, lentos };
}

export function boletim(atual: Rodada, anterior?: Rodada): string {
  const a = resumoNumeros(atual);
  const b = anterior && resumoNumeros(anterior);
  const antes = new Map((anterior?.titulos ?? []).map(t => [t.id, t] as const));
  const vs = (x: number, y?: number) => (y === undefined ? '' : x === y ? ' (=)' : ` (antes ${y})`);
  const linhas: string[] = [];
  linhas.push(`# Bateria de busca — rodada ${atual.nome}`, '');
  linhas.push(anterior ? `Comparada com a rodada **${anterior.nome}**.` : 'Primeira rodada: nada para comparar ainda.', '');
  linhas.push(`- Títulos: **${a.n}**${vs(a.n, b?.n)} · TorBox (só leitura): ${atual.torbox ? 'ligado' : 'desligado (episódio não conferido)'} · duração da rodada ${s(atual.totalMs)}`);
  linhas.push(`- Com áudio PT na 1ª consulta: **${a.comPt}/${a.n}**${vs(a.comPt, b?.comPt)} · depois do cache completo: ${a.comPtDepois}/${a.n}${vs(a.comPtDepois, b?.comPtDepois)}`);
  linhas.push(`- Episódio do 1º PT conferido nos arquivos do TorBox: ✅ ${a.certo}${vs(a.certo, b?.certo)} · ❌ ${a.errado}${vs(a.errado, b?.errado)}`);
  linhas.push(`- Tempo da 1ª consulta: mediana ${s(a.mediana)}${b ? ` (antes ${s(b.mediana)})` : ''} · acima de ${s(LENTO_MS)}: ${a.lentos}${vs(a.lentos, b?.lentos)}`, '');
  linhas.push('Legenda: ✅ melhorou · ⚠️ piorou · ↔️ misto · = igual · 🆕 novo na lista · ⛔ sem áudio PT. "1ª" = consulta fria (o que o usuário vê); "cache" = repetição depois de as fontes lentas completarem.', '');

  linhas.push('## Títulos', '');
  linhas.push('| vs anterior | Título | Pedido | Resultados | Áudio PT (1ª / cache) | ⚡ | Episódio do 1º PT | Tempo 1ª | Fontes que trouxeram | Atrasadas / falhando |');
  linhas.push('|---|---|---|---|---|---|---|---|---|---|');
  const comps = new Map<string, Comparacao>();
  for (const t of atual.titulos) {
    const c = comparar(antes.get(t.id), t);
    comps.set(t.id, c);
    const m = melhor(t);
    const pt = t.fria.audioPt === 0 ? `⛔ 0 / ${m.audioPt}` : `${t.fria.audioPt} / ${m.audioPt}`;
    const fontes = Object.entries(m.porFonte).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ') || '—';
    const ruins = [...t.fria.pendentes.map(p => `${p} ⏳`), ...falhando(t.fria)].join(', ') || '—';
    const nomePt = t.fria.titulosPt?.length ? ` · PT: ${t.fria.titulosPt.join(' / ')}` : t.fria.titulosPt ? ' · ⚠️ sem título PT' : '';
    const obra = t.fria.obra ? ` <br><sub>${cel(t.fria.obra)}${t.fria.ano ? ` ${t.fria.ano}` : ''}${cel(nomePt)}</sub>` : '';
    linhas.push(`| ${ICONE[c.veredito]} | ${cel(t.nome)}${obra} | \`${t.id}\` | ${m.resultados} | ${pt} | ${m.cache} | ${EP[m.episodio.primeiroPt] || '—'} | ${s(t.fria.ms)} | ${cel(fontes)} | ${cel(ruins)} |`);
  }
  linhas.push('');

  const mudou = atual.titulos.filter(t => ['melhorou', 'piorou', 'misto'].includes(comps.get(t.id)!.veredito));
  if (anterior) {
    linhas.push('## O que mudou desde a rodada anterior', '');
    if (!mudou.length) linhas.push('Nada mudou nos critérios medidos.');
    for (const t of mudou) {
      const c = comps.get(t.id)!;
      linhas.push(`- ${ICONE[c.veredito]} **${t.nome}**: ${[...c.melhor.map(x => `✅ ${x}`), ...c.pior.map(x => `⚠️ ${x}`)].join(' · ')}`);
    }
    const saiu = anterior.titulos.filter(t => !atual.titulos.some(x => x.id === t.id));
    if (saiu.length) linhas.push(`- Saíram da lista: ${saiu.map(t => t.nome).join(', ')}`);
    linhas.push('');
  }

  linhas.push('## O que melhorar (o que mais pesa primeiro)', '');
  linhas.push('Peso: sem áudio PT (3; 2,5 se o PT só veio depois do prazo) > episódio errado (2) > alguns pacotes sem o episódio (1,5) > lento (1) > PT fora do cache do TorBox (0,5).', '');
  const lista = oQueMelhorar(atual);
  if (!lista.length) linhas.push('Nada a melhorar nos critérios medidos.');
  const TIPO = { 'sem-pt': '⛔ sem áudio PT', 'episodio-errado': '❌ episódio', lento: '🐢 lento', 'sem-cache': '⏳ fora do cache' } as const;
  lista.forEach((x, i) => linhas.push(`${i + 1}. **${TIPO[x.tipo]}** — ${x.titulo} (\`${x.id}\`): ${x.causa}`));
  linhas.push('');

  linhas.push('## Fontes nesta rodada (1ª consulta)', '');
  linhas.push('| Fonte | Respondeu | Atrasou (8 s) | Falhou (rótulos) | Tempo mediano | Releases achados |');
  linhas.push('|---|---|---|---|---|---|');
  const ids = [...new Set(atual.titulos.flatMap(t => [...t.fria.fontes.map(f => f.id), ...t.fria.pendentes]))].sort();
  for (const id of ids) {
    const fs = atual.titulos.flatMap(t => t.fria.fontes.filter(f => f.id === id));
    const ok = fs.filter(f => f.ok).length;
    const atrasou = atual.titulos.filter(t => t.fria.pendentes.includes(id)).length;
    const rotulos = new Map<string, number>();
    for (const f of fs) if (!f.ok) rotulos.set(f.erro ?? 'erro', (rotulos.get(f.erro ?? 'erro') ?? 0) + 1);
    const ms = fs.filter(f => f.ok).map(f => f.ms).sort((x, y) => x - y);
    const achou = fs.reduce((n, f) => n + f.achou, 0);
    linhas.push(`| ${id} | ${ok} | ${atrasou} | ${[...rotulos].map(([k, v]) => `${k} ×${v}`).join(', ') || '—'} | ${ms.length ? s(ms[Math.floor(ms.length / 2)]!) : '—'} | ${achou} |`);
  }
  // O rank mostra o nome da fonte (RedeTorrents, ThePirateBay…), não o id: total à parte.
  const total = new Map<string, number>();
  for (const t of atual.titulos) for (const [k, v] of Object.entries(melhor(t).porFonte)) total.set(k, (total.get(k) ?? 0) + v);
  linhas.push('', `Resultados que passaram no rank, por fonte: ${[...total].sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(' · ') || '—'}.`, '');

  const am = amostra(atual);
  if (am.length) {
    linhas.push('## Amostra para conferir no ouvido', '');
    linhas.push('Resultados que dizem ter áudio PT (um por título, grupos e fontes variados, ⚡ primeiro). Quem ouve é o usuário; a resposta vai para `PENDENTES.md` com 👤.', '');
    linhas.push('| # | Título | Pedido | Release | Fonte | TorBox |');
    linhas.push('|---|---|---|---|---|---|');
    am.forEach((x, i) => linhas.push(`| ${i + 1} | ${cel(x.titulo)} | \`${x.id}\` | ${cel(x.release)} | ${x.fonte}${x.ptPagina ? ' (MediaInfo)' : ''} | ${x.cache === 'cached' ? '⚡' : x.cache === 'missing-episode' ? '❌ sem o episódio' : '⏳'} |`));
    linhas.push('');
  }
  return linhas.join('\n');
}

// ---------------------------------------------------------------- segurança do que é gravado

/**
 * Confere o texto antes de gravar: nem a chave de acesso (ou outro segredo passado), nem URL do addon, nem token
 * do /play. Lança sem dizer qual segredo (a mensagem não pode vazar o que protege).
 */
export function semSegredo(texto: string, segredos: (string | undefined)[]): string {
  for (const x of segredos) if (x && x.length >= 8 && texto.includes(x)) throw new Error('bateria: o boletim conteria um segredo; nada gravado');
  if (/\/play\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(texto)) throw new Error('bateria: o boletim conteria um token do /play; nada gravado');
  if (/https?:\/\/(?:127\.0\.0\.1|localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?\//.test(texto)) throw new Error('bateria: o boletim conteria um endereço do addon; nada gravado');
  return texto;
}

/** A rodada anterior: a de nome (data) maior que venha antes da atual. */
export function anteriorDe(nomes: string[], atual: string): string | undefined {
  return nomes.filter(n => /^\d{4}-\d{2}-\d{2}-\d{4}$/.test(n) && n < atual).sort().at(-1);
}
