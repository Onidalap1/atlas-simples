import {load} from 'cheerio';
import {indexedReleaseMatches,type IndexedRelease,type IndexPage} from './international.js';
import {parseMagnet,normalizeInfoHash} from '../torrents.js';
import type {StreamQuery} from '../types.js';
import type {SourceCode} from '../source-policy.js';

export interface Torrent9Link {url:string;title:string;}
/** Only the observed search table, never sidebar/promotional links. */
export function torrent9Search(raw:string,base:string,q:StreamQuery):{links:Torrent9Link[];issues:SourceCode[];limited:boolean}{
 const $=load(raw),links:Torrent9Link[]=[],issues:SourceCode[]=[];
 const table=$('table.table-striped').first();
 if(!table.length){return{links,issues:/aucun(?:e)?\s+(?:r[ée]sultat|torrent)|pas de r[ée]sultat/i.test($('body').text())?[]:['LAYOUT_UNRECOGNIZED'],limited:false};}
 const rows=table.find('tbody > tr');
 for(const row of rows.slice(0,100).toArray()){
  const a=$(row).find('a[href^="/torrent/"]').first();if(!a.length)continue;
  const title=(a.attr('title')||a.text()).trim();if(!title||title.length>600){issues.push('PARSE_ERROR');continue;}
  let u:URL;try{u=new URL(a.attr('href')!,base);}catch{issues.push('PARSE_ERROR');continue;}
  if(u.origin!==new URL(base).origin||u.search||u.hash||!/^\/torrent\/\d+\/[^/]+\/?$/.test(u.pathname)){issues.push('PARSE_ERROR');continue;}
  if(!indexedReleaseMatches(title,q)||links.some(l=>l.url===u.href))continue;
  links.push({url:u.href,title});
 }
 return{links,issues,limited:rows.length>100};
}
/** A validated detail heading must agree with the clicked release before reading
 * its download box. The torrent file/ad links and remote images are not fetched. */
export function torrent9Detail(raw:string,expected:string,q:StreamQuery):IndexPage{
 const $=load(raw),rows:IndexedRelease[]=[],issues:SourceCode[]=[];
 const heading=$('.movie-section h1').first().text().trim();
 const key=(s:string)=>s.normalize('NFC').toLowerCase().replace(/\s+/g,' ').trim();
 if(!heading||key(heading)!==key(expected)||!indexedReleaseMatches(heading,q))return{rows,issues:['LAYOUT_UNRECOGNIZED'],limited:false};
 const box=$('.movie-detail .download-btn');
 if(!box.length)return{rows,issues:['LAYOUT_UNRECOGNIZED'],limited:false};
 for(const a of box.find('a[href^="magnet:"]').slice(0,10).toArray()){
  const rawMagnet=$(a).attr('href')||'';
  const m=rawMagnet.length<=16384?parseMagnet(rawMagnet):null;
  if(!m||new URL(m.magnet).searchParams.getAll('xt').filter(xt=>/^urn:btih:/i.test(xt)).some(xt=>normalizeInfoHash(xt.slice(9))!==m.infoHash)){issues.push('PARSE_ERROR');continue;}
  if(rows.some(r=>r.hash===m.infoHash))continue;
  rows.push({title:heading,hash:m.infoHash,magnet:m.magnet,magnetTitle:m.name,origin:'Torrent9'});
 }
 if(rows.length>1)return{rows:[],issues:['PARSE_ERROR'],limited:false};
 if(!rows.length&&!issues.length)issues.push('UNSUPPORTED_LINKS');
 return{rows,issues,limited:box.find('a[href^="magnet:"]').length>10};
}
