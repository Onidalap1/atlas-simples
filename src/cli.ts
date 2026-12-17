import { createApp } from './server.js';
import { createSearch, warmSources } from './search.js';
import { knaben } from './sources/knaben.js';
import { apibay } from './sources/apibay.js';
import { nyaa } from './sources/nyaa.js';
import { comando, torrentdosfilmes } from './sources/comando.js';
// BluDV (`bludv` em sources/comando.ts) fica no código mas FORA da lista: desde 17/12 os magnets ficam atrás de um funil de anúncios
// (/gate/go → promobr.online → "toque em um anúncio"). Para reativar: importar `bludv` e pô-lo de volta em `sources`.
import { therarbg } from './sources/therarbg.js';
import { redetorrents } from './sources/redetorrents.js';
import { baixetorrent } from './sources/baixetorrent.js';
import { aniraws } from './sources/aniraws.js';
import { setSourceLog } from './sources/http.js';
import { setMetaLog, setTmdb, warmTmdb } from './meta.js';
import { createTokens, loadSecret } from './tokens.js';
import { createAccounts } from './userconfig.js';
import { createSubtitles } from './subtitles.js';
import { createYouTube } from './youtube.js';
import { createAiSubtitles, createSigner } from './ai-subtitles.js';
import { dirname, join } from 'node:path';

import { serverConfig } from './config.js';
import { installLogScrub } from './scrub.js';
import { createSeal } from './telegram-seal.js';
import { createTelegram } from './telegram.js';
import { createTelegramLogin } from './telegram-login.js';
import { gramjsConnect, gramjsLogin } from './telegram-gramjs.js';
import QRCode from 'qrcode';

installLogScrub(); // frente AO: cinto de segurança, todo log passa pelo filtro de chaves/links

// Frente AH: porta, interface, URL pública, pasta de dados e segredos pelo ambiente (padrão: o uso de casa).
const config = serverConfig(process.env);
const port = config.port;
const sources = [comando, torrentdosfilmes, redetorrents, baixetorrent, therarbg, knaben, apibay, nyaa, aniraws];
const search = createSearch({ sources });

// Frente AL (👤 01/12): cada pessoa põe a PRÓPRIA chave do TorBox no link (/<cfg>/manifest.json, montado na página /).
// A VM não guarda chave do TorBox; ATLAS_PREPARE, registro e limpeza ficam desligados nesse modo.
if (process.env.TORBOX_API_KEY) console.log('Aviso: TORBOX_API_KEY no ambiente é ignorada (frente AL: a chave vem do link de cada pessoa). Tire-a do ambiente.');
const secret = config.tokenSecret ?? loadSecret(config.secretFile);
// 👤 17/12: ATLAS_PREPARE=1 liga o "abrir baixa" também nos links (só o que a pessoa clica; no máximo ATLAS_PREPARE_LIMIT ativos, padrão 2).
// Sem registro nem limpeza: o addon nunca apaga nada da conta de ninguém.
const prepareOn = process.env.ATLAS_PREPARE === '1';
const prepareLimit = Number(process.env.ATLAS_PREPARE_LIMIT) > 0 ? Math.floor(Number(process.env.ATLAS_PREPARE_LIMIT)) : undefined;
const accounts = createAccounts({ tokens: createTokens(secret), onLog: line => log(line), ...(prepareOn ? { prepare: true, ...(prepareLimit ? { prepareLimit } : {}) } : {}) });
// Frente AW (👤 04/12): Telegram pela sessão de cada link, cifrada com chave derivada do mesmo segredo. A VM não grava nada.
const seal = createSeal(secret);
const telegram = {
  seal,
  search: createTelegram({ connect: gramjsConnect, onLog: line => log(line) }),
  login: createTelegramLogin({ connect: gramjsLogin, seal, onLog: line => log(line) }),
  qrSvg: (text: string) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
};
// Frente AS (👤 04/12): YouTube oficial (sem chave; 1 busca a cada 10 s) e legenda PT por IA (chave Gemini de cada link).
const youtube = createYouTube({ onLog: line => log(line) });
const signer = createSigner(secret);
const ai = createAiSubtitles({ dir: join(dirname(config.secretFile), 'legendas-ia'), onLog: line => log(line) });
// Chave do TMDB (opcional): só para o título pt-BR. Também só daqui, do ambiente; nunca impressa nem gravada.
const tmdbKey = process.env.TMDB_API_KEY?.trim();
if (tmdbKey) setTmdb({ key: tmdbKey });
// Link aberto (👤 01/12). Chave de acesso no caminho só se ATLAS_ACCESS_KEY vier no ambiente. Nunca vai para o log.
const accessKey = config.accessKey;
const publicUrl = config.publicUrl;

function log(line: string) { console.log(new Date().toISOString().slice(11, 19), line); }
setSourceLog(log); // avisa quando o DNS de uma fonte foi recuperado por DNS sobre HTTPS
setMetaLog(log); // idem para os metadados (Cinemeta, Kitsu e TMDB)

createApp({ search, accounts, telegram, ...(accessKey ? { accessKey } : {}), ...(process.env.ATLAS_AVISO_VIDEO === "1" ? { noticeVideo: true } : {}), ...(process.env.ATLAS_LABEL?.trim() ? { label: process.env.ATLAS_LABEL.trim() } : {}), subtitles: createSubtitles({ onLog: log, ai: signer }), youtube, ...(publicUrl ? { publicUrl } : {}), onLog: log }, { signer, ai })
  .listen({ port, ...(config.host ? { host: config.host } : {}) }, () => {
    console.log(`Atlas Simples na porta ${port}${config.host ? ` (só ${config.host})` : ''}: http://127.0.0.1:${port}/ (página para montar o link de cada pessoa)`);
    console.log('Modo TorBox: pela chave de cada link (só o que já está em cache); link sem chave = torrent puro');
    console.log(tmdbKey
      ? 'Título PT (TMDB): ligado (Comando, RedeTorrents e Baixe Torrent buscam também pelo nome em português)'
      : 'Título PT (TMDB): desligado (sem TMDB_API_KEY; busca só pelo título original)');
    // Depois do listen, sem esperar: a 1ª busca não paga o DNS frio do Comando (getaddrinfo lento + DoH).
    void warmSources(sources, log).catch(() => {});
    // Frente V: o TMDB também (DNS do sistema levou 2,7–3,1 s só para ele); pedido sem chave.
    if (tmdbKey) void warmTmdb(log);
  });
