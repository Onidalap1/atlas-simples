/**
 * Bateria de busca (frente O). Normalmente chamada por `npm run bateria` (scripts/bateria.sh), que sobe uma
 * instância real na 7121, roda isto e para a instância.
 *
 * Fala só com o painel (só leitura) da instância em BATERIA_PORTA. Nunca a 7100 (a do usuário) nem a 7120 (teste).
 * Grava bateria/rodadas/<AAAA-MM-DD-HHMM>.json e .md e bateria/ULTIMA.md, comparando com a rodada anterior.
 * A chave de acesso só é usada na URL em memória: nunca impressa, nunca gravada (semSegredo confere).
 *
 * Opções: --so <grupo|id>[,…] (só parte da lista) · --sem-repeticao (sem a 2ª consulta com o cache completo)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { anteriorDe, boletim, rodarBateria, semSegredo, type Rodada, type Titulo } from '../src/bateria.js';
import { describeFailure } from '../src/failure.js';
import type { StreamReport } from '../src/handler.js';

const porta = Number(process.env.BATERIA_PORTA ?? 7121);
if (!Number.isInteger(porta) || porta === 7100 || porta === 7120) {
  console.error('bateria: use outra porta (7100 é a do usuário, 7120 a de teste). Ex.: BATERIA_PORTA=7121');
  process.exit(1);
}
const args = process.argv.slice(2);
const so = (() => { const i = args.indexOf('--so'); return i >= 0 ? (args[i + 1] ?? '').split(',').filter(Boolean) : []; })();
const repetir = !args.includes('--sem-repeticao');

const arquivoChave = process.env.ATLAS_ACCESS_FILE ?? 'atlas-acesso.local.json';
let chave: string | undefined;
if (existsSync(arquivoChave)) {
  try { chave = JSON.parse(readFileSync(arquivoChave, 'utf8')).key; } catch { /* sem chave: instância aberta */ }
}
const base = `http://127.0.0.1:${porta}`;
const comChave = chave ? `${base}/${chave}` : base;

class FalhaHttp extends Error { constructor(readonly code: string) { super(code); } }
async function json<T>(caminho: string, ms = 30_000): Promise<T> {
  const res = await fetch(comChave + caminho, { signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new FalhaHttp(`HTTP_${res.status}`);
  return await res.json() as T;
}

const lista = (JSON.parse(readFileSync('bateria/titulos.json', 'utf8')) as { titulos: Titulo[] }).titulos;
const titulos = so.length ? lista.filter(t => so.includes(t.grupo) || so.includes(t.id)) : lista;
if (!titulos.length) { console.error('bateria: nenhum título com esse filtro'); process.exit(1); }

let info: { torbox: boolean; prepare: boolean };
try {
  info = await json('/painel/api/info', 5000);
} catch (e) {
  console.error(`bateria: o addon não respondeu na porta ${porta} (${describeFailure(e)})`);
  process.exit(1);
}
if (info.prepare) { console.error('bateria: a instância está com ATLAS_PREPARE=1; recuso (busca não pode baixar nada)'); process.exit(1); }
console.log(`bateria: ${titulos.length} títulos · porta ${porta} · TorBox ${info.torbox ? 'ligado (só leitura)' : 'desligado'}${repetir ? ' · com 2ª consulta' : ''}`);

const rodada = await rodarBateria({
  titulos, torbox: info.torbox, repetir,
  buscar: (tipo, id) => json<StreamReport>(`/painel/api/stream/${tipo}/${encodeURIComponent(id)}`),
  rotulo: e => (e instanceof FalhaHttp ? e.code : describeFailure(e)),
  aviso: l => console.log(l),
});

const pasta = 'bateria/rodadas';
mkdirSync(pasta, { recursive: true });
const nomes = readdirSync(pasta).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5));
const nomeAnterior = anteriorDe(nomes, rodada.nome);
const anterior = nomeAnterior ? JSON.parse(readFileSync(`${pasta}/${nomeAnterior}.json`, 'utf8')) as Rodada : undefined;

const segredos = [chave, process.env.TORBOX_API_KEY, process.env.TMDB_API_KEY];
const texto = semSegredo(JSON.stringify(rodada, null, 1), segredos);
const md = semSegredo(boletim(rodada, anterior), segredos);
writeFileSync(`${pasta}/${rodada.nome}.json`, texto + '\n');
writeFileSync(`${pasta}/${rodada.nome}.md`, md);
writeFileSync('bateria/ULTIMA.md', md);
console.log(`bateria: gravado ${pasta}/${rodada.nome}.json e .md (e bateria/ULTIMA.md)${anterior ? `, comparado com ${nomeAnterior}` : ''}`);
