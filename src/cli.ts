import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createApp } from './server.js';
import { createSearch, warmSources } from './search.js';
import { knaben } from './sources/knaben.js';
import { apibay } from './sources/apibay.js';
import { nyaa } from './sources/nyaa.js';
import { comando } from './sources/comando.js';
import { therarbg } from './sources/therarbg.js';
import { redetorrents } from './sources/redetorrents.js';
import { baixetorrent } from './sources/baixetorrent.js';
import { aniraws } from './sources/aniraws.js';
import { setSourceLog } from './sources/http.js';
import { setMetaLog, setTmdb, warmTmdb } from './meta.js';
import { TorBox, type AccountTorrent } from './torbox.js';
import { createCleanup } from './cleanup.js';
import { createTokens, loadSecret } from './tokens.js';
import { loadAccessKey } from './access.js';
import { createSubtitles } from './subtitles.js';

import { serverConfig } from './config.js';

// Frente AH: porta, interface, URL pública, pasta de dados e segredos pelo ambiente (padrão: o uso de casa).
const config = serverConfig(process.env);
const port = config.port;
const sources = [comando, redetorrents, baixetorrent, therarbg, knaben, apibay, nyaa, aniraws];
const search = createSearch({ sources });

// A chave só existe aqui, vinda do ambiente. Nunca é impressa nem gravada.
const key = process.env.TORBOX_API_KEY?.trim();
const prepare = process.env.ATLAS_PREPARE === '1';
const prepareLimit = Number(process.env.ATLAS_PREPARE_LIMIT) > 0 ? Number(process.env.ATLAS_PREPARE_LIMIT) : 2;
// Frente Y: o que o addon mandou baixar fica anotado (hash + id) para a limpeza que só o usuário aprova.
const preparedFile = config.preparedFile;
const onPrepared = (e: { hash: string; torrentId?: number; at: number }) => {
  try {
    const list = existsSync(preparedFile) ? JSON.parse(readFileSync(preparedFile, 'utf8')) : [];
    writeFileSync(preparedFile, JSON.stringify([...(Array.isArray(list) ? list : []), { ...e, at: new Date(e.at).toISOString() }].slice(-500), null, 1));
  } catch { /* anotação é ajuda, não pode derrubar o /play */ }
};
const client = key ? new TorBox(key) : undefined;
// 👤 14/11 (frente AA): com ATLAS_PREPARE, apaga sozinho SÓ o que está no registro e parado sem seeders há 24 h.
const cleanup = client && prepare ? createCleanup({
  torbox: client,
  read: () => { const l = existsSync(preparedFile) ? JSON.parse(readFileSync(preparedFile, 'utf8')) : []; return Array.isArray(l) ? l : []; },
  write: entries => writeFileSync(preparedFile, JSON.stringify(entries, null, 1)),
  onLog: line => log(line),
}) : undefined;
const torbox = client
  ? { client, tokens: createTokens(config.tokenSecret ?? loadSecret(config.secretFile)), prepare, prepareLimit, onPrepared,
      ...(cleanup ? { onAccount: (a: AccountTorrent[]) => { void cleanup(a); } } : {}) }
  : undefined;
// Chave do TMDB (opcional): só para o título pt-BR. Também só daqui, do ambiente; nunca impressa nem gravada.
const tmdbKey = process.env.TMDB_API_KEY?.trim();
if (tmdbKey) setTmdb({ key: tmdbKey });
// Chave de acesso no caminho (👤 13/11: gerada sozinha, arquivo local fora do Git). Nunca vai para o log.
const accessKey = config.accessKey ?? loadAccessKey(config.accessFile);
const publicUrl = config.publicUrl;

function log(line: string) { console.log(new Date().toISOString().slice(11, 19), line); }
setSourceLog(log); // avisa quando o DNS de uma fonte foi recuperado por DNS sobre HTTPS
setMetaLog(log); // idem para os metadados (Cinemeta, Kitsu e TMDB)

createApp({ search, accessKey, ...(process.env.ATLAS_AVISO_VIDEO === "1" ? { noticeVideo: true } : {}), ...(process.env.ATLAS_LABEL?.trim() ? { label: process.env.ATLAS_LABEL.trim() } : {}), subtitles: createSubtitles({ onLog: log }), ...(torbox ? { torbox } : {}), ...(publicUrl ? { publicUrl } : {}), onLog: log })
  .listen({ port, ...(config.host ? { host: config.host } : {}) }, () => {
    console.log(`Atlas Simples na porta ${port}${config.host ? ` (só ${config.host})` : ''}: http://127.0.0.1:${port}/<chave>/manifest.json (link completo: npm run endereco)`);
    console.log(torbox
      ? `Modo TorBox: ligado (/play resolve o episódio${prepare ? '; ATLAS_PREPARE=1: pode baixar o que não está em cache' : '; só o que já está em cache'})`
      : 'Modo TorBox: desligado (sem TORBOX_API_KEY; streams de torrent puro)');
    console.log(tmdbKey
      ? 'Título PT (TMDB): ligado (Comando, RedeTorrents e Baixe Torrent buscam também pelo nome em português)'
      : 'Título PT (TMDB): desligado (sem TMDB_API_KEY; busca só pelo título original)');
    // Depois do listen, sem esperar: a 1ª busca não paga o DNS frio do Comando (getaddrinfo lento + DoH).
    void warmSources(sources, log).catch(() => {});
    // Frente V: o TMDB também (DNS do sistema levou 2,7–3,1 s só para ele); pedido sem chave.
    if (tmdbKey) void warmTmdb(log);
  });
