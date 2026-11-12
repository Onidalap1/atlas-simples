import {SourceFailure,SourcePolicy,retryAfter} from '../source-policy.js';
import {sourceFetch} from '../source-network.js';

/** Small read-only requests; redirects cannot move a request outside its allowlist. */
export class PublicReader {
 private readonly policy:SourcePolicy;
 constructor(private readonly fetcher:typeof fetch=sourceFetch,private readonly now=Date.now){this.policy=new SourcePolicy({concurrency:2,intervalMs:fetcher===sourceFetch?350:0,maxQueue:32,now});}
 async read(url:string,signal:AbortSignal):Promise<string>{
  return this.policy.run(new URL(url).hostname,signal,async()=>{
   const r=await this.fetcher(url,{method:'GET',redirect:'manual',signal});
   if(!r.ok){await r.body?.cancel();throw new SourceFailure(r.status>=300&&r.status<400?'REDIRECT_BLOCKED':r.status===429?'RATE_LIMITED':r.status===403?'BLOCKED':'HTTP_ERROR',r.status,retryAfter(r.headers.get('retry-after'),this.now()));}
   const reader=r.body?.getReader();if(!reader)throw new SourceFailure('PARSE_ERROR');let n=0;const chunks:Uint8Array[]=[];
   try{for(;;){const part=await reader.read();if(part.done)break;n+=part.value.length;if(n>2*1024*1024)throw new SourceFailure('RESPONSE_TOO_LARGE');chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
   return Buffer.concat(chunks).toString('utf8');
  });
 }
}
