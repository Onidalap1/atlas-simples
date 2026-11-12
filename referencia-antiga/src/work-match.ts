const normalized = (text:string) => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const numeral = (text:string) => ({i:1,ii:2,iii:3,iv:4} as Record<string,number>)[text.toLowerCase()]??Number(text);
/** Explicit part/cour markers are dimensions, not season offsets. */
export function partOrCourConflict(label:string,canonicalNames:string[]):boolean {
  const parts=(text:string)=>[...text.matchAll(/\b(part(?:e)?|cour)[ .:_-]*(\d{1,2}|iv|iii|ii|i)\b/gi)].map(m=>`${m[1]!.toLowerCase()==='cour'?'cour':'part'}:${numeral(m[2]!)}`);
  const canonical=canonicalNames.flatMap(parts);
  return parts(label).some(part=>!canonical.includes(part));
}
/** Numbered continuations must be present in canonical work evidence. */
export function continuationConflict(label:string,canonicalNames:string[]):boolean {
  const text=normalized(label).replace(/\b\d+\s*temporada\b/g,'temporada');
  const canonical=canonicalNames.map(normalized);
  for(const match of text.matchAll(/(?:^| )(.+?) (ii|iii|iv|2|3|4)(?= |$)/g)) {
    const prefix=match[1]!;
    if(prefix.length<3)continue;
    if(canonical.some(name=>name.startsWith(prefix))&&!canonical.some(name=>{
      const candidate=new RegExp('^'+prefix.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' (ii|iii|iv|2|3|4)(?: |$)').exec(name);
      return candidate&&numeral(candidate[1]!)===numeral(match[2]!);
    }))return true;
  }
  return false;
}
