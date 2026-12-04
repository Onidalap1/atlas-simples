// Frente AT — teste do fluxo inteiro, SÓ LEITURA: buscar no grupo → achar o post que aponta para o canal →
// achar o vídeo do episódio no canal → servir por HTTP com Range em 127.0.0.1 (para ffprobe/ffplay/curl).
// Não entra em canal, não manda mensagem, não reage, não marca como lido. Não imprime sessão nem dados da conta.
// Uso: node scripts/telegram-at/fluxo.cjs "Never Give Up" 1 [porta=7130]
'use strict';
const http = require('node:http');
const { lib, lerSessao, cliente } = require('./comum.cjs');

const GRUPO = process.env.AT_GRUPO || 'DoramasRaposaDorameira';
const CANAL_PADRAO = process.env.AT_CANAL || 'VariadosReservaRaposa';
const titulo = process.argv[2] || 'Never Give Up';
const ep = Number(process.argv[3] || 1);
const porta = Number(process.argv[4] || 7130);
const NN = String(ep).padStart(2, '0');
const CHUNK = 512 * 1024;

const t0 = Date.now();
const passo = (s) => console.log(`[${String(Date.now() - t0).padStart(6)} ms] ${s}`);
const erro = (e) => e?.errorMessage || e?.code || e?.message || 'erro';

function nomeArquivo(doc) {
  const a = (doc?.attributes || []).find((x) => x.className === 'DocumentAttributeFilename');
  return a ? a.fileName : '';
}
function duracao(doc) {
  const a = (doc?.attributes || []).find((x) => x.className === 'DocumentAttributeVideo');
  return a ? Math.round(a.duration) : null;
}
function links(msg) {
  const out = new Set();
  const add = (u) => { const m = /t\.me\/([A-Za-z0-9_]+)\/(\d+)/.exec(u || ''); if (m) out.add(`${m[1]}/${m[2]}`); };
  for (const m of (msg.message || '').matchAll(/t\.me\/[A-Za-z0-9_]+\/\d+/g)) add(m[0]);
  for (const e of msg.entities || []) if (e.url) add(e.url);
  for (const row of msg.replyMarkup?.rows || []) for (const b of row.buttons || []) if (b.url) add(b.url);
  return [...out];
}
const epRe = new RegExp(String.raw`\b(?:ep|epis[oó]dio|e)\s*0*${ep}\b`, 'i');
const tituloRe = new RegExp(titulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, String.raw`[\s._-]*`), 'i');
const casaEp = (txt) => tituloRe.test(txt) && epRe.test(txt);

(async () => {
  const { telegram } = lib();
  const { Api } = telegram;
  const tg = cliente(lerSessao());
  await tg.connect();
  passo('conectado');

  // 1) Grupo: buscar o nome.
  let alvo = null;
  try {
    const msgs = await tg.getMessages(GRUPO, { search: titulo, limit: 50 });
    passo(`grupo @${GRUPO}: ${msgs.length} mensagens com "${titulo}"`);
    for (const m of msgs) {
      const ls = links(m).filter((l) => !l.startsWith(`${GRUPO}/`));
      if (ls.length) {
        console.log(`   msg ${m.id} (${new Date(m.date * 1000).toISOString().slice(0, 10)}): links ${ls.join(', ')}`);
        if (!alvo) alvo = ls[0];
      }
    }
  } catch (e) {
    passo(`grupo @${GRUPO}: falhou (${erro(e)})`);
  }
  const [canal, cardId] = alvo ? alvo.split('/') : [CANAL_PADRAO, null];
  passo(alvo ? `post da moderação aponta para ${alvo}` : `nenhum link achado; uso o canal padrão @${canal}`);

  // 2) Card da obra no canal.
  if (cardId) {
    try {
      const [card] = await tg.getMessages(canal, { ids: [Number(cardId)] });
      const txt = (card?.message || '').split('\n').slice(0, 3).join(' | ');
      passo(`card ${cardId}: ${card ? `${card.media?.className || 'texto'} · "${txt.slice(0, 120)}"` : 'não achado'}`);
    } catch (e) {
      passo(`card ${cardId}: falhou (${erro(e)})`);
    }
  }

  // 3) Episódio: (a) busca no canal; (b) mensagens logo depois do card.
  const candidatos = new Map();
  const olhar = (m, via) => {
    const doc = m.document || m.media?.document;
    if (!doc) return;
    const txt = `${m.message || ''} ${nomeArquivo(doc)}`;
    if (casaEp(txt) && !candidatos.has(m.id)) candidatos.set(m.id, { m, doc, via });
  };
  try {
    const a = await tg.getMessages(canal, { search: `${titulo} Ep ${NN}`, limit: 20 });
    a.forEach((m) => olhar(m, 'busca'));
    passo(`canal @${canal}: busca "${titulo} Ep ${NN}" → ${a.length} mensagens`);
  } catch (e) {
    passo(`canal @${canal}: busca falhou (${erro(e)})`);
  }
  if (cardId) {
    try {
      const b = await tg.getMessages(canal, { minId: Number(cardId), limit: 100, reverse: true });
      b.forEach((m) => olhar(m, 'depois-do-card'));
      passo(`canal @${canal}: ${b.length} mensagens depois do card`);
    } catch (e) {
      passo(`canal @${canal}: leitura depois do card falhou (${erro(e)})`);
    }
  }
  const lista = [...candidatos.values()];
  for (const c of lista) {
    console.log(`   ep? msg ${c.m.id} via ${c.via}: "${(c.m.message || '').split('\n')[0].slice(0, 80)}" · ${nomeArquivo(c.doc) || '(sem nome)'} · ${(Number(c.doc.size) / 1048576).toFixed(0)} MB · ${c.doc.mimeType} · ${duracao(c.doc) ?? '?'} s`);
  }
  if (!lista.length) { passo('episódio não achado'); await tg.disconnect(); process.exit(2); }
  const { doc, m: msg } = lista[0];
  const size = Number(doc.size);
  passo(`escolhido msg ${msg.id} (${(size / 1048576).toFixed(1)} MB)`);
  const local = new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: '' });

  // 4) HTTP com Range, só em 127.0.0.1.
  const server = http.createServer(async (req, res) => {
    if (req.url !== '/ep') { res.writeHead(404).end(); return; }
    const h = { 'Accept-Ranges': 'bytes', 'Content-Type': doc.mimeType || 'video/mp4' };
    const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    let ini = 0; let fim = size - 1;
    if (r) {
      if (r[1] === '') { ini = Math.max(0, size - Number(r[2])); } else { ini = Number(r[1]); if (r[2]) fim = Math.min(size - 1, Number(r[2])); }
      if (ini > fim || ini >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
      res.writeHead(206, { ...h, 'Content-Range': `bytes ${ini}-${fim}/${size}`, 'Content-Length': fim - ini + 1 });
    } else {
      res.writeHead(200, { ...h, 'Content-Length': size });
    }
    if (req.method === 'HEAD') { res.end(); return; }
    const t = Date.now();
    const alinhado = ini - (ini % CHUNK);
    let pos = alinhado; let enviados = 0; let fechado = false;
    req.on('close', () => { fechado = true; });
    try {
      for await (const chunk of tg.iterDownload({ file: local, dcId: doc.dcId, fileSize: bigInt(size), offset: bigInt(alinhado), requestSize: CHUNK })) {
        if (fechado) break;
        let pedaco = chunk;
        const a = Math.max(0, ini - pos); const b = Math.min(chunk.length, fim - pos + 1);
        pos += chunk.length;
        if (b <= a) { if (pos > fim) break; continue; }
        pedaco = chunk.subarray(a, b);
        enviados += pedaco.length;
        if (!res.write(pedaco)) await new Promise((ok) => res.once('drain', ok));
        if (pos > fim) break;
      }
    } catch (e) {
      console.log(`   range ${ini}-${fim}: erro ${erro(e)}`);
    }
    res.end();
    const s = (Date.now() - t) / 1000;
    console.log(`   GET bytes=${ini}-${fim === size - 1 ? '' : fim} → ${(enviados / 1048576).toFixed(1)} MB em ${s.toFixed(1)} s (${(enviados / 1048576 / Math.max(s, 0.001)).toFixed(1)} MB/s)${fechado ? ' · cliente fechou' : ''}`);
  });
  function bigInt(n) { return require(require('node:path').join(require('node:os').homedir(), '.cache/atlas-telegram-at/node_modules/big-integer'))(n); }
  server.listen(porta, '127.0.0.1', () => passo(`servindo em http://127.0.0.1:${porta}/ep (Ctrl+C para sair)`));
  process.on('SIGINT', async () => { server.close(); await tg.disconnect(); process.exit(0); });
})().catch((e) => { console.error('Falhou:', erro(e)); process.exit(1); });
