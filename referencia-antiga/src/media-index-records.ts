import {createHash} from 'node:crypto';
import type {Stream,StreamQuery} from './types.js';
import type {TorrentSite} from './providers/sites.js';
import {selectionIsCurrent,type EpisodeSelection} from './episode-mapping.js';

/** Source observations link to releases/files/maps; account availability is deliberately absent. */
export interface PublicNativeRecords {
 work:{type:StreamQuery['type'];idKind:StreamQuery['idKind'];id:string;rawId:string;season?:number;episode?:number};
 releases:{id:string;magnets:string[]}[];
 files:{id:string;releaseId:string;index:number;name:string;evidence:'native-advertisement'}[];
 maps:{id:string;selection:EpisodeSelection;canonical:{seriesId:number;episodeId:number}}[];
 observations:{releaseId:string;magnetIndex:number;fileId?:string;mapId?:string;attributes:Stream}[];
}
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const token=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,160}$/.test(v)&&!/^p_[a-f\d]{32,}$/i.test(v);
const integer=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** A persisted map never becomes authoritative: current metadata must corroborate it again. */
export function currentPublicSelection(raw:unknown,q:StreamQuery):EpisodeSelection|undefined{
 if(!object(raw)||!object(raw.requested)||!object(raw.source)||!['absolute','tmdb-aired'].includes(raw.order)||!integer(raw.targetEpisode)||raw.targetEpisode<1)return;
 const mapping=q.episodeMapping;if(mapping?.status!=='verified'||mapping.inputOrder!=='cinemeta'||!mapping.source||!mapping.target)return;
 if(!integer(mapping.target.tmdbSeriesId)||mapping.target.tmdbSeriesId<1||!integer(mapping.target.tmdbEpisodeId)||mapping.target.tmdbEpisodeId<1)return;
 if(mapping.requested.idKind!==q.idKind||mapping.requested.id!==q.id||mapping.requested.season!==q.season||mapping.requested.episode!==q.episode)return;
 if(raw.requested.idKind!==q.idKind||raw.requested.id!==q.id||raw.requested.season!==q.season||raw.requested.episode!==q.episode)return;
 if(raw.order!==mapping.target.order||raw.targetEpisode!==mapping.target.episode||raw.targetSeason!==mapping.target.season)return;
 if(raw.order==='absolute'&&raw.absolute!==raw.targetEpisode||raw.order==='tmdb-aired'&&raw.absolute!==undefined)return;
 if(raw.orderEvidence!==(raw.order==='absolute'?'validated-page-absolute':'validated-page-tmdb'))return;
 if(raw.source.provider!=='tmdb-episode-groups'||raw.source.method!=='explicit-group-entry')return;
 for(const key of ['groupId','version','catalogVersion']as const)if(!token(raw.source[key])||raw.source[key]!==mapping.source[key])return;
 const value:EpisodeSelection={order:raw.order,...(raw.absolute!==undefined?{absolute:raw.absolute}:{}),...(raw.targetSeason!==undefined?{targetSeason:raw.targetSeason}:{}),targetEpisode:raw.targetEpisode,requested:{idKind:q.idKind,id:q.id,...(q.season!==undefined?{season:q.season}:{}),episode:q.episode!},source:{provider:'tmdb-episode-groups',groupId:raw.source.groupId,version:raw.source.version,method:'explicit-group-entry',catalogVersion:raw.source.catalogVersion},orderEvidence:raw.orderEvidence};
 return selectionIsCurrent(value)?value:undefined;
}
export function encodePublicRecords(streams:Stream[],q:StreamQuery):PublicNativeRecords{
 const releases=new Map<string,PublicNativeRecords['releases'][number]>(),files=new Map<string,PublicNativeRecords['files'][number]>(),maps=new Map<string,PublicNativeRecords['maps'][number]>(),observations:PublicNativeRecords['observations']=[];
 for(const stream of streams){
  const releaseId=String(stream.extra?.infoHash),attributes=structuredClone(stream);delete attributes.magnet;delete attributes.episodeSelection;delete attributes.extra!.infoHash;
  if(!releases.has(releaseId))releases.set(releaseId,{id:releaseId,magnets:[]});const release=releases.get(releaseId)!;if(!release.magnets.includes(stream.magnet!))release.magnets.push(stream.magnet!);const magnetIndex=release.magnets.indexOf(stream.magnet!);
  let fileId:string|undefined,mapId:string|undefined;
  if(integer(stream.extra?.fileIdx)&&stream.display?.filename){fileId=digest([releaseId,stream.extra!.fileIdx,stream.display.filename]);files.set(fileId,{id:fileId,releaseId,index:Number(stream.extra!.fileIdx),name:stream.display.filename,evidence:'native-advertisement'});delete attributes.extra!.fileIdx;delete attributes.display!.filename;}
  if(stream.episodeSelection){const target=q?.episodeMapping?.target;if(!target)throw Error('Mapped observation requires current canonical metadata');const canonical={seriesId:target.tmdbSeriesId,episodeId:target.tmdbEpisodeId};mapId=digest([stream.episodeSelection,canonical]);maps.set(mapId,{id:mapId,selection:structuredClone(stream.episodeSelection),canonical});}
  observations.push({releaseId,magnetIndex,...(fileId?{fileId}:{}),...(mapId?{mapId}:{}),attributes});
 }
 return{work:{type:q.type,idKind:q.idKind,id:q.id,rawId:q.rawId,...(q.season!==undefined?{season:q.season}:{}),...(q.episode!==undefined?{episode:q.episode}:{})},releases:[...releases.values()],files:[...files.values()],maps:[...maps.values()],observations};
}
export function publicRecordsShape(raw:unknown):raw is PublicNativeRecords{
 return object(raw)&&object(raw.work)&&['movie','series','anime'].includes(raw.work.type)&&['imdb','kitsu'].includes(raw.work.idKind)&&typeof raw.work.id==='string'&&typeof raw.work.rawId==='string'&&/^(?:tt\d{5,12}|kitsu:\d{1,12}|\d{1,12})(?::\d{1,4}){0,2}$/.test(raw.work.rawId)&&['releases','files','maps','observations'].every(k=>Array.isArray(raw[k])&&raw[k].length<=100);
}
export function decodePublicRecords(raw:unknown,site:TorrentSite,q:StreamQuery,project:(v:unknown,site:TorrentSite)=>Stream|undefined):Stream[]|undefined{
 if(!publicRecordsShape(raw))return;
 for(const key of ['type','idKind','id','rawId','season','episode']as const)if(raw.work[key]!==q[key])return;
 const releases=new Map<string,string[]>(),files=new Map<string,PublicNativeRecords['files'][number]>(),maps=new Map<string,PublicNativeRecords['maps'][number]>();
 for(const r of raw.releases){if(!object(r)||typeof r.id!=='string'||!/^[a-f\d]{40}$/i.test(r.id)||!Array.isArray(r.magnets)||!r.magnets.length||r.magnets.length>100||r.magnets.some((m:unknown)=>typeof m!=='string'||m.length>16000)||releases.has(r.id))return;releases.set(r.id,r.magnets);}
 for(const f of raw.files){if(!object(f)||typeof f.id!=='string'||!releases.has(f.releaseId)||!integer(f.index)||typeof f.name!=='string'||!f.name||f.name.length>12000||f.evidence!=='native-advertisement'||f.id!==digest([f.releaseId,f.index,f.name])||files.has(f.id))return;files.set(f.id,f);}
 for(const m of raw.maps){if(!object(m)||typeof m.id!=='string'||!object(m.selection)||!object(m.canonical)||!integer(m.canonical.seriesId)||m.canonical.seriesId<1||!integer(m.canonical.episodeId)||m.canonical.episodeId<1||m.id!==digest([m.selection,m.canonical])||maps.has(m.id))return;maps.set(m.id,m);}
 const out:Stream[]=[];
 for(const observation of raw.observations){
  if(!object(observation)||!object(observation.attributes)||!releases.has(observation.releaseId)||!integer(observation.magnetIndex)||!releases.get(observation.releaseId)?.[observation.magnetIndex])return;
  let selection:EpisodeSelection|undefined;
  if(observation.mapId!==undefined){if(typeof observation.mapId!=='string'||!maps.has(observation.mapId))return;const map=maps.get(observation.mapId)!;selection=currentPublicSelection(map.selection,q);if(!selection||map.canonical.seriesId!==q.episodeMapping?.target?.tmdbSeriesId||map.canonical.episodeId!==q.episodeMapping?.target?.tmdbEpisodeId)continue;}
  const attributes=observation.attributes;
  if(!object(attributes.extra)||!object(attributes.display)||typeof attributes.display.release!=='string')return;
  if(attributes.magnet!==undefined||attributes.episodeSelection!==undefined||attributes.extra?.infoHash!==undefined)return;
  const restored:Stream={...attributes,magnet:releases.get(observation.releaseId)![observation.magnetIndex],extra:{...attributes.extra,infoHash:observation.releaseId},display:{...attributes.display,release:attributes.display.release}};
  if(observation.fileId!==undefined){const file=files.get(observation.fileId);if(!file||file.releaseId!==observation.releaseId||attributes.extra?.fileIdx!==undefined||attributes.display?.filename!==undefined)return;restored.extra!.fileIdx=file.index;restored.display!.filename=file.name;}
  const stream=project(restored,site);if(!stream)return;if(selection)stream.episodeSelection=selection;out.push(stream);
 }
 return out;
}
