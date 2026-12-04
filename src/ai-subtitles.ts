import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { describeFailure } from './failure.js';

/**
 * Frente AS (👤 04/12): legenda PT-BR traduzida por IA quando não há legenda PT de gente.
 * - 👤 "usa [as legendas que existem], mesmo que não seja em inglês, e traduz pra PT-BR": a fonte é a melhor
 *   legenda do OpenSubtitles v3 do episódio, em qualquer língua (inglês primeiro).
 * - 👤 Tradutor = Gemini com a chave DA PESSOA, no link (/<cfg>/). A chave só vai no cabeçalho da chamada ao
 *   Google; nunca em log, arquivo, mensagem nem Git. Sem chave, nada de IA.
 * - Como os addons que já fazem (estudo §3b): a 1ª abertura dispara a tradução e entrega um aviso
 *   "traduzindo…"; a pessoa escolhe a legenda de novo em ~1 min. O resultado fica em disco por fonte
 *   (`<dados>/legendas-ia/<sha256>.srt`), com teto, e serve qualquer pessoa (a tradução é a mesma).
 * - A 1ª fala diz que é tradução por IA e de qual língua (o Nuvio só mostra a língua, não um rótulo).
 */

export interface Cue { start: string; end: string; text: string }
export interface SourceSub { id: string; url: string; lang: string }

const TS = /(\d{1,2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})/;

/** SRT (ou VTT) → falas. Ignora números, cabeçalho e estilos; junta as linhas de cada fala com "\n". */
export function parseSrt(text: string): Cue[] {
  const out: Cue[] = [];
  for (const block of text.replace(/^﻿/, '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => TS.test(l));
    if (i < 0) continue;
    const m = TS.exec(lines[i]!)!;
    const body = lines.slice(i + 1).join('\n').trim();
    if (!body) continue;
    const norm = (t: string) => t.replace('.', ',').padStart(12, '0');
    out.push({ start: norm(m[1]!), end: norm(m[2]!), text: body });
  }
  return out;
}

export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${c.start} --> ${c.end}\n${c.text}\n`).join('\n');
}

const LANG_PT: Record<string, string> = {
  eng: 'inglês', ces: 'tcheco', cze: 'tcheco', msa: 'malaio', may: 'malaio', spa: 'espanhol', spn: 'espanhol', fre: 'francês', fra: 'francês',
  ger: 'alemão', deu: 'alemão', ita: 'italiano', ind: 'indonésio', vie: 'vietnamita', tha: 'tailandês', ara: 'árabe', chi: 'chinês', zht: 'chinês',
  zhe: 'chinês', jpn: 'japonês', kor: 'coreano', rus: 'russo', pol: 'polonês', rum: 'romeno', ron: 'romeno', tur: 'turco', dut: 'holandês', nld: 'holandês',
  hun: 'húngaro', gre: 'grego', ell: 'grego', heb: 'hebraico', fin: 'finlandês', swe: 'sueco', dan: 'dinamarquês', nor: 'norueguês', tgl: 'filipino',
};
export const langName = (l: string) => LANG_PT[l.toLowerCase()] ?? l;

/** Melhor fonte para traduzir: inglês primeiro, depois a ordem do provedor. PT nunca (essa já vai direto). */
export function pickSource(list: { id?: unknown; url?: unknown; lang?: unknown; season?: unknown; episode?: unknown }[], want: { season?: number; episode?: number }, isPt: (l: unknown) => boolean): SourceSub | undefined {
  const ok = list.filter(r => typeof r.url === 'string' && /^https:\/\//.test(r.url) && typeof r.lang === 'string' && !isPt(r.lang)
    && (typeof r.id === 'string' || typeof r.id === 'number')
    && !(want.episode !== undefined && Number(r.season) > 0 && Number(r.episode) > 0 && (Number(r.season) !== want.season || Number(r.episode) !== want.episode)));
  const r = ok.find(x => String(x.lang).toLowerCase() === 'eng') ?? ok[0];
  return r ? { id: String(r.id), url: r.url as string, lang: String(r.lang).toLowerCase() } : undefined;
}

/** Só legendas do provedor público (OpenSubtitles v3 do Stremio) podem ser baixadas pela rota de IA. */
export const SOURCE_HOST = /(^|\.)strem\.io$|(^|\.)opensubtitles\.(org|com)$/i;

export interface Signer { sign(src: SourceSub): string; verify(token: string): SourceSub | undefined }
/** Token da rota /ia: HMAC com o segredo local, para ninguém fazer o addon baixar outra coisa. Vence em 30 dias. */
export function createSigner(secret: string, now: () => number = Date.now, ttlMs = 30 * 86400_000): Signer {
  const mac = (p: string) => createHmac('sha256', `ia:${secret}`).update(p).digest();
  return {
    sign(src) {
      const p = Buffer.from(JSON.stringify({ i: src.id, u: src.url, l: src.lang, exp: now() + ttlMs })).toString('base64url');
      return `${p}.${mac(p).toString('base64url')}`;
    },
    verify(token) {
      const [p, s, extra] = token.split('.');
      if (!p || !s || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(p + s)) return undefined;
      const want = mac(p), got = Buffer.from(s, 'base64url');
      if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
      let o: { i?: unknown; u?: unknown; l?: unknown; exp?: unknown };
      try { o = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { return undefined; }
      if (typeof o.u !== 'string' || typeof o.i !== 'string' || typeof o.l !== 'string' || typeof o.exp !== 'number' || now() > o.exp) return undefined;
      try { if (new URL(o.u).protocol !== 'https:' || !SOURCE_HOST.test(new URL(o.u).hostname)) return undefined; } catch { return undefined; }
      return { id: o.i, url: o.u, lang: o.l };
    },
  };
}

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models';
/** Flash primeiro (o mais fluente no estudo); Flash-Lite se o Flash recusar por cota ou não existir. */
const MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
const BATCH = 120;

class AiError extends Error { constructor(readonly code: string) { super(code); } }

/** Uma chamada ao Gemini: devolve as falas traduzidas, mesma quantidade e ordem. */
async function translateBatch(texts: string[], from: string, key: string, f: typeof fetch, signal: AbortSignal): Promise<string[]> {
  const prompt = 'Traduza para português do Brasil as falas de legenda abaixo (língua de origem: ' + langName(from) + '). '
    + 'É um drama/série: tom natural, coloquial, como legenda brasileira. Mantenha nomes próprios. Mantenha quebras de linha (\\n) e tags como <i>. '
    + 'Responda SÓ com JSON {"t":[...]} com exatamente ' + texts.length + ' itens, na mesma ordem.\n'
    + JSON.stringify({ t: texts });
  let last = 'IA_FALHOU';
  for (const model of MODELS) {
    const res = await f(`${GEMINI}/${model}:generateContent`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) { await res.body?.cancel(); throw new AiError('CHAVE_RECUSADA'); }
    if (res.status === 429 || res.status === 404) { await res.body?.cancel(); last = res.status === 429 ? 'COTA' : 'MODELO'; continue; }
    if (!res.ok) { await res.body?.cancel(); throw new AiError(`HTTP_${res.status}`); }
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] };
    const raw = body.candidates?.[0]?.content?.parts?.map(p => (typeof p.text === 'string' ? p.text : '')).join('') ?? '';
    let t: unknown;
    try { t = (JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, '')) as { t?: unknown }).t; } catch { throw new AiError('RESPOSTA_INVALIDA'); }
    if (!Array.isArray(t) || t.length !== texts.length || !t.every(x => typeof x === 'string')) throw new AiError('RESPOSTA_INVALIDA');
    return t as string[];
  }
  throw new AiError(last);
}

export interface AiOptions {
  /** Pasta do cache em disco (padrão: sem disco, só memória). */
  dir?: string;
  /** fetch da legenda fonte e do Gemini (testes passam o falso). */
  fetch?: typeof fetch;
  onLog?: (line: string) => void;
  /** Quanto a rota espera a tradução antes de entregar o aviso (padrão 8 s). */
  waitMs?: number;
  /** Teto de arquivos no disco (padrão 400) e traduções ao mesmo tempo (padrão 2). */
  maxFiles?: number;
  maxJobs?: number;
  now?: () => number;
}

/** Aviso que vai no lugar da legenda enquanto traduz (ou quando falhou). Dura 1 min a partir do começo. */
export function notice(text: string): string {
  return toSrt([{ start: '00:00:00,500', end: '00:01:00,000', text }]);
}

const NOTES: Record<string, string> = {
  CHAVE_RECUSADA: 'Legenda por IA: o Google recusou a chave do Gemini do seu link. Confira a chave na página do Atlas.',
  COTA: 'Legenda por IA: a cota grátis do Gemini acabou por agora. Tente de novo mais tarde.',
};

export function createAiSubtitles(o: AiOptions = {}) {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const waitMs = o.waitMs ?? 8000, maxFiles = o.maxFiles ?? 400, maxJobs = o.maxJobs ?? 2;
  const mem = new Map<string, string>();
  const jobs = new Map<string, Promise<string>>();
  /** Falha da LEGENDA (fonte quebrada, resposta inválida): vale para todos, por fonte. */
  const failed = new Map<string, { code: string; at: number }>();
  /** Falha da CHAVE (recusada, sem cota): só de quem tem a chave. Indexado pelo sha256 da chave, só em memória. */
  const keyFailed = new Map<string, { code: string; at: number }>();
  const KEY_CODES = new Set(['CHAVE_RECUSADA', 'COTA']);
  const TEN_MIN = 10 * 60_000;
  if (o.dir) mkdirSync(o.dir, { recursive: true });

  const fileOf = (h: string) => join(o.dir!, `${h}.srt`);
  function read(h: string): string | undefined {
    const m = mem.get(h);
    if (m) return m;
    if (!o.dir) return undefined;
    try { return readFileSync(fileOf(h), 'utf8'); } catch { return undefined; }
  }
  function write(h: string, srt: string) {
    if (mem.size >= 50) mem.delete(mem.keys().next().value!);
    mem.set(h, srt);
    if (!o.dir) return;
    const tmp = `${fileOf(h)}.tmp`;
    writeFileSync(tmp, srt, { mode: 0o600 });
    renameSync(tmp, fileOf(h));
    const files = readdirSync(o.dir).filter(x => x.endsWith('.srt'));
    if (files.length > maxFiles) {
      // apaga os mais antigos (só arquivos desta pasta, que o próprio addon escreveu)
      files.map(x => ({ x, t: statSync(join(o.dir!, x)).mtimeMs })).sort((a, b) => a.t - b.t).slice(0, files.length - maxFiles)
        .forEach(({ x }) => { try { unlinkSync(join(o.dir!, x)); } catch { /* já foi */ } });
    }
  }

  async function translate(src: SourceSub, key: string, h: string): Promise<string> {
    const t0 = now();
    const signal = AbortSignal.timeout(5 * 60_000);
    const res = await f(src.url, { signal, headers: { 'User-Agent': 'AtlasSimples/0.1' } });
    if (!res.ok) { await res.body?.cancel(); throw new AiError(`FONTE_HTTP_${res.status}`); }
    const text = await res.text();
    if (text.length > 2_000_000) throw new AiError('FONTE_GRANDE');
    const cues = parseSrt(text);
    if (cues.length < 5) throw new AiError('FONTE_VAZIA');
    const out: Cue[] = [];
    for (let i = 0; i < cues.length; i += BATCH) {
      const part = cues.slice(i, i + BATCH);
      const t = await translateBatch(part.map(c => c.text), src.lang, key, f, signal);
      part.forEach((c, j) => out.push({ ...c, text: t[j]!.trim() || c.text }));
    }
    const head: Cue = { start: '00:00:00,000', end: '00:00:05,000', text: `Legenda traduzida por IA (Gemini) do ${langName(src.lang)}. Pode ter erros.` };
    const srt = toSrt([head, ...out]);
    write(h, srt);
    o.onLog?.(`ia: legenda ${src.id} ${langName(src.lang)}→pt-BR ${cues.length} falas ${now() - t0}ms`);
    return srt;
  }

  return {
    /** A rota /ia: a legenda pronta, ou dispara a tradução e entrega o aviso se não ficar pronta no prazo. */
    async serve(src: SourceSub, key: string): Promise<string> {
      const h = createHash('sha256').update(src.url).digest('hex');
      const kh = createHash('sha256').update(`gemini:${key}`).digest('hex');
      const ready = read(h);
      if (ready) return ready;
      const kfail = keyFailed.get(kh);
      if (kfail && now() - kfail.at < TEN_MIN) return notice(NOTES[kfail.code]!);
      const fail = failed.get(h);
      if (fail && now() - fail.at < TEN_MIN) return notice(NOTES[fail.code] ?? 'Legenda por IA: não deu para traduzir esta legenda agora.');
      let job = jobs.get(h);
      if (!job) {
        if (jobs.size >= maxJobs) return notice('⏳ Legenda por IA: outras traduções na fila. Escolha a legenda de novo em 1 ou 2 minutos.');
        job = translate(src, key, h).catch(e => {
          const code = e instanceof AiError ? e.code : describeFailure(e);
          if (KEY_CODES.has(code)) {
            if (keyFailed.size >= 1000) keyFailed.delete(keyFailed.keys().next().value!);
            keyFailed.set(kh, { code, at: now() });
          } else failed.set(h, { code, at: now() });
          o.onLog?.(`ia:${code} ${src.id}`);
          throw e;
        }).finally(() => jobs.delete(h));
        job.catch(() => undefined);
        jobs.set(h, job);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<undefined>(r => { timer = setTimeout(() => r(undefined), waitMs); });
      try {
        const done = await Promise.race([job.catch(() => undefined), late]);
        if (done) return done;
      } finally { clearTimeout(timer); }
      const k2 = keyFailed.get(kh);
      if (k2 && now() - k2.at < TEN_MIN) return notice(NOTES[k2.code]!);
      const f2 = failed.get(h);
      if (f2) return notice(NOTES[f2.code] ?? 'Legenda por IA: não deu para traduzir esta legenda agora.');
      return notice('⏳ Traduzindo com IA (Gemini)… Volte em ~1 minuto e escolha a legenda "Português" do Atlas de novo.');
    },
  };
}
