import{load}from'cheerio';
import{knabenPage,type IndexPage}from'./international.js';
import{normalizeLanguage}from'../languages.js';

const integer=(v:string):number|undefined=>/^\d+$/.test(v.trim())&&Number.isSafeInteger(Number(v))?Number(v):undefined;
/** Public search rows only. Details, attachments, NZBs, torrents and hosts are never fetched. */
export function asianIndexPage(html:string,source:'animetosho'|'aniraws'):IndexPage{
 const $=load(html),rows:IndexPage['rows']=[],issues:IndexPage['issues']=[];
 const entries=source==='animetosho'?$('#content_c .home_list_entry'):$('main section.ledger article.rec');
 if(!entries.length){
  const empty=source==='animetosho'?$('#content_c').text().includes('No items found!'):$('main').text().includes('No releases match this search');
  return{rows,issues:empty?[]:['LAYOUT_UNRECOGNIZED'],limited:false};
 }
 entries.slice(0,100).each((_,entry)=>{
  const row=$(entry),title=row.find(source==='animetosho'?'.link > a':'.rec__title').first().text().trim();
  const magnets=row.find(source==='animetosho'?'.links a[href^="magnet:"]':'.rec__grab [data-role="source"] a[href^="magnet:"]');
  if(magnets.length!==1){issues.push('PARSE_ERROR');return;}
  const parsed=knabenPage(JSON.stringify({hits:[{title,magnetUrl:magnets.first().attr('href'),category:'Anime'}]}));
  issues.push(...parsed.issues);const release=parsed.rows[0];if(!release)return;
  if(source==='animetosho'){
   release.sizeBytes=integer((row.find('.size[title]').attr('title')||'').match(/Total file size: ([\d,]+) bytes/)?.[1]?.replaceAll(',','')||'');
   release.seeders=integer(row.find('.links [title^="Seeders:"]').attr('title')?.match(/^Seeders: (\d+)/)?.[1]||'');
  }else{
   const hashes=row.find('.rec__spec-item').filter((_,node)=>$(node).find('.k').text().trim()==='Hash').find('.v').text().trim().toLowerCase();
   if(!hashes||hashes!==release.hash){issues.push('PARSE_ERROR');return;}
   release.seeders=integer(row.find('[data-testid="task-row-seeders"]').text());
   // Human-readable GiB is rounded by the source; do not invent exact bytes.
   const languages=(selector:string)=>[...new Set(row.find(selector).toArray().map(n=>$(n).text().trim()).filter(v=>/^(?:PT-BR|POR-BR|PT-PT|POR|JPN|ENG|KOR|CHI|FRE|GER|SPA|ITA|RUS|ARA|HIN|POL|THA|ES-LA)$/i.test(v)).map(v=>v==='ES-LA'?'Latino':normalizeLanguage(v)))];
   const audio=row.find('[data-testid="task-row-facet-audio"]'),subs=row.find('[data-testid="task-row-facet-subs"]');
   if(audio.length)release.pageAudio=languages('[data-testid="task-row-facet-audio"] .spec--audio');
   if(subs.length)release.pageSubtitles=languages('[data-testid="task-row-facet-subs"] .spec--subs');
  }
  rows.push(release);
 });
 const more=source==='animetosho'?$('#content_c a[href]').toArray().some(a=>/Older Entries/.test($(a).text())):$('main a[href]').toArray().some(a=>$(a).text().trim()==='Older');
 return{rows,issues,limited:entries.length>100||more};
}
