import {normalizeLanguage} from './languages.js';
import type {Stream,StreamQuery,WorkMedia} from './types.js';

const clean=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const unique=(a:string[])=>[...new Set(a.filter(s=>typeof s==='string'&&/^[\p{L}\p{M}][\p{L}\p{M} ()-]{0,59}$/u.test(s)).map(normalizeLanguage).filter(Boolean))];
const words:[RegExp,string][]=[
 [/\b(?:pt[ /._-]*br|por[ /._-]*br|ptbr|portuguese\s*\(?brazil\)?|portugues\s+(?:brasileiro|do brasil))\b/,'Portuguese (Brazil)'],
 [/\b(?:pt[ /._-]*pt|portuguese\s*\(?portugal\)?)\b/,'Portuguese (Portugal)'],
 [/\b(?:portugues|portuguese|por)\b/,'Portuguese'],[/\b(?:english|ingles|eng)\b/,'English'],
 [/\b(?:japanese|japones|jpn)\b/,'Japanese'],[/\b(?:korean|coreano|kor)\b/,'Korean'],
 [/\b(?:chinese|chines|mandarim|mandarin|chi|zho|cantonese)\b/,'Chinese'],[/\b(?:thai|tailandes|tha)\b/,'Thai'],
 [/\b(?:spanish|espanhol|spa)\b/,'Spanish'],[/\b(?:french|frances|fra|fre)\b/,'French'],
 [/\b(?:german|alemao|deu|ger)\b/,'German'],[/\b(?:italian|italiano|ita)\b/,'Italian'],
 [/\b(?:russian|russo|rus)\b/,'Russian'],[/\blatino\b/,'Latino'],
];
export function languageNames(text:string):string[]{
 const t=clean(text).replace(/_/g,' ');const found=words.filter(([r])=>r.test(t)).map(([,l])=>l);
 for(const token of t.split(/[\s,/:;()[\]._-]+/))if(['pt','en','ja','ko','zh','th'].includes(token))found.push(normalizeLanguage(token));
 return found.filter(l=>l!=='Portuguese'||!found.some(x=>x.startsWith('Portuguese (')));
}
export function workMedia(input:{source:WorkMedia['source'];countries?:string[];genres?:string[];originalLanguages?:string[];type?:string}):WorkMedia{
 const countries=[...new Set((Array.isArray(input.countries)?input.countries:[]).filter(c=>typeof c==='string').map(c=>({japan:'JP','south korea':'KR',china:'CN',taiwan:'TW',thailand:'TH','hong kong':'HK','united states':'US'}[clean(c)]??c.toUpperCase())).filter(c=>/^[A-Z]{2}$/.test(c)))];
 const genres=[...new Set((Array.isArray(input.genres)?input.genres:[]).filter(g=>typeof g==='string'&&g.length<80))],g=clean(genres.join(' '));const originalLanguages=unique(Array.isArray(input.originalLanguages)?input.originalLanguages:[]);
 const anime=input.source==='kitsu'||/\banime\b/.test(g)||/animation|animacao/.test(g)&&(countries.includes('JP')&&(!originalLanguages.length||originalLanguages.includes('Japanese'))||originalLanguages.includes('Japanese'));
 const drama=/\bdrama\b/.test(g)&&input.type==='series';
 return {source:input.source,countries,genres,originalLanguages,category:anime?'anime':drama&&countries.includes('KR')?'kdrama':drama&&countries.some(c=>['CN','TW'].includes(c))?'cdrama':drama&&countries.some(c=>['JP','TH','HK'].includes(c))?'asian-drama':countries.length||genres.length?'general':'unknown'};
}
type Evidence={kind:'audio'|'subtitle';language:string;source:'page-label'|'message-label'|'release-label'|'filename'|'provider-field';weight:number;group?:string;original?:boolean};
export interface MediaClassification {
 category:WorkMedia['category'];
 edition:'dubbed'|'dual'|'original'|'subtitled'|'unknown';
 audioConflict:boolean;
 subtitleMode:'burned-in'|'separate'|'unknown';
 evidence:{kind:'audio'|'subtitle';language:string;source:Evidence['source']}[];
}
const markers=/(?:[áa]udio(?:\s+original)?|idiomas?|languages?|fandublagem|fandublad[oa]s?|dublagem|dublad[oa]s?|dubbed|\bdub\b|legendas?|legendad[oa]s?|subtitles?|subbed|hardsubs?|softsubs?|\bsubs?\b)\s*(?::|em\b|in\b)?/gi;
function clauses(text:string,source:Evidence['source'],weight:number):Evidence[]{
 const matches=[...text.matchAll(markers)];const out:Evidence[]=[];
 for(let i=0;i<matches.length;i++){
  const m=matches[i]!;const kind=/legend|sub/i.test(m[0])?'subtitle':'audio';
  const value=text.slice(m.index!+m[0].length,matches[i+1]?.index).split(/[\n;|]/)[0]!.slice(0,160);
  const before=clean(text.slice(Math.max(0,m.index!-28),m.index!));
  if(/\b(?:nao|sem|not|no)\b[^.;\n]{0,24}$/.test(before))continue;
  const positive=value.replace(/\b(?:sem|nenhum|n[aã]o(?:\s+(?:tem|[ée]|possui|h[áa]))?|no|not|without)\b[^,;|\n]*/gi,'');
  for(const language of languageNames(positive))out.push({kind,language,source,weight,group:source+':'+m.index,original:/original/i.test(m[0])});
 }
 return out;
}
const compatible=(a:string,b:string)=>a===b||a==='Portuguese'&&b.startsWith('Portuguese (')||b==='Portuguese'&&a.startsWith('Portuguese (');
function select(e:Evidence[],dual:boolean){
 if(!e.length)return{languages:[] as string[],conflict:false};const max=Math.max(...e.map(x=>x.weight));const top=e.filter(x=>x.weight===max);
 const groups=[...new Set(top.map(x=>x.group??x.source))].map(group=>top.filter(x=>(x.group??x.source)===group).map(x=>x.language));
 const conflict=!dual&&groups.some((a,i)=>groups.slice(i+1).some(b=>!a.some(x=>b.some(y=>compatible(x,y)))));
 const languages=unique(top.map(x=>x.language));return{languages:conflict?[]:languages.filter(l=>l!=='Portuguese'||!languages.some(v=>v.startsWith('Portuguese ('))),conflict};
}
/** Classifies indications automatically. Catalog language never becomes file audio. */
export function classifyStream(s:Stream,q:StreamQuery):Stream{
 const context=s.mediaContext??{};const section=context.sectionText??'';const page=context.pageText??'';const message=context.messageText??'';
 let filename=s.display?.filename??(s.extra?.behaviorHints as any)?.filename??s.name;
 if(typeof filename!=='string')filename='';
 // Avoid interpreting a word in the work's title (e.g. English Teacher) as audio.
 for(const name of [q.title,q.titleOriginal,q.titlePt,...(q.aka??[])].filter((x):x is string=>!!x).sort((a,b)=>b.length-a.length)){
  const pattern=name.split(/[\s._:-]+/).filter(Boolean).map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('[\\s._:-]+');if(pattern)filename=filename.replace(new RegExp(pattern,'ig'),' ');
 }
 const labels=[filename,section].join(' ').replace(/_/g,' ');const dual=/\bdual|multi[ ._-]*audio/i.test(labels);
 const dubbed=/dublad|dublagem|\bdub(?:bed)?\b|\.dub\./i.test(labels)&&!/\b(?:nao|não|sem|not|no)\b.{0,20}(?:dubl|\bdub\b)/i.test(labels);
 const subtitleCue=/legendad|legendas?|subtitles?|hardsub|softsub/i.test(section+' '+page+' '+message);
 const evidence:Evidence[]=[];
 const oldHints=s.mediaHints??[];
 for(const language of unique(s.languages??[])){
  const hints=oldHints.filter(h=>h.kind==='audio'&&h.language===language);
  // A merged release hint must not hide an explicit page/provider observation from another source.
  const hint=hints.find(h=>h.source==='page-label'||h.source==='provider-field'||h.source==='message-label')??hints[0];
  if(hint?.source==='release-label'||hint?.source==='filename')continue;
  evidence.push({kind:'audio',language,source:hint?.source==='page-label'?'page-label':'provider-field',weight:hint?.source==='page-label'?3:2});
 }
 for(const language of unique(s.subtitleLanguages??[])){
  // Keep the originating page/message/release attribution across classification
  // and merging. A normalized field is not a new observation by this provider.
  const hints=oldHints.filter(h=>h.kind==='subtitle'&&h.source!=='user-playback'&&normalizeLanguage(h.language)===language);
  const hint=hints.find(h=>h.source==='page-label'||h.source==='provider-field'||h.source==='message-label')??hints[0];
  evidence.push({kind:'subtitle',language,source:hint&&hint.source!=='user-playback'?hint.source:'provider-field',weight:2});
 }
 evidence.push(...clauses(page,'page-label',3).filter(e=>!dubbed||!e.original&&(e.kind!=='subtitle'||/legendas?\s*:/i.test(page))),...clauses(message,'message-label',3),...clauses(section,'page-label',4));
 const fileClauses=clauses(filename.replace(/[._]/g,' '),'filename',3);evidence.push(...fileClauses);
 const multisub=/multi[ ._-]*sub(?:title)?s?\b(.*)$/i.exec(filename);
 if(multisub)for(const language of languageNames(multisub[1]!))evidence.push({kind:'subtitle',language,source:'filename',weight:3});
 const prefixSub=/\b(?:PT[ ._-]?(?:BR|PT)|POR[ ._-]?BR|PTBR|ENG|English|Japanese|JPN|KOR|CHI|ZHO|THAI)[ ._-]*(?:Subs?|Subtitles?|Subbed|Legendas?|Legendad[oa])\b/gi;
 for(const match of filename.matchAll(prefixSub))for(const language of languageNames(match[0]))evidence.push({kind:'subtitle',language,source:'filename',weight:3});
 const audioPart=filename.replace(prefixSub,'').split(/multi[ ._-]*sub|legendad[oa]|legendas?|subtitles?|subbed|\bsubs?\b/i)[0]!;
 const fileAudio=/\b(?:nao|não|sem|not|no)\b.{0,24}(?:audio|áudio|dubl|portugu)/i.test(filename)?[]:languageNames(audioPart.replace(prefixSub,''));
 for(const language of fileAudio)if(!fileClauses.some(e=>e.kind==='subtitle'&&e.language===language))evidence.push({kind:'audio',language,source:oldHints.some(h=>h.kind==='audio'&&h.language===language&&h.source==='release-label')?'release-label':'filename',weight:3});
 if(dubbed&&!evidence.some(e=>e.kind==='audio')){
  const defaultLanguage=context.dubbedLanguage??(/dublad|dublagem/i.test(labels)?'Portuguese':undefined);
  if(defaultLanguage)evidence.push({kind:'audio',language:normalizeLanguage(defaultLanguage),source:section?'page-label':'filename',weight:1});
 }
 if(!dubbed&&subtitleCue&&!evidence.some(e=>e.kind==='subtitle')&&context.subtitleLanguage)evidence.push({kind:'subtitle',language:normalizeLanguage(context.subtitleLanguage),source:'page-label',weight:1});
 const audio=select(evidence.filter(e=>e.kind==='audio'),dual),subtitles=select(evidence.filter(e=>e.kind==='subtitle'),true);
 const classification:MediaClassification={category:q.workMedia?.category??(q.idKind==='kitsu'?'anime':'unknown'),edition:dual?'dual':dubbed?'dubbed':/[áa]udio\s+original|original\s+audio/i.test(page+' '+section)?'original':subtitleCue?'subtitled':'unknown',audioConflict:audio.conflict,subtitleMode:/hardsub|gravada na imagem|queimada|embutida no video/i.test(page+' '+section)?'burned-in':/softsub|legenda externa|\bSRT\b/i.test(page+' '+section)?'separate':'unknown',evidence:[...new Map(evidence.map(({weight,group,original,...e})=>[JSON.stringify(e),e])).values()]};
 s.languages=audio.languages;s.subtitleLanguages=subtitles.languages;s.classification=classification;
 s.mediaHints=classification.evidence.flatMap(e=>{const previous=oldHints.filter(h=>h.kind===e.kind&&normalizeLanguage(h.language)===e.language&&h.source===e.source);return previous.length?previous.map(h=>({...h,language:e.language})): [{...e,provider:s.provider}];});
 const resolutions=[...new Set([...filename.matchAll(/\b(2160p|4k|1440p|1080p|720p|480p)\b/gi)].map(m=>m[1]!.toLowerCase()==='2160p'?'4k':m[1]!.toLowerCase()))];
 if(!s.resolution&&resolutions.length===1)s.resolution=resolutions[0];
 // Historical listening tests are documentation; no per-file production allowlist.
 if(s.display)delete s.display.audioConfirmation;
 return s;
}
