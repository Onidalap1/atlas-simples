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
import { TorBox } from './torbox.js';
import { createTokens, loadSecret } from './tokens.js';
import { loadAccessKey } from './access.js';
import { createSubtitles } from './subtitles.js';

const port = Number(process.env.PORT ?? 7100);
const sources = [comando, redetorrents, baixetorrent, therarbg, knaben, apibay, nyaa, aniraws];
const search = createSearch({ sources });

// A chave só existe aqui, vinda do ambiente. Nunca é impressa nem gravada.
const key = process.env.TORBOX_API_KEY?.trim();
const prepare = process.env.ATLAS_PREPARE === '1';
const torbox = key
  ? { client: new TorBox(key), tokens: createTokens(loadSecret(process.env.ATLAS_SECRET_FILE ?? 'atlas-secret.local.json')), prepare }
  : undefined;
// Chave do TMDB (opcional): só para o título pt-BR. Também só daqui, do ambiente; nunca impressa nem gravada.
const tmdbKey = process.env.TMDB_API_KEY?.trim();
if (tmdbKey) setTmdb({ key: tmdbKey });
// Chave de acesso no caminho (👤 13/11: gerada sozinha, arquivo local fora do Git). Nunca vai para o log.
const accessKey = loadAccessKey(process.env.ATLAS_ACCESS_FILE ?? 'atlas-acesso.local.json');
const publicUrl = process.env.ATLAS_PUBLIC_URL?.trim().replace(/\/+$/, '') || undefined;

const log = (line: string) => console.log(new Date().toISOString().slice(11, 19), line);
setSourceLog(log); // avisa quando o DNS de uma fonte foi recuperado por DNS sobre HTTPS
setMetaLog(log); // idem para os metadados (Cinemeta, Kitsu e TMDB)

createApp({ search, accessKey, subtitles: createSubtitles({ onLog: log }), ...(torbox ? { torbox } : {}), ...(publicUrl ? { publicUrl } : {}), onLog: log })
  .listen(port, () => {
    console.log(`Atlas Simples na porta ${port}: http://127.0.0.1:${port}/<chave>/manifest.json (link completo: npm run endereco)`);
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
