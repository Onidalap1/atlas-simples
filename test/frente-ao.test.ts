import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { techOf } from '../src/tech.js';
import { toStream } from '../src/format.js';
import { scrubLog } from '../src/scrub.js';
import { createApp, manifest } from '../src/server.js';
import { createSearch } from '../src/search.js';
import type { Candidate } from '../src/types.js';

const H = 'b'.repeat(40);
const cand = (title: string, extra: Partial<Candidate> = {}): Candidate => ({
  title, hash: H, magnet: `magnet:?xt=urn:btih:${H}`, source: 'TheRARBG', audioPt: true, subPt: false, resolution: '2160p', pack: false, ...extra,
});

describe('frente AO — detalhes técnicos só do que está escrito', () => {
  it('lê codec, HDR, origem, serviço e canais do nome do release', () => {
    expect(techOf('Dune.2021.2160p.NF.WEB-DL.DDP5.1.Atmos.DV.HDR.HEVC-GRP')).toEqual({
      audio: '5.1 Atmos', video: 'HEVC · Dolby Vision + HDR · NF WEB-DL',
    });
    expect(techOf('Filme 1080p BluRay x264 DTS 7.1 SDR')).toEqual({ audio: '7.1', video: 'H.264 · SDR · BluRay' });
    expect(techOf('[ToonsHub] Apothecary S03E01 1080p CR WEB-DL MULTi AAC2.0 H.264').video).toBe('H.264 · CR WEB-DL');
    expect(techOf('Série S01 AV1 WEBRip HDR10+')).toEqual({ video: 'AV1 · HDR10+ · WEBRip' });
  });
  it('nada inventado: sem marca no nome, sem linha', () => {
    expect(techOf('Breaking Bad 2ª Temporada Dublado 1080p')).toEqual({});
    expect(techOf('Windows 2.0 Tutorial MAX HDTV'.replace('HDTV', ''))).toEqual({}); // 2.0 sem codec de áudio
  });
  it('formato novo da lista: 4 linhas, só com o que existe', () => {
    const t = toStream(cand('Show S01 2160p NF WEB-DL DDP5.1 Atmos DV HDR HEVC', { ptFromPage: true, pack: true, sizeBytes: 31.3 * 1024 ** 3, seeders: 5 }), { url: 'http://x/play/a.b', cache: 'cached' }).title.split('\n');
    expect(t).toContain('🇧🇷 Áudio PT (MediaInfo) · 🔊 5.1 Atmos');
    expect(t).toContain('🎬 HEVC · Dolby Vision + HDR · NF WEB-DL');
    expect(t).toContain('📦 Pacote da temporada · 2160p · 31.3 GB · 👥 5 · TheRARBG');
    expect(t.at(-1)).toBe('⚡ Em cache no TorBox');
  });
  it('sem detalhes técnicos o título fica como era (sem linhas vazias)', () => {
    const t = toStream(cand('Breaking Bad Dublado', { resolution: '1080p' })).title.split('\n');
    expect(t).toEqual(['Breaking Bad Dublado', '🇧🇷 Áudio PT', '1080p · TheRARBG']);
  });
});

describe('frente AO — filtro final do log (cinto de segurança)', () => {
  const CFG = 'eyJ0b3Rib3giOiJ4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHgifQ';
  it('apaga config, token do /play, api_key, token, cookie e Authorization', () => {
    const casos = [
      `GET /${CFG}/stream/series/tt0903747:2:3.json`,
      `redirecionou para https://atlas-nuviotv.duckdns.org/${CFG}/play/abc123_-XYZ.def456_-UVW`,
      'GET /play/eyJhIjoxfQ.AbCdEf_-123456',
      'https://api.themoviedb.org/3/find/tt1?api_key=0123456789abcdef0123456789abcdef&language=pt-BR',
      'https://api.torbox.app/v1/api/torrents/requestdl?token=SEGREDO123&file_id=2',
      'Cookie: session=abc; cf_clearance=zzz',
      'Authorization: Bearer abc.def.ghi',
      'authorization=Basic Zm9vOmJhcg==',
    ];
    for (const c of casos) {
      const out = scrubLog(c);
      for (const bad of [CFG, 'abc123_-XYZ', 'AbCdEf_-123456', '0123456789abcdef0123456789abcdef', 'SEGREDO123', 'cf_clearance=zzz', 'Bearer abc', 'Zm9vOmJhcg']) expect(out, c).not.toContain(bad);
    }
    expect(scrubLog(casos[0]!)).toBe('GET /[oculto]/stream/series/tt0903747:2:3.json');
    expect(scrubLog('api_key=abc&x=1')).toBe('api_key=[oculto]&x=1');
  });
  it('base64url longo solto no caminho sai; texto comum e hash de 40 hex ficam', () => {
    expect(scrubLog('/QWxhZGRpbjpvcGVuIHNlc2FtZVF3ZXJ0eXVpb3A/manifest.json')).toBe('/[oculto]/manifest.json');
    expect(scrubLog('busca tt0903747:2:3 → 12 streams em 4,0 s (Comando: DNS_ERROR)')).toBe('busca tt0903747:2:3 → 12 streams em 4,0 s (Comando: DNS_ERROR)');
    expect(scrubLog(`hash ${H} ok`)).toBe(`hash ${H} ok`);
    expect(scrubLog('/stream/series/tt0903747:2:3.json')).toBe('/stream/series/tt0903747:2:3.json');
  });
});

describe('frente AO — ícone do addon no manifest', () => {
  let srv: ReturnType<typeof createApp> | undefined;
  afterEach(() => new Promise<void>(r => srv ? srv.close(() => r()) : r()));
  const boot = async () => {
    srv = createApp({ search: createSearch({ sources: [] }) });
    await new Promise<void>(r => srv!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(srv!.address() as AddressInfo).port}`;
  };
  it('logo = PNG do próprio host, a partir do Host da requisição, sem chave no caminho', async () => {
    const base = await boot();
    // Atrás do Caddy (loopback): Host + X-Forwarded-Proto: https. O fetch não deixa trocar o Host, então vai por node:http.
    const get = (headers: Record<string, string>) => new Promise<{ logo?: string }>((ok, ko) => {
      const r = request(`${base}/manifest.json`, { headers }, res => { let b = ''; res.on('data', d => (b += d)); res.on('end', () => ok(JSON.parse(b))); });
      r.on('error', ko); r.end();
    });
    expect((await get({ host: 'atlas.example.org', 'x-forwarded-proto': 'https' })).logo).toBe('https://atlas.example.org/icone.png');
    expect((await get({ host: 'atlas.example.org' })).logo).toBe('http://atlas.example.org/icone.png');
    expect((await get({ host: 'a b/../x' })).logo).toBeUndefined(); // Host estranho: sem logo, nunca inventado
    const img = await fetch(`${base}/icone.png`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/png');
    expect([...new Uint8Array(await img.arrayBuffer()).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
  it('manifest estático não leva logo (sem host conhecido)', () => { expect((manifest as Record<string, unknown>).logo).toBeUndefined(); });
});
