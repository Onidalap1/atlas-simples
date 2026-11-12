import { createHash } from 'node:crypto';
import type { StreamQuery } from './types.js';
import { serviceEvent } from './trace.js';
import { retryAfter } from './source-policy.js';

export interface CatalogEpisode { id: string; season: number; episode: number; released?: string }
export function catalogSnapshotValid(value:unknown,showId:string):value is CatalogEpisode[] {
  if(!Array.isArray(value)||value.length>10000)return false;
  const coordinates=new Set<string>();
  return value.every(ep=>{
    if(!ep||typeof ep!=='object'||typeof ep.id!=='string'||!Number.isSafeInteger(ep.season)||ep.season<0||!Number.isSafeInteger(ep.episode)||ep.episode<0||ep.id!==`${showId}:${ep.season}:${ep.episode}`)return false;
    const coordinate=`${ep.season}:${ep.episode}`;if(coordinates.has(coordinate))return false;coordinates.add(coordinate);return true;
  });
}
export interface EpisodeMapping {
  status: 'verified' | 'unavailable' | 'ambiguous' | 'conflicting' | 'unmapped';
  reason: string;
  requested: { idKind: 'imdb' | 'kitsu'; id: string; season?: number; episode: number };
  inputOrder: 'unspecified' | 'cinemeta' | 'kitsu-entry';
  target?: { order: 'absolute' | 'tmdb-aired'; season?:number; episode: number; tmdbEpisodeId: number; tmdbSeriesId: number };
  source?: { provider: 'tmdb-episode-groups'; groupId: string; version: string; method: 'explicit-group-entry'; catalogVersion: string };
}
export interface EpisodeSelection {
  order: 'absolute' | 'tmdb-aired';
  absolute?: number;
  targetSeason?:number;
  targetEpisode:number;
  requested: EpisodeMapping['requested'];
  source: NonNullable<EpisodeMapping['source']>;
  /** Provenance is from a validated native page, not the absence of Sxx in a filename. */
  orderEvidence: 'validated-page-absolute' | 'validated-page-tmdb';
}
export interface FileSelectionContext { mapping?: EpisodeSelection; workNames?: string[]; canonicalNames?:string[] }
type Obj = Record<string, any>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const digest = (v: unknown) => 'sha256:' + createHash('sha256').update(JSON.stringify(v)).digest('hex');
const day = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:$|T)/.test(value)) return;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value.slice(0,10) ? value.slice(0,10) : undefined;
};
interface GroupSnapshot { status: EpisodeMapping['status']; reason: string; groupId?: string; episodes?: Obj[]; kind?:'absolute'|'tmdb-aired'; groups?:Obj[]; version?: string; observedAt?:string; observation?:number }
const cache = new Map<string,{ until: number; value: GroupSnapshot }>();
const pending = new Map<string,Promise<GroupSnapshot>>();
const versions = new Map<string,{ version:string; until:number; observation:number }>();
const requestVersions = new Map<string,{catalogVersion:string;observation:number;groupVersion?:string;status:'verified'|'pending'|'conflicting';until:number}>();
let observationSequence=0;
export const catalogObservation = () => ++observationSequence;
const canonicalCache = new Map<string,{until:number;value:unknown;observedAt:string}>();
const canonicalPending = new Map<string,Promise<unknown>>();
const recoveries = new Map<string,number>();
const fetchIds = new WeakMap<typeof fetch,number>();
let nextFetchId = 0;
export const clearEpisodeMappingCache = () => { cache.clear(); pending.clear(); versions.clear(); requestVersions.clear(); canonicalCache.clear(); canonicalPending.clear(); recoveries.clear(); };
const recoveryScope=(f:typeof fetch,key:string)=>{
  if(!fetchIds.has(f))fetchIds.set(f,++nextFetchId);
  return `${fetchIds.get(f)}:${createHash('sha256').update(key).digest('hex')}`;
};
function recordRecovery(res:Response,scope:string){
  if(res.status!==429&&!(res.status===503&&res.headers.has('retry-after')))return;
  if(recoveries.size>=200&&!recoveries.has(scope))recoveries.delete(recoveries.keys().next().value!);
  recoveries.set(scope,Math.max(recoveries.get(scope)??0,retryAfter(res.headers.get('retry-after'))??Date.now()+30000));
}
const requestKey=(requested:EpisodeMapping['requested'])=>JSON.stringify([requested.idKind,requested.id,requested.season,requested.episode,'cinemeta']);
export const selectionIsCurrent = (selection: EpisodeSelection): boolean => {
  const current=versions.get(selection.source.groupId);
  const request=requestVersions.get(requestKey(selection.requested));
  return !!current && current.until>Date.now() && current.version===selection.source.version && !!request && request.until>Date.now() && request.status==='verified' && request.catalogVersion===selection.source.catalogVersion && request.groupVersion===selection.source.version;
};

/** Pure validation, also used for captured/synthetic fixtures. Array position is never the number. */
export function validateAbsoluteGroup(body: unknown, groupId: string, expectedCount: number): GroupSnapshot {
  const fail = (reason: string): GroupSnapshot => ({ status:'ambiguous', reason });
  if (!object(body) || body.id !== groupId || body.type !== 2 || !Array.isArray(body.groups) || body.groups.length !== 1) return fail('UNSUPPORTED_GROUP_LAYOUT');
  const group=body.groups[0];
  if (!object(group) || group.order !== 0 || !Array.isArray(group.episodes) || group.episodes.length !== expectedCount || expectedCount < 1 || expectedCount > 5000) return fail('GROUP_COUNT_OR_ORDER_INVALID');
  const episodes = [...group.episodes].sort((a,b)=>Number(a?.order)-Number(b?.order));
  const ids = new Set<number>(), coordinates=new Set<string>();
  for (let order=0;order<episodes.length;order++) {
    const ep=episodes[order];
    if (!object(ep) || !positive(ep.id) || !positive(ep.season_number) || !positive(ep.episode_number) || ep.order!==order || ids.has(ep.id)) return fail('GROUP_EPISODE_INVALID');
    const coordinate=`${ep.season_number}:${ep.episode_number}`;
    if (coordinates.has(coordinate)) return fail('GROUP_EPISODE_DUPLICATE');
    ids.add(ep.id);coordinates.add(coordinate);
  }
  return { status:'verified',reason:'GROUP_VALIDATED',groupId,episodes,kind:'absolute',version:digest(body) };
}

/** Production-season coordinates are not absolute numbering. Labels must corroborate order. */
export function validateProductionGroup(body:unknown,groupId:string,expectedCount:number):GroupSnapshot {
  const fail=(reason:string):GroupSnapshot=>({status:'ambiguous',reason});
  if(!object(body)||body.id!==groupId||body.type!==6||!Array.isArray(body.groups)||!body.groups.length||body.groups.length>100)return fail('UNSUPPORTED_GROUP_LAYOUT');
  const ids=new Set<number>(),coordinates=new Set<string>(),orders=new Set<number>();const episodes:Obj[]=[];
  for(const group of body.groups){
    if(!object(group)||!Number.isSafeInteger(group.order)||group.order<0||orders.has(group.order)||!Array.isArray(group.episodes))return fail('GROUP_COUNT_OR_ORDER_INVALID');
    orders.add(group.order);
    const label=typeof group.name==='string'?/^(?:season|temporada)\s*(\d+)$/i.exec(group.name.trim()):undefined;
    if(group.order>0&&(!label||Number(label[1])!==group.order))return fail('PRODUCTION_SEASON_UNLABELED');
    const ordered=[...group.episodes].sort((a,b)=>Number(a?.order)-Number(b?.order));
    for(let order=0;order<ordered.length;order++){
      const ep=ordered[order];
      if(!object(ep)||!positive(ep.id)||!Number.isSafeInteger(ep.season_number)||ep.season_number<0||!positive(ep.episode_number)||ep.order!==order||ids.has(ep.id))return fail('GROUP_EPISODE_INVALID');
      const coordinate=`${ep.season_number}:${ep.episode_number}`;if(coordinates.has(coordinate))return fail('GROUP_EPISODE_DUPLICATE');
      ids.add(ep.id);coordinates.add(coordinate);episodes.push(ep);
    }
  }
  if(episodes.length!==expectedCount||expectedCount<1||expectedCount>5000)return fail('GROUP_COUNT_OR_ORDER_INVALID');
  return {status:'verified',reason:'PRODUCTION_GROUP_VALIDATED',kind:'tmdb-aired',groupId,episodes,groups:body.groups,version:digest(body)};
}

async function groupSnapshot(tmdbId: number, key: string, f: typeof fetch): Promise<GroupSnapshot> {
  if (!fetchIds.has(f)) fetchIds.set(f,++nextFetchId);
  const cacheKey=`${fetchIds.get(f)}:${tmdbId}:${createHash('sha256').update(key).digest('hex')}`;
  const hit=cache.get(cacheKey);
  if(hit && hit.until>Date.now()) {
    const known=hit.value.groupId?versions.get(hit.value.groupId):undefined;
    if(!known||known.version===hit.value.version){
      if(hit.value.groupId&&hit.value.version&&!known)versions.set(hit.value.groupId,{version:hit.value.version,until:hit.until,observation:hit.value.observation??0});
      serviceEvent({service:'tmdb',operation:'episode_mapping',state:'cached'});
      serviceEvent({service:'tmdb',operation:'episode_group_snapshot',state:hit.value.status,observedAt:hit.value.observedAt,origin:'cache'});
      return hit.value;
    }
    cache.delete(cacheKey);
  }
  if(pending.has(cacheKey))return pending.get(cacheKey)!;
  const scope=recoveryScope(f,key);
  if((recoveries.get(scope)??0)>Date.now())return {status:'unavailable',reason:'MAPPING_RECOVERING'};
  if(pending.size>=30)return {status:'unavailable',reason:'MAPPING_BUSY'};
  const groupObservation=catalogObservation();
  const work=(async():Promise<GroupSnapshot>=>{
    const signal=AbortSignal.timeout(8000);
    const get=async(path:string):Promise<unknown>=>{
      const bearer=key.startsWith('eyJ');
      const res=await f(`https://api.themoviedb.org/3${path}${bearer?'':'?api_key='+encodeURIComponent(key)}`,{signal,headers:bearer?{Authorization:`Bearer ${key}`}:{}});
      serviceEvent({service:'tmdb',operation:'episode_mapping',state:res.ok?'ok':'http_error',httpStatus:res.status});
      recordRecovery(res,scope);
      if(!res.ok){await res.body?.cancel();throw new Error('HTTP');}
      return res.json();
    };
    try {
      const list=await get(`/tv/${tmdbId}/episode_groups`);
      if(!object(list)||list.id!==tmdbId||!Array.isArray(list.results))return {status:'unavailable',reason:'GROUP_RESPONSE_INVALID'};
      let groups=list.results.filter((g:unknown)=>object(g)&&g.type===2);
      const kind=groups.length?'absolute':'tmdb-aired';
      if(!groups.length)groups=list.results.filter((g:unknown)=>object(g)&&g.type===6);
      if(!groups.length)return {status:'unmapped',reason:'SUPPORTED_EPISODE_ORDER_UNAVAILABLE'};
      if(groups.length!==1)return {status:'ambiguous',reason:'MULTIPLE_EPISODE_GROUPS'};
      const group=groups[0];
      if(typeof group.id!=='string'||!/^[a-f\d]{24}$/i.test(group.id)||!positive(group.episode_count))return {status:'unavailable',reason:'GROUP_RESPONSE_INVALID'};
      const body=await get(`/tv/episode_group/${group.id}`);
      return kind==='absolute'?validateAbsoluteGroup(body,group.id,group.episode_count):validateProductionGroup(body,group.id,group.episode_count);
    } catch(error) {
      const timeout=signal.aborted||(error as Error)?.name==='TimeoutError';
      serviceEvent({service:'tmdb',operation:'episode_mapping',state:timeout?'timeout':'unavailable'});
      return {status:'unavailable',reason:(recoveries.get(scope)??0)>Date.now()?'MAPPING_RATE_LIMITED':timeout?'MAPPING_TIMEOUT':'MAPPING_SERVICE_UNAVAILABLE'};
    }
  })();
  pending.set(cacheKey,work);
  try {
    const value={...await work,observedAt:new Date().toISOString(),observation:groupObservation};
    serviceEvent({service:'tmdb',operation:'episode_group_snapshot',state:value.status,observedAt:value.observedAt,origin:'live'});
    if(cache.size>=200)cache.delete(cache.keys().next().value!);
    cache.set(cacheKey,{value,until:Math.max(Date.now()+(value.status==='verified'?6*3600000:value.status==='unavailable'?30000:300000),value.reason==='MAPPING_RATE_LIMITED'?recoveries.get(scope)??0:0)});
    if(value.status==='verified'&&value.groupId&&value.version){
      if(versions.size>=200)versions.delete(versions.keys().next().value!);
      const known=versions.get(value.groupId);
      if(!known||known.observation<=groupObservation)versions.set(value.groupId,{version:value.version,until:Date.now()+6*3600000,observation:groupObservation});
    }
    return value;
  } finally { if(pending.get(cacheKey)===work)pending.delete(cacheKey); }
}

export async function resolveEpisodeMapping(q: StreamQuery, options: { order?:'strict'|'cinemeta'; tmdbId?:number; catalog?:CatalogEpisode[]; catalogComplete?:boolean; catalogObservation?:number; key?:string; fetch?:typeof fetch }):Promise<EpisodeMapping|undefined> {
  if(q.type==='movie'||q.episode===undefined)return;
  const requested={idKind:q.idKind,id:q.id,...(q.season===undefined?{}:{season:q.season}),episode:q.episode};
  const inputOrder=q.idKind==='kitsu'?'kitsu-entry':options.order==='cinemeta'?'cinemeta':'unspecified';
  let catalogVersion:string|undefined;
  const observation=options.catalogObservation??catalogObservation();
  const currentObservation=()=>{
    const latest=requestVersions.get(requestKey(requested));
    return !!latest&&latest.catalogVersion===catalogVersion&&!(latest.status==='conflicting'&&latest.observation>observation);
  };
  const latestObservation=()=>Math.max(observation,requestVersions.get(requestKey(requested))?.observation??0);
  const result=(status:EpisodeMapping['status'],reason:string):EpisodeMapping=>{
    if(catalogVersion&&currentObservation()&&['conflicting','ambiguous','unmapped'].includes(status))requestVersions.set(requestKey(requested),{catalogVersion,observation:latestObservation(),status:'conflicting',until:Date.now()+6*3600000});
    return {status,reason,requested,inputOrder};
  };
  if(q.idKind==='kitsu')return result('unmapped','KITSU_ENTRY_ORDER_UNMAPPED');
  if(options.order!=='cinemeta')return result('unmapped','INPUT_ORDER_UNSPECIFIED');
  if(!positive(q.season)||!positive(q.episode))return result('unmapped','SPECIAL_OR_INVALID_EPISODE');
  if(!options.key||!positive(options.tmdbId))return result('unavailable','TMDB_IDENTITY_UNAVAILABLE');
  const apiKey=options.key;
  const catalog=options.catalog??[];
  if(options.catalogComplete===false || !catalogSnapshotValid(catalog,q.id))return result('unavailable','CATALOG_SNAPSHOT_INVALID');
  if(options.catalog!==undefined){
    catalogVersion=digest(catalog);
    const previous=requestVersions.get(requestKey(requested));
    if(previous&&previous.observation>observation&&(previous.catalogVersion!==catalogVersion||previous.status==='conflicting'))return result('unavailable','STALE_CATALOG_OBSERVATION');
    if(previous&&previous.observation===observation&&previous.catalogVersion!==catalogVersion)return result('unavailable','CATALOG_OBSERVATION_CONFLICT');
    if(!previous||previous.catalogVersion!==catalogVersion){
      if(requestVersions.size>=1000)requestVersions.delete(requestVersions.keys().next().value!);
      requestVersions.set(requestKey(requested),{catalogVersion,observation,status:'pending',until:Date.now()+6*3600000});
    }else if(previous.observation<observation){
      requestVersions.set(requestKey(requested),{...previous,observation});
    }
  }
  const targets=catalog.filter(ep=>ep.season===q.season&&ep.episode===q.episode);
  if(targets.length!==1)return result(targets.length?'ambiguous':'unavailable','CATALOG_EPISODE_UNVERIFIED');
  const date=day(targets[0]!.released);
  if(!date||catalog.filter(ep=>day(ep.released)===date).length!==1)return result('ambiguous','CATALOG_DATE_AMBIGUOUS');
  const snapshot=await groupSnapshot(options.tmdbId,options.key,options.fetch??fetch);
  if(snapshot.status!=='verified')return result(snapshot.status,snapshot.reason);
  if(versions.get(snapshot.groupId!)?.version!==snapshot.version)return result('unavailable','STALE_GROUP_OBSERVATION');
  const episodes=snapshot.episodes!;
  const matches=snapshot.kind==='absolute'?episodes.filter(ep=>ep.season_number===q.season&&ep.episode_number===q.episode)
    : snapshot.groups?.filter(g=>g.order===q.season).flatMap(g=>g.episodes.filter((ep:Obj)=>ep.order===q.episode!-1))??[];
  if(matches.length!==1)return result('unmapped','GROUP_EPISODE_NOT_FOUND');
  const target=matches[0]!;
  if(day(target.air_date)!==date||episodes.filter(ep=>day(ep.air_date)===date).length!==1)return result('conflicting','EPISODE_DATE_CONFLICT');
  if(target.season_number<1)return result('unmapped','SPECIAL_OR_INVALID_EPISODE');
  const validCanonical=(value:unknown)=>object(value)&&value.id===target.id&&value.season_number===target.season_number&&value.episode_number===target.episode_number&&day(value.air_date)===date&&(value.show_id===undefined||value.show_id===options.tmdbId);
  const canonicalKey=JSON.stringify([fetchIds.get(options.fetch??fetch),options.tmdbId,snapshot.version,target.season_number,target.episode_number,createHash('sha256').update(options.key).digest('hex')]);
  let canonical:unknown;
  const previous=canonicalCache.get(canonicalKey);
  if(previous&&previous.until>Date.now()){
    canonical=previous.value;
    serviceEvent({service:'tmdb',operation:'canonical_episode',state:'cached',origin:'cache',observedAt:previous.observedAt});
  }else{
    const scope=recoveryScope(options.fetch??fetch,apiKey);
    if((recoveries.get(scope)??0)>Date.now())return result('unavailable','MAPPING_RECOVERING');
    let job=canonicalPending.get(canonicalKey);
    if(!job&&canonicalPending.size>=30)return result('unavailable','MAPPING_BUSY');
    if(!job){job=(async()=>{try{
      const bearer=apiKey.startsWith('eyJ');
      const res=await (options.fetch??fetch)(`https://api.themoviedb.org/3/tv/${options.tmdbId}/season/${target.season_number}/episode/${target.episode_number}${bearer?'':'?api_key='+encodeURIComponent(apiKey)}`,{signal:AbortSignal.timeout(4000),headers:bearer?{Authorization:`Bearer ${apiKey}`}:{}});
      serviceEvent({service:'tmdb',operation:'canonical_episode',state:res.ok?'ok':'http_error',httpStatus:res.status,origin:'live',observedAt:new Date().toISOString()});
      recordRecovery(res,scope);
      if(!res.ok){await res.body?.cancel();return undefined;}
      const value=await res.json();
      if(!validCanonical(value))return value;
      if(canonicalCache.size>=500)canonicalCache.delete(canonicalCache.keys().next().value!);
      canonicalCache.set(canonicalKey,{value,until:Date.now()+6*3600000,observedAt:new Date().toISOString()});
      return value;
    }catch{return undefined;}})();canonicalPending.set(canonicalKey,job);}
    try{canonical=await job;}finally{if(canonicalPending.get(canonicalKey)===job)canonicalPending.delete(canonicalKey);}
    if(canonical===undefined)return result('unavailable',(recoveries.get(scope)??0)>Date.now()?'MAPPING_RATE_LIMITED':'CANONICAL_EPISODE_UNAVAILABLE');
  }
  if(!validCanonical(canonical))return result('conflicting','CANONICAL_EPISODE_CONFLICT');
  if(!currentObservation())return result('unavailable','STALE_CATALOG_OBSERVATION');
  requestVersions.set(requestKey(requested),{catalogVersion:catalogVersion!,observation:latestObservation(),groupVersion:snapshot.version,status:'verified',until:Date.now()+6*3600000});
  return {...result('verified',snapshot.kind==='absolute'?'EXPLICIT_ABSOLUTE_EPISODE':'EXPLICIT_PRODUCTION_EPISODE'),target:{order:snapshot.kind!,...(snapshot.kind==='tmdb-aired'?{season:target.season_number}:{}),episode:snapshot.kind==='absolute'?target.order+1:target.episode_number,tmdbEpisodeId:target.id,tmdbSeriesId:options.tmdbId},
    source:{provider:'tmdb-episode-groups',groupId:snapshot.groupId!,version:snapshot.version!,method:'explicit-group-entry',catalogVersion:catalogVersion!}};
}

export function episodeSelection(q: StreamQuery, order:'absolute'|'tmdb-aired'): EpisodeSelection|undefined {
  const map=q.episodeMapping;
  if(map?.status!=='verified'||map.inputOrder!=='cinemeta'||map.target?.order!==order||!map.source||map.requested.id!==q.id||map.requested.idKind!==q.idKind||map.requested.season!==q.season||map.requested.episode!==q.episode)return;
  return {order, ...(order==='absolute'?{absolute:map.target.episode}:{targetSeason:map.target.season}),targetEpisode:map.target.episode,requested:{...map.requested},source:{...map.source},orderEvidence:order==='absolute'?'validated-page-absolute':'validated-page-tmdb'};
}
