/**
 * Vídeo local da instância de teste: MP4 H.264 (o AVPlayer do tvOS toca) gerado por `scripts/video-teste.swift`
 * com AVFoundation/CoreText do próprio macOS. Nada é baixado: o `swiftc` do Xcode compila o programa na partida.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { VideoRequest } from './torbox-falso.js';

const run = promisify(execFile);
const SECONDS = 20;

export interface VideoTool {
  /** Gera o MP4 em `file` com as linhas na tela. */
  make(file: string, lines: string[]): Promise<void>;
  /** Conferência no lugar do ffprobe: codec, tamanho, duração, se o AVFoundation acha tocável. */
  probe(file: string): Promise<Record<string, unknown>>;
}

/** Compila o gerador (se a fonte mudou) em `dir` e devolve as duas operações. */
export async function swiftVideoTool(dir: string, source: string): Promise<VideoTool> {
  mkdirSync(dir, { recursive: true });
  const bin = join(dir, 'video-teste');
  if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(source).mtimeMs) {
    await run('swiftc', ['-O', source, '-o', bin], { timeout: 180_000 });
  }
  return {
    async make(file, lines) { await run(bin, [file, String(SECONDS), ...lines], { timeout: 60_000 }); },
    async probe(file) { return JSON.parse((await run(bin, ['--probe', file], { timeout: 30_000 })).stdout); },
  };
}

/** As linhas que vão na tela: obra / temporada / episódio / arquivo escolhido. */
export function screenLines(r: VideoRequest): string[] {
  const c = r.claim;
  const kind = c?.k === 'movie' ? 'filme' : c?.k === 'anime' ? 'anime' : c?.k === 'series' ? 'série' : '?';
  const ep = c?.e !== undefined ? `${c.s !== undefined ? `Temporada ${c.s} · ` : ''}Episódio ${c.e}` : c ? 'Filme (sem episódio)' : 'Pedido desconhecido';
  const leaf = r.file.split('/').pop() ?? r.file;
  return [
    'Atlas Simples (TESTE) — vídeo falso',
    `Obra: ${r.title.slice(0, 60)} (${kind})`,
    `Pedido: ${ep}`,
    `Arquivo escolhido: ${leaf.slice(0, 60)}`,
    `Torrent: ${r.hash.slice(0, 8)} · TorBox FALSO, nada da sua conta`,
  ];
}

/** Guarda os vídeos já gerados (mesmo pedido = mesmo arquivo) e serve o endereço `/<chave>/video/<n>.mp4`. */
export function createVideos(o: { dir: string; tool: () => Promise<VideoTool>; origin: string }) {
  const byKey = new Map<string, Promise<number>>();
  const files = new Map<number, string>();
  let next = 1;
  async function link(r: VideoRequest): Promise<string> {
    const key = [r.hash, r.file, r.claim?.k, r.claim?.s, r.claim?.e].join('|');
    let job = byKey.get(key);
    if (!job) {
      const n = next++;
      job = (async () => {
        const file = join(o.dir, `${n}.mp4`);
        await (await o.tool()).make(file, screenLines(r));
        files.set(n, file);
        return n;
      })();
      job.catch(() => byKey.delete(key));
      byKey.set(key, job);
    }
    return `${o.origin}/video/${await job}.mp4`;
  }
  return { link, file: (n: number) => files.get(n) };
}
