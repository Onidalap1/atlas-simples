// Frente AT — teste: o TorBox baixa um post público do Telegram (hoster "Telegram", t.me) e devolve o link dele.
// Rodado PELO USUÁRIO no terminal dele: pede a chave do TorBox escondida (não vai para histórico, log nem arquivo).
// Adiciona UM item na lista de web downloads da conta (com OK do usuário); não apaga nada.
// Não imprime a chave nem o link de download (só o host). Testa Range e ffprobe no link do TorBox.
// Uso: node scripts/telegram-at/torbox-webdl.cjs https://t.me/VariadosReservaRaposa/9035
'use strict';
const crypto = require('node:crypto');
const readline = require('node:readline');
const { execFileSync } = require('node:child_process');

const API = 'https://api.torbox.app/v1/api';
const link = process.argv[2] || 'https://t.me/VariadosReservaRaposa/9035';
const idExistente = process.argv[3]; // reaproveita um item já criado (não adiciona outro)
const t0 = Date.now();
const passo = (s) => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s] ${s}`);

function perguntarOculto(texto) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.startsWith(texto)) rl.output.write(texto); };
    rl.question(texto, (r) => { rl.close(); process.stdout.write('\n'); resolve(r.trim()); });
  });
}

(async () => {
  const key = await perguntarOculto('Chave do TorBox (não aparece): ');
  const api = async (p, init = {}) => {
    const r = await fetch(API + p, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(`${p.split('?')[0]} → HTTP ${r.status} ${j.error || ''} ${String(j.detail || '').slice(0, 120)}`);
    return j.data;
  };
  const hash = crypto.createHash('md5').update(link).digest('hex');

  const c1 = await api(`/webdl/checkcached?hash=${hash}&format=list`).catch((e) => `erro: ${e.message}`);
  passo(`checkcached antes: ${JSON.stringify(c1)?.slice(0, 160)}`);

  let id = idExistente;
  if (!id) {
    const form = new URLSearchParams({ link });
    const cr = await api('/webdl/createwebdownload', { method: 'POST', body: form, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    id = cr.webdownload_id ?? cr.id;
    passo(`createwebdownload: id ${id} · hash ${cr.hash ? cr.hash.slice(0, 8) : '?'}`);
  } else passo(`reaproveitando o item ${id} (nada adicionado)`);

  let item;
  for (let i = 0; i < 240; i++) {
    item = await api(`/webdl/mylist?id=${id}&bypass_cache=true`);
    const pr = Math.round((item.progress || 0) * 100);
    passo(`estado ${item.download_state} · ${pr}% · ${((item.download_speed || 0) / 1048576).toFixed(1)} MB/s · ${item.name || ''}`);
    const pronto = item.download_finished || item.download_present || item.cached || /complet|cached|ready|upload/i.test(item.download_state || '') || (item.files || []).length > 0;
    if (i === 0) passo(`campos: ${Object.keys(item).join(',')} · cached=${item.cached} · finished=${item.download_finished} · present=${item.download_present} · files=${(item.files || []).length}`);
    if (pronto) break;
    if (/error|failed/i.test(item.download_state || '')) process.exit(3);
    await new Promise((ok) => setTimeout(ok, 5000));
  }
  const file = (item.files || [])[0];
  if (!file) { passo('sem arquivo pronto'); process.exit(2); }
  passo(`arquivo: ${file.short_name || file.name} · ${(file.size / 1048576).toFixed(1)} MB · ${file.mimetype || ''}`);

  const q = new URLSearchParams({ token: key, web_id: String(id), file_id: String(file.id), redirect: 'false' });
  const url = await api(`/webdl/requestdl?${q}`);
  passo(`requestdl: link em ${new URL(url).host}`);

  const tr = Date.now();
  const r = await fetch(url, { headers: { Range: 'bytes=120000000-120000999' } });
  await r.arrayBuffer();
  passo(`Range no meio: HTTP ${r.status} · Accept-Ranges ${r.headers.get('accept-ranges')} · ${Date.now() - tr} ms`);

  const tv = Date.now();
  const r2 = await fetch(url, { headers: { Range: 'bytes=0-41943039' } });
  const n = (await r2.arrayBuffer()).byteLength;
  const s = (Date.now() - tv) / 1000;
  passo(`40 MB seguidos: ${(n / 1048576).toFixed(1)} MB em ${s.toFixed(1)} s (${(n / 1048576 / s).toFixed(1)} MB/s)`);

  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height', '-of', 'compact', url], { timeout: 60000 }).toString();
    passo(`ffprobe:\n${out.trim()}`);
  } catch { passo('ffprobe falhou'); }

  const c2 = await api(`/webdl/checkcached?hash=${hash}&format=list`).catch((e) => `erro: ${e.message}`);
  passo(`checkcached depois: ${JSON.stringify(c2)?.slice(0, 160)}`);
  passo('fim. O item fica na sua lista de web downloads do TorBox (não apaguei).');
})().catch((e) => { console.error('Falhou:', e.message.replace(/token=[^&\s]+/g, 'token=…')); process.exit(1); });
