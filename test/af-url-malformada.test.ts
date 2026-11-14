import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.js';
import { createSearch } from '../src/search.js';

const closers: (() => void)[] = [];
afterEach(() => { while (closers.length) closers.pop()!(); });

describe('frente AF 1: URL malformada', () => {
  it('%E0%A4%A em /subtitles e em /stream: 200 vazio, nunca 500 nem erro', async () => {
    const lines: string[] = [];
    const app = createApp({ search: createSearch({ sources: [] }), resolve: async () => { throw new Error('x'); }, subtitles: async () => ({ subtitles: [] }), onLog: l => lines.push(l) });
    await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    closers.push(() => { app.closeAllConnections(); app.close(); });
    const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
    const sub = await fetch(`${base}/subtitles/movie/%E0%A4%A.json`);
    expect(sub.status).toBe(200);
    expect(await sub.json()).toEqual({ subtitles: [] });
    expect(lines.some(l => l.startsWith('erro:'))).toBe(false);
    const st = await fetch(`${base}/stream/movie/%E0%A4%A.json`);
    expect(st.status).toBe(200);
    expect(await st.json()).toEqual({ streams: [] });
  });
});

