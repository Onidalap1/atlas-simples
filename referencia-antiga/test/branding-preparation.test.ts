import {expect,it,vi} from 'vitest';
import {request} from 'node:http';
import type {AddressInfo} from 'node:net';
import {createApp} from '../src/server.js';
import {TorBox} from '../src/torbox.js';

it('manifest usa imagem absoluta da mesma origem, sem caminho privado; favicon e SVG acessíveis',async()=>{
 const app=createApp({providers:[]});await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+(app.address()as AddressInfo).port;
 try{
  for(const path of ['/manifest.json','/e30/manifest.json']){const m=await(await fetch(base+path)).json();expect(m.logo).toBe(base+'/assets/atlas-mascot-rounded-v1.png');expect(m.description).toContain('TorBox');expect(m.logo).not.toContain('/e30/');expect((await fetch(m.logo)).status).toBe(200);}
  expect((await fetch(base+'/assets/atlas-icon.svg')).headers.get('content-type')).toBe('image/svg+xml');
  const icon=await fetch(base+'/favicon.ico',{redirect:'manual'});expect(icon.status).toBe(302);expect(icon.headers.get('location')).toBe('/assets/atlas-mascot-rounded-v1.png');
  const foreign:any=await new Promise((resolve,reject)=>{const req=request(base+'/manifest.json',{headers:{Host:'foreign.test'}},res=>{let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve(JSON.parse(body)));});req.on('error',reject);req.end();});expect(foreign.logo).toBeUndefined();
 }finally{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));}
});

it.each([
 ['stalled (no seeds)','waiting-for-seeders'],
 ['downloading','preparing'],
])('preparação existente %s informa motivo sem recriar torrent nem pedir vídeo',async(state,reason)=>{
 const hash='a'.repeat(40);
 const fetcher=vi.fn(async()=>Response.json({success:true,data:[{hash,id:42,download_finished:false,download_present:false,download_state:state,progress:0.24,seeds:0}]}));
 const client=new TorBox('synthetic-secret',fetcher as typeof fetch);
 await expect(client.resolve('magnet:?xt=urn:btih:'+hash,hash,undefined,undefined,'Ogiva',true)).rejects.toMatchObject({status:503,reason});
 expect(fetcher).toHaveBeenCalledTimes(1);expect(String(fetcher.mock.calls[0])).not.toContain('createtorrent');
});
