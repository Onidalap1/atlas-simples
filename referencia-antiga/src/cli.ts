import { identity } from './identity.js';
try { process.loadEnvFile('.env'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Falha ao ler .env. Confira permissao e formato.'); }
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { createApp } from './server.js';
import { normalizeAddonUrl } from './addon-url.js';
import { providers } from './providers/index.js';
import { SITE_IDS, type SiteId } from './providers/sites.js';
import { TorBox } from './torbox.js';
import { spawn } from 'node:child_process';
import { ProfileStore } from './profiles.js';
import { buildManifest } from './manifest.js';
import {AddonAccessLog} from './addon-access.js';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {openTelegramStore} from './telegram-vault.js';
import {TelegramAccount} from './telegram-account.js';
import {createBluDVBrowserFetch} from './providers/bludv-browser.js';
import {NativeDiscoveryCache,nativeCacheDirectory} from './native-cache.js';
import {OpenSubtitles} from './subtitles.js';

function openConfiguration(url: string): void {
  if (!process.argv.includes('--open') || process.env.ATLAS_NO_OPEN === '1') return;
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const browser = spawn(command, args, { stdio: 'ignore', detached: true });
  const fallback = () => console.log(`Abra a configuracao no navegador: ${url}`);
  browser.once('error', fallback);
  browser.once('exit', code => { if (code && code !== 0) fallback(); });
  browser.unref();
}

async function main() {
  const port = Number(process.env.PORT ?? identity.defaultPort);
  const host = process.env.HOST ?? (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT deve estar entre 1 e 65535.');
  let urls: string[] = [];
  let torrentSites: SiteId[] = [];
  let torboxKey = process.env.TORBOX_API_KEY?.trim() ?? '';
  let tmdbKey = process.env.TMDB_API_KEY?.trim() ?? '';
  try {
    const config = JSON.parse(await readFile('addon.config.json', 'utf8'));
    if (!config || typeof config !== 'object' || (config.upstreamAddons !== undefined && (!Array.isArray(config.upstreamAddons) || config.upstreamAddons.length > 10)))
      throw new Error('Configuração local inválida.');
    urls = (config.upstreamAddons ?? []).map((v: unknown) => {
      const url = typeof v === 'string' ? normalizeAddonUrl(v) : null;
      if (!url) throw new Error('URL de fonte inválida.');
      return url;
    });
    if (config.torrentSites !== undefined && (!Array.isArray(config.torrentSites) || config.torrentSites.some((id: unknown) => !SITE_IDS.includes(id as SiteId)))) throw new Error('Sites inválidos.');
    torrentSites = [...new Set<SiteId>(config.torrentSites ?? [])];
    if (config.torboxApiKey !== undefined && typeof config.torboxApiKey !== 'string') throw new Error('Chave inválida.');
    if (config.tmdbKey !== undefined && typeof config.tmdbKey !== 'string') throw new Error('Chave inválida.');
    torboxKey ||= config.torboxApiKey?.trim() ?? '';
    tmdbKey ||= config.tmdbKey?.trim() ?? '';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      // JSON.parse pode incluir trechos do arquivo; não exponha URLs ou tokens.
      throw new Error('Não foi possível ler addon.config.json. Confira URLs, torrentSites e campos de chave no exemplo.');
    }
  }
  const profiles = await ProfileStore.open('.atlas-profiles.json');
  const telegramAccount=new TelegramAccount(await openTelegramStore(fileURLToPath(new URL('../.local/telegram-account.vault',import.meta.url))));
  const addonAccess=await AddonAccessLog.open(fileURLToPath(new URL('../.local/addon-access.json',import.meta.url)));
  const nativeCache=process.env.ATLAS_NATIVE_CACHE==='0'?undefined:await NativeDiscoveryCache.open();
  const browserReader=process.env.ATLAS_BLUDV_BROWSER==='1'?createBluDVBrowserFetch({headless:process.env.ATLAS_BLUDV_BROWSER_HEADLESS!=='0',...(process.env.ATLAS_BLUDV_BROWSER_PERSISTENT==='1'?{profileDirectory:join(dirname(nativeCacheDirectory()),'bludv-browser-profile')}:{}),...(process.env.ATLAS_BLUDV_BROWSER_CHANNEL==='msedge'||process.env.ATLAS_BLUDV_BROWSER_CHANNEL==='chrome'?{channel:process.env.ATLAS_BLUDV_BROWSER_CHANNEL}:{})}):undefined;
  addonAccess.record({at:new Date().toISOString(),status:0,reason:'started',method:'other',client:'local'});
  const app = createApp({ providers, upstreamAddons: [...new Set(urls)], torrentSites, nativeCache, indexFirst:process.env.ATLAS_INDEX_FIRST!=='0', ...(browserReader?{siteFetch:browserReader.fetch,siteTimeouts:{bludv:180000}}:{}), ...(tmdbKey ? { metaOptions: { tmdbKey } } : {}), onSearch: search => {
    if (search.state === 'searching' && !search.title) console.log(`Busca recebida: ${search.type} ${search.id ?? ''}`);
    if (search.state === 'complete') {
      console.log(`Busca concluida: ${search.titlePt || search.title || search.id}. Torrents/links encontrados: ${search.found}; resultados enviados: ${search.returned}. TorBox desta consulta: ${search.torboxConfigured ? 'configurado' : 'sem chave'}.`);
      for (const source of search.sourceStatuses ?? []) console.log(`  ${source.id}: ${source.message}`);
    }
    if (search.state === 'invalid-id' || search.state === 'error') console.log(`Busca sem resposta: ${search.state === 'invalid-id' ? 'ID ou tipo nao suportado' : 'falha interna; consulte o diagnostico'}.`);
  } }, { profiles,telegramAccount,...(process.env.ATLAS_OPENSUBTITLES_API_KEY?.trim()?{subtitles:new OpenSubtitles(process.env.ATLAS_OPENSUBTITLES_API_KEY.trim())}:{}),onAddonAccess:entry=>addonAccess.record(entry), ...(torboxKey ? { torbox: new TorBox(torboxKey) } : {}), publicBaseUrl: process.env.PUBLIC_BASE_URL,
    onPlayback: d=>console.log(`Reproducao: ${d.method} ${d.id??'pedido expirado'}; ${d.state}; HTTP ${d.status??'aguardando'}; ${d.durationMs} ms.`) });
  app.once('close',()=>{void Promise.all([browserReader?.close(),nativeCache?.flush()]);});
  app.on('error', (err: NodeJS.ErrnoException) => {
    console.error(err.code === 'EADDRINUSE' ? `A porta ${port} já está em uso.` : `Falha ao iniciar: ${err.code ?? 'erro de rede'}`);
    process.exitCode = 1;
  });
  app.listen(port, host, () => {
    console.log(`\nAtlas Stream ${buildManifest().version}`);
    console.log('\n=== NESTE COMPUTADOR ===');
    console.log(`Configuração: http://127.0.0.1:${port}/configure`);
    console.log(`Manifest:     http://127.0.0.1:${port}/manifest.json`);
    console.log(`Fontes locais configuradas: ${urls.length}`);
    console.log(`Sites de torrent: ${torrentSites.join(', ') || 'selecione em /configure'}`);
    console.log(`Leitor BluDV: ${browserReader?`navegador ${process.env.ATLAS_BLUDV_BROWSER_CHANNEL==='msedge'?'Edge':process.env.ATLAS_BLUDV_BROWSER_CHANNEL==='chrome'?'Chrome':'Chromium'}, ${process.env.ATLAS_BLUDV_BROWSER_HEADLESS==='0'?'visível':'sem janela'}, perfil ${process.env.ATLAS_BLUDV_BROWSER_PERSISTENT==='1'?'exclusivo persistente':'temporário'}`:'HTTP padrão'}`);
    console.log(`Índice local de descobertas: ${!nativeCache?'desativado':nativeCache.stats().available?'ativo; observações de até 30 dias':'indisponível; consultas pela rede preservadas'}`);
    console.log(`TorBox geral: ${torboxKey ? 'configurado' : 'sem chave geral; as chaves dos perfis pessoais sao aplicadas em cada busca'}`);
    if (!urls.length && !torrentSites.length) console.log('Adicione fontes em /configure ou no arquivo addon.config.json.');
    if (host === '0.0.0.0') {
      console.log('\n=== CELULAR / TV NA MESMA REDE WI-FI ===');
      let found = false;
      for (const [name, addrs] of Object.entries(networkInterfaces()))
        for (const a of addrs ?? [])
          if (a.family === 'IPv4' && !a.internal) {
            found = true;
            console.log(`Interface:    ${name}`);
            console.log(`Na rede:      http://${a.address}:${port}/configure`);
            console.log(`Nuvio:        http://${a.address}:${port}/manifest.json`);
          }
      if (!found) console.log('Nenhum IPv4 de rede encontrado. Conecte o computador ao Wi-Fi e reinicie.');
      console.log('Use o endereco da interface conectada a mesma rede do celular/TV.');
    }
    console.log('\nDeixe esta janela aberta enquanto usa o addon. Ctrl+C para encerrar.\n');
    openConfiguration(`http://127.0.0.1:${port}/configure`);
  });
}
main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
