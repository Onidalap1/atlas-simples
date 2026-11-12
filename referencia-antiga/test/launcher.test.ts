import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
// @ts-expect-error O iniciador e JavaScript nativo para rodar antes de instalar o TypeScript.
import { dependenciesReady, fingerprint, prepareDependencies, supportedNode } from '../scripts/iniciar.mjs';

const folders: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'stream-hub-launcher-')); folders.push(root);
  writeFileSync(join(root, 'package.json'), '{"version":"0.2.1"}');
  writeFileSync(join(root, 'package-lock.json'), '{"lockfileVersion":3}');
  return root;
}
afterEach(() => { for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }); });

describe('requisitos do iniciador', () => {
  it.skipIf(process.platform !== 'win32')('exercita o iniciador no Windows PowerShell 5.1', () => {
    const result = spawnSync(join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('./windows-launcher.ps1', import.meta.url)),
    ], { encoding: 'utf8', timeout: 90_000, windowsHide: true });
    expect(result.error, result.stderr).toBeUndefined();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain('PASS: 18 verificacoes Windows');
  }, 95_000);
  it('rejeita Node ausente/invalido/antigo e aceita as versoes suportadas', () => {
    for (const v of ['', 'node', 'v20.19.0', 'v22.9.9', 'v22.10.0-rc.1']) expect(supportedNode(v)).toBe(false);
    for (const v of ['v22.10.0', '22.21.1', 'v24.1.0', 'v26.0.0']) expect(supportedNode(v)).toBe(true);
    expect(supportedNode('v22.10.0', '>=24.0')).toBe(false);
    expect(supportedNode('v24.1.1', '>=24.1.2')).toBe(false);
  });
  it('detecta instalacao ausente, incompleta e mudanca no lockfile', () => {
    const root = fixture(); const check = vi.fn(() => true);
    expect(dependenciesReady('/npm-cli.js', root, check)).toBe(false);
    expect(check).not.toHaveBeenCalled();
    mkdirSync(join(root, 'node_modules'));
    expect(dependenciesReady('/npm-cli.js', root, check)).toBe(true);
    expect(check).toHaveBeenCalledTimes(2);
    writeFileSync(join(root, 'node_modules/.atlas-install.json'), JSON.stringify({ fingerprint: fingerprint(root) }));
    writeFileSync(join(root, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}');
    check.mockClear();
    expect(dependenciesReady('/npm-cli.js', root, check)).toBe(false);
    expect(check).not.toHaveBeenCalled();
    expect(dependenciesReady('/npm-cli.js', root, () => false, true)).toBe(false);
    expect(dependenciesReady('/npm-cli.js', root, () => true, true)).toBe(true);
  });
});
describe('instalacao com consentimento e nova verificacao', () => {
  const log = () => {};
  it('nao pede instalacao nem baixa nada se os requisitos estao prontos', async () => {
    const ask = vi.fn(); const install = vi.fn(); const mark = vi.fn();
    expect(await prepareDependencies({ ready: () => true, ask, install, mark, log })).toBe(true);
    expect(ask).not.toHaveBeenCalled(); expect(install).not.toHaveBeenCalled();
  });
  it('cancela sem instalar quando a pessoa responde nao', async () => {
    const install = vi.fn(); const mark = vi.fn();
    expect(await prepareDependencies({ ready: () => false, ask: () => false, install, mark, log })).toBe(false);
    expect(install).not.toHaveBeenCalled(); expect(mark).not.toHaveBeenCalled();
  });
  it('apos sim, instala e verifica de novo antes de marcar sucesso', async () => {
    const ready = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const install = vi.fn(() => true); const mark = vi.fn();
    expect(await prepareDependencies({ ready, ask: () => true, install, mark, log })).toBe(true);
    expect(ready).toHaveBeenCalledTimes(2); expect(install).toHaveBeenCalledOnce(); expect(mark).toHaveBeenCalledOnce();
  });
  it('nao anuncia sucesso quando o instalador termina mas ainda faltam requisitos', async () => {
    const ask = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false); const mark = vi.fn();
    expect(await prepareDependencies({ ready: () => false, ask, install: () => true, mark, log })).toBe(false);
    expect(mark).not.toHaveBeenCalled();
  });
  it('encerra depois de falha sem entrar em ciclo de reinstalacao', async () => {
    const ready = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const install = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(await prepareDependencies({ ready, ask: () => true, install, mark: () => {}, log })).toBe(false);
    expect(install).toHaveBeenCalledTimes(1);
  });
});

 it('porta ocupada interrompe antes de instalar dependencias ou gravar marcador',async()=>{
 const {createServer}=await import('node:http');const server=createServer((_req,res)=>res.end(JSON.stringify({id:'another-service'})));await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{const root=fixture();mkdirSync(join(root,'scripts'));mkdirSync(join(root,'src'));writeFileSync(join(root,'package.json'),JSON.stringify({engines:{node:'>=22.10'}}));writeFileSync(join(root,'src/cli.ts'),'');writeFileSync(join(root,'.env.example'),'');writeFileSync(join(root,'scripts/iniciar.mjs'),readFileSync(new URL('../scripts/iniciar.mjs',import.meta.url)));
 const port=(server.address() as import('node:net').AddressInfo).port;
 const result=await new Promise<{code:number|null;text:string}>((resolve,reject)=>{const child=spawn(process.execPath,[join(root,'scripts/iniciar.mjs')],{cwd:root,env:{...process.env,PORT:String(port)},windowsHide:true,timeout:10000});let text='';child.stdout.on('data',d=>text+=d);child.stderr.on('data',d=>text+=d);child.once('error',reject);child.once('exit',code=>resolve({code,text}));});
 expect(result.code,result.text).toBe(1);expect(result.text).toContain('ja esta em uso');expect(result.text).not.toContain('Deseja baixar');expect(existsSync(join(root,'node_modules'))).toBe(false);expect(existsSync(join(root,'.env'))).toBe(false);
 }finally{await new Promise<void>(r=>server.close(()=>r()));}
 },15000);
