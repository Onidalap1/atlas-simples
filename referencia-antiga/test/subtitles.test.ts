import {describe,it,expect,vi} from 'vitest';
import {OpenSubtitles,subtitleRequest,matchedSubtitles,type SubtitleRequest} from '../src/subtitles.js';
import type {StreamQuery} from '../src/types.js';
const q:StreamQuery={type:'series',idKind:'imdb',id:'tt1234567',rawId:'tt1234567:2:3',season:2,episode:3};
const r:SubtitleRequest={query:q,videoHash:'a123456789abcdef',videoSize:12345678,filename:'Synthetic.S02E03.mkv'};
const data=()=>({data:[{attributes:{language:'pt-BR',moviehash_match:true,machine_translated:false,ai_translated:false,foreign_parts_only:false,nb_cd:1,feature_details:{feature_type:'Episode',parent_imdb_id:1234567,season_number:2,episode_number:3},files:[{file_id:123,cd_number:1,file_name:'synthetic.srt'}]}}]});
const signal=()=>AbortSignal.timeout(2000);
describe('native subtitle matching',()=>{
 it('requires a file hash and size; BTIH, paths and duplicate extras cannot become file identity',()=>{
  expect(subtitleRequest(q,new URLSearchParams({videoHash:r.videoHash,videoSize:String(r.videoSize),filename:r.filename!}).toString())).toEqual(r);
  for(const extras of ['',`videoHash=${'b'.repeat(40)}&videoSize=200000`,`videoHash=${r.videoHash}&videoSize=99`,`videoHash=${r.videoHash}&videoHash=${r.videoHash}&videoSize=200000`,`videoHash=${r.videoHash}&videoSize=200000&filename=C%3A%5Cprivate.mkv`,`videoHash=${r.videoHash}&videoSize=200000&url=https%3A%2F%2Fsecret.test`])expect(subtitleRequest(q,extras)).toBeUndefined();
  expect(subtitleRequest({...q,idKind:'kitsu',id:'123'},`videoHash=${r.videoHash}&videoSize=200000`)).toBeUndefined();
 });
 it('requires Portuguese hash matches with exact episode, and keeps regional labels',()=>{
  expect(matchedSubtitles(data(),r)).toEqual([{fileId:123,lang:'pob',label:'PT-BR',match:'provider-hash'}]);
  const v=data();v.data[0]!.attributes.language='pt-PT';expect(matchedSubtitles(v,r)[0]).toMatchObject({lang:'por',label:'PT-PT'});
 });
 it.each(['moviehash_match','language','ai_translated','machine_translated','foreign_parts_only','nb_cd'])('rejects unsupported/ambiguous attribute %s',key=>{
  const v=data();(v.data[0]!.attributes as any)[key]=key==='language'?'en':key==='moviehash_match'?false:key==='nb_cd'?2:true;expect(matchedSubtitles(v,r)).toEqual([]);
 });
 it.each(['parent_imdb_id','season_number','episode_number','feature_type'])('rejects contradictory %s despite hash match',key=>{const v=data();(v.data[0]!.attributes.feature_details as any)[key]=key==='feature_type'?'Movie':999;expect(matchedSubtitles(v,r)).toEqual([]);});
 it('does not accept a movie based on a series ID or multipart subtitle',()=>{
  expect(matchedSubtitles(data(),{...r,query:{...q,type:'movie'}})).toEqual([]);
  const v=data();v.data[0]!.attributes.files.push({file_id:124,cd_number:2,file_name:'part2.srt'});expect(matchedSubtitles(v,r)).toEqual([]);
 });
 it('matches a movie only on its own IMDb feature, not a parent ID',()=>{
  const v=data();(v.data[0]!.attributes as any).feature_details={feature_type:'Movie',imdb_id:1234567};
  expect(matchedSubtitles(v,{...r,query:{type:'movie',idKind:'imdb',id:q.id,rawId:q.id}})).toHaveLength(1);
  (v.data[0]!.attributes as any).feature_details.imdb_id=7654321;expect(matchedSubtitles(v,{...r,query:{...q,type:'movie'}})).toEqual([]);
 });
 it('does not call any service when file identity is unavailable',async()=>{
  const f=vi.fn();expect(await new OpenSubtitles('synthetic',f).search({...r,videoHash:''},signal())).toEqual([]);expect(f).not.toHaveBeenCalled();
 });
 it('calls only the official search API; no filename/key in URL and no download during search',async()=>{
  const f=vi.fn(async(input:any,init:any)=>{const u=new URL(String(input));expect(u.origin).toBe('https://api.opensubtitles.com');expect(u.pathname).toBe('/api/v1/subtitles');expect(u.searchParams.get('parent_imdb_id')).toBe('1234567');expect(u.searchParams.get('moviehash_match')).toBe('only');expect(u.searchParams.get('languages')).toBe('pt-br,pt-pt');expect(u.searchParams.get('season_number')).toBe('2');expect(u.href).not.toContain('Synthetic');expect(u.href).not.toContain('synthetic-key');expect(init.headers['Api-Key']).toBe('synthetic-key');expect(init.redirect).toBe('error');return Response.json(data());});
  expect(await new OpenSubtitles('synthetic-key',f).search(r,signal())).toHaveLength(1);expect(f).toHaveBeenCalledOnce();
 });
 it('quota generation only happens on download; accepts only the documented HTTPS host/path',async()=>{
  const f=vi.fn(async(input:any,init:any)=>{expect(String(input)).toBe('https://api.opensubtitles.com/api/v1/download');expect(init.method).toBe('POST');expect(JSON.parse(init.body)).toEqual({file_id:123});return Response.json({link:'https://www.opensubtitles.com/download/synthetic/subfile.srt'});});
  expect(await new OpenSubtitles('synthetic',f).download(123,signal())).toContain('/download/');
  for(const link of ['http://www.opensubtitles.com/download/a','https://127.0.0.1/download/a','https://www.opensubtitles.com.evil.test/download/a','https://www.opensubtitles.com@evil.test/download/a','https://www.opensubtitles.com/profile/a'])await expect(new OpenSubtitles('synthetic',async()=>Response.json({link})).download(123,signal())).rejects.toThrow();
 });
 it('bounds bodies and respects rate-limit cooldown without retrying',async()=>{
  const f=vi.fn(async()=>new Response('',{status:429,headers:{'Retry-After':'60'}}));const client=new OpenSubtitles('synthetic',f);await expect(client.search(r,signal())).rejects.toThrow();await expect(client.search(r,signal())).rejects.toThrow();expect(f).toHaveBeenCalledOnce();
  await expect(new OpenSubtitles('synthetic',async()=>new Response('x'.repeat(512*1024+1))).search(r,signal())).rejects.toThrow('large');
 });
 it('limits concurrent API work, then allows later requests after release',async()=>{
  let finish!:()=>void;const gate=new Promise<void>(resolve=>finish=resolve);const f=vi.fn(async()=>{await gate;return Response.json(data());});const client=new OpenSubtitles('synthetic',f);const a=client.search(r,signal()),b=client.search(r,signal());await expect(client.search(r,signal())).rejects.toThrow();finish();await Promise.all([a,b]);expect(await client.search(r,signal())).toHaveLength(1);expect(f).toHaveBeenCalledTimes(3);
 });
 it('bounds sequential API requests and restores budget after a minute',async()=>{
  let now=100000;const f=vi.fn(async()=>Response.json(data()));const client=new OpenSubtitles('synthetic',f,()=>now);for(let i=0;i<20;i++)await client.search(r,signal());await expect(client.search(r,signal())).rejects.toThrow('budget');expect(f).toHaveBeenCalledTimes(20);now+=60001;expect(await client.search(r,signal())).toHaveLength(1);
 });
});
