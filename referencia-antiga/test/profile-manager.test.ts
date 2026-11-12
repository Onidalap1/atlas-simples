import{afterAll,beforeAll,expect,it}from'vitest';
import{mkdtemp,readFile,rm}from'node:fs/promises';
import{join}from'node:path';
import{tmpdir,networkInterfaces}from'node:os';
import type{AddressInfo}from'node:net';
import{request}from'node:http';
import{createApp,loopbackAddress}from'../src/server.js';
import{ProfileStore}from'../src/profiles.js';
import{normalizeConfig}from'../src/config.js';
let dir:string,store:ProfileStore,base:string,token:string,id:string,app:ReturnType<typeof createApp>;
const rawStatus=(url:string,headers:Record<string,string>)=>new Promise<number>((resolve,reject)=>{const req=request(url,{headers},res=>{res.resume();res.on('end',()=>resolve(res.statusCode||0));});req.on('error',reject);req.end();});
beforeAll(async()=>{dir=await mkdtemp(join(tmpdir(),'atlas-manager-'));store=await ProfileStore.open(join(dir,'profiles.json'));id=await store.save({config:normalizeConfig({sites:['nyaa'],sitesOnly:true,tmdbKey:'synthetic-tmdb-secret',adns:['https://external.test/private-addon-token/manifest.json']}),torboxApiKey:'synthetic-torbox-secret',name:'Meu Nuvio'});app=createApp({providers:[],torrentSites:[]},{profiles:store});await new Promise<void>(r=>app.listen(0,'0.0.0.0',r));base='http://127.0.0.1:'+(app.address()as AddressInfo).port;const text=await(await fetch(base+'/configure')).text();token=JSON.parse(text.match(/const bootstrap = (.+);/)![1]!).csrf;});
afterAll(async()=>{app.closeAllConnections();await new Promise<void>(r=>app.close(()=>r()));await rm(dir,{recursive:true,force:true});});
it('lista resumos somente com nonce local; não expõe config, credenciais ou addon privado',async()=>{
 const original=await readFile(join(dir,'profiles.json'),'utf8');const r=await fetch(base+'/api/profiles',{headers:{'X-Config-Token':token}});expect(r.status).toBe(200);expect(r.headers.get('access-control-allow-origin')).toBeNull();expect(r.headers.get('cache-control')).toBe('no-store');const text=await r.text();for(const secret of ['synthetic-tmdb-secret','synthetic-torbox-secret','private-addon-token'])expect(text).not.toContain(secret);expect(JSON.parse(text).profiles[0]).toMatchObject({id,name:'Meu Nuvio',sites:1,tmdbConfigured:true,torboxConfigured:true});expect(await readFile(join(dir,'profiles.json'),'utf8')).toBe(original);
});
const unsafeHeaders:Record<string,string>[]=[{}, {'X-Config-Token':'wrong'}, {Origin:'https://outside.test'}, {Origin:'null'},{'Sec-Fetch-Site':'cross-site'},{Host:'evil.test'}];
it.each(unsafeHeaders)('bloqueia listagem sem prova de origem: %j',async override=>{
 if(override.Host){expect(await rawStatus(base+'/api/profiles',{'X-Config-Token':token,...override})).toBe(403);return;}
 const r=await fetch(base+'/api/profiles',{headers:{'X-Config-Token':token,...override}});if(!Object.keys(override).length){expect(r.status).toBe(200);expect((await fetch(base+'/api/profiles')).status).toBe(403);}else expect(r.status).toBe(403);
});
it('não aceita LAN nem mesmo com Host e cabeçalhos forjados de loopback',async()=>{
 const ip=Object.values(networkInterfaces()).flat().find(a=>a?.family==='IPv4'&&!a.internal)?.address;if(!ip)return;
 expect(await rawStatus(`http://${ip}:${(app.address()as AddressInfo).port}/api/profiles`,{Host:new URL(base).host,'X-Config-Token':token,'X-Forwarded-For':'127.0.0.1'})).toBe(403);
});
it('define loopback pelo socket, sem aceitar texto de IP parecido',()=>{
 for(const ip of ['127.0.0.1','::1','::ffff:127.0.0.1'])expect(loopbackAddress(ip)).toBe(true);
 for(const ip of ['192.168.1.8','127.0.0.1.evil','::ffff:192.168.1.8','8.8.8.8',undefined])expect(loopbackAddress(ip)).toBe(false);
});
it('salvar nome mantém ID e chaves vazias; persistência é compatível com perfis antigos',async()=>{
 const r=await fetch(base+'/api/profiles',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Config-Token':token},body:JSON.stringify({profileId:id,profileName:'TV da sala',config:{sites:['aniraws'],sitesOnly:true},tmdbKey:'',torboxApiKey:''})});expect(r.status).toBe(201);expect((await r.json()).path).toBe('/'+id+'/manifest.json');const reopened=await ProfileStore.open(join(dir,'profiles.json'));expect(reopened.get(id)).toMatchObject({name:'TV da sala',torboxApiKey:'synthetic-torbox-secret',config:{tmdbKey:'synthetic-tmdb-secret'}});expect((await readFile(join(dir,'profiles.json.backup'),'utf8')).includes('Meu Nuvio')).toBe(true);
});
it('nome de perfil não é HTML executável e nomes inválidos são recusados',async()=>{
 const headers={Origin:base,'Content-Type':'application/json','X-Config-Token':token};
 for(const profileName of ['x'.repeat(61),'line\nsecond'])expect((await fetch(base+'/api/profiles',{method:'POST',headers,body:JSON.stringify({profileId:id,profileName,config:{}})})).status).toBe(400);
 const r=await fetch(base+'/api/profiles',{method:'POST',headers,body:JSON.stringify({profileId:id,profileName:'</script><script>bad()</script>',config:{}})});expect(r.status).toBe(201);const html=await(await fetch(base+'/'+id+'/configure')).text();expect(html).not.toContain('</script><script>bad()');expect(html).toContain('\\u003c/script>');
});
it('não inclui lista no bootstrap público e serve apenas o asset permitido',async()=>{
 const html=await(await fetch(base+'/configure')).text();expect(html).not.toContain(id);expect((await fetch(base+'/assets/atlas-mascot.png')).headers.get('content-type')).toBe('image/png');expect((await fetch(base+'/assets/.atlas-profiles.json')).status).not.toBe(200);
});
