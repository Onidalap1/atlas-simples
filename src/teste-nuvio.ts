/**
 * `npm run teste-nuvio`: instância de TESTE para o simulador de Apple TV (NuvioOS) no mesmo Mac.
 * http://127.0.0.1:7120/teste/manifest.json · busca e metadados reais · TorBox FALSO · vídeo local.
 * Não lê o Chaveiro, nem TORBOX_API_KEY, nem TMDB_API_KEY, nem os arquivos locais da instância real.
 * Documentação: docs/TESTE-NUVIO.md.
 */
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { createSearch, warmSources } from './search.js';
import { installLogScrub } from './scrub.js';
import { knaben } from './sources/knaben.js';
import { apibay } from './sources/apibay.js';
import { nyaa } from './sources/nyaa.js';
import { comando } from './sources/comando.js';
import { therarbg } from './sources/therarbg.js';
import { redetorrents } from './sources/redetorrents.js';
import { baixetorrent } from './sources/baixetorrent.js';
import { aniraws } from './sources/aniraws.js';
import { setSourceLog } from './sources/http.js';
import { setMetaLog } from './meta.js';
import { createSubtitles } from './subtitles.js';
import { startTestInstance, TEST_PORT } from './teste/instancia.js';
import { swiftVideoTool, type VideoTool } from './teste/video.js';

installLogScrub();
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const videoDir = join(root, '.teste-nuvio');
const logFile = join(root, 'teste-nuvio.log');
const port = Number(process.env.ATLAS_TESTE_PORT ?? TEST_PORT);

const sources = [comando, redetorrents, baixetorrent, therarbg, knaben, apibay, nyaa, aniraws];
let tool: Promise<VideoTool> | undefined;
const videoTool = () => (tool ??= swiftVideoTool(videoDir, join(root, 'scripts', 'video-teste.swift')));

try {
  const { origin, log } = await startTestInstance({
    port, search: createSearch({ sources }), subtitles: createSubtitles({ onLog: line => log(`  ${line}`) }),
    videoDir, videoTool, logFile,
  });
  setSourceLog(line => log(`  ${line}`));
  setMetaLog(line => log(`  ${line}`));
  log(`Atlas Simples (TESTE) em ${origin}/manifest.json (só 127.0.0.1; TorBox FALSO; log em teste-nuvio.log)`);
  void warmSources(sources, line => log(`  ${line}`)).catch(() => {});
  // Compila o gerador e faz um vídeo de conferência já na partida: o 1º /play não paga os ~3 s do swiftc.
  void (async () => {
    try {
      const t = await videoTool();
      const file = join(videoDir, 'conferencia.mp4');
      await t.make(file, ['Atlas Simples (TESTE)', 'Vídeo de conferência da partida']);
      const p = await t.probe(file);
      log(`video: gerador pronto (${p.codec} ${p.width}x${p.height} ${p.seconds}s tocável=${p.playable})`);
    } catch {
      log('video: FALHA ao compilar/gerar (precisa do swiftc do Xcode); o /play vai responder erro');
    }
  })();
} catch (error) {
  console.error(`Não parti: ${(error as Error).message}`);
  process.exit(1);
}
