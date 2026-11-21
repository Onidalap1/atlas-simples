/**
 * Bateria de busca (frente O). Normalmente chamada por `npm run bateria` (scripts/bateria.sh), que sobe uma
 * instância real na 7121, roda isto e para a instância.
 *
 * Fala só com o painel (só leitura) da instância em BATERIA_PORTA. Nunca a 7100 (a do usuário) nem a 7120 (teste).
 * Grava bateria/rodadas/<AAAA-MM-DD-HHMM>.json e .md e bateria/ULTIMA.md, comparando com a rodada anterior.
 * A chave de acesso só é usada na URL em memória: nunca impressa, nunca gravada (semSegredo confere).
 *
 * Opções: --so <grupo|id>[,…] (só parte da lista) · --sem-repeticao (sem a 2ª consulta com o cache completo)
 *   · --boletim <AAAA-MM-DD-HHMM> (só refaz o .md dessa rodada a partir do JSON gravado; sem rede, sem instância)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { FalhaPainel, anteriorDe, boletim, clientePainel, rodarBateria, semSegredo, type Rodada, type Titulo } from '../src/bateria.js';
import { describeFailure } from '../src/failure.js';
import { serverConfig } from '../src/config.js';

const porta = Number(process.env.BATERIA_PORTA ?? 7121);
if (!Number.isInteger(porta) || porta === 7100 || porta === 7120) {
  console.error('bateria: use outra porta (7100 é a do usuário, 7120 a de teste). Ex.: BATERIA_PORTA=7121');
  process.exit(1);
}
const args = process.argv.slice(2);
const pasta = 'bateria/rodadas';
const anteriorA = (nome: string): Rodada | undefined => {
  const nomes = existsSync(pasta) ? readdirSync(pasta).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)) : [];
  const ant = anteriorDe(nomes, nome);
  return ant ? JSON.parse(readFileSync(`${pasta}/${ant}.json`, 'utf8')) as Rodada : undefined;
};
const refazer = args.indexOf('--boletim');
if (refazer >= 0) {
  const nome = args[refazer + 1] ?? '';
  const rodada = JSON.parse(readFileSync(`${pasta}/${nome}.json`, 'utf8')) as Rodada;
  const md = semSegredo(boletim(rodada, anteriorA(nome)), [process.env.TORBOX_API_KEY, process.env.TMDB_API_KEY]);
  writeFileSync(`${pasta}/${nome}.md`, md);
  const ultima = existsSync(pasta) ? readdirSync(pasta).filter(n => n.endsWith('.json')).sort().at(-1) : undefined;
  if (ultima === `${nome}.json`) writeFileSync('bateria/ULTIMA.md', md);
  console.log(`bateria: boletim ${nome}.md refeito`);
  process.exit(0);
}
const so = (() => { const i = args.indexOf('--so'); return i >= 0 ? (args[i + 1] ?? '').split(',').filter(Boolean) : []; })();
const repetir = !args.includes('--sem-repeticao');

const arquivoChave = serverConfig(process.env).accessFile;
let chave: string | undefined;
if (existsSync(arquivoChave)) {
  try { chave = JSON.parse(readFileSync(arquivoChave, 'utf8')).key; } catch { /* sem chave: instância aberta */ }
}
const base = `http://127.0.0.1:${porta}`;
const comChave = chave ? `${base}/${chave}` : base;

const painel = clientePainel(comChave);

const lista = (JSON.parse(readFileSync('bateria/titulos.json', 'utf8')) as { titulos: Titulo[] }).titulos;
const titulos = so.length ? lista.filter(t => so.includes(t.grupo) || so.includes(t.id)) : lista;
if (!titulos.length) { console.error('bateria: nenhum título com esse filtro'); process.exit(1); }

let info: { torbox: boolean; prepare: boolean };
try {
  info = await painel.info();
} catch (e) {
  console.error(`bateria: o addon não respondeu na porta ${porta} (${describeFailure(e)})`);
  process.exit(1);
}
if (info.prepare) { console.error('bateria: a instância está com ATLAS_PREPARE=1; recuso (busca não pode baixar nada)'); process.exit(1); }
console.log(`bateria: ${titulos.length} títulos · porta ${porta} · TorBox ${info.torbox ? 'ligado (só leitura)' : 'desligado'}${repetir ? ' · com 2ª consulta' : ''}`);

const rodada = await rodarBateria({
  titulos, torbox: info.torbox, repetir,
  buscar: painel.buscar,
  rotulo: e => (e instanceof FalhaPainel ? e.code : describeFailure(e)),
  aviso: l => console.log(l),
});

mkdirSync(pasta, { recursive: true });
const anterior = anteriorA(rodada.nome);
const nomeAnterior = anterior?.nome;

const segredos = [chave, process.env.TORBOX_API_KEY, process.env.TMDB_API_KEY];
const texto = semSegredo(JSON.stringify(rodada, null, 1), segredos);
const md = semSegredo(boletim(rodada, anterior), segredos);
writeFileSync(`${pasta}/${rodada.nome}.json`, texto + '\n');
writeFileSync(`${pasta}/${rodada.nome}.md`, md);
writeFileSync('bateria/ULTIMA.md', md);
console.log(`bateria: gravado ${pasta}/${rodada.nome}.json e .md (e bateria/ULTIMA.md)${anterior ? `, comparado com ${nomeAnterior}` : ''}`);
