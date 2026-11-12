import {createHash} from 'node:crypto';
import {createCustomProvider} from './providers/custom.js';
import type {SiteId} from './providers/sites.js';
import type {StreamQuery} from './types.js';
import type {NativeDiscoveryStore} from './native-cache.js';
import {newTrace,traces} from './trace.js';

/** Public discovery only. No profile, account transport, TorBox preparation or caller trace. */
export class NativeIndexWarmup {
 private jobs=new Map<string,{controller:AbortController;work:Promise<void>}>();
 private closed=false;
 private refreshAfter=new Map<string,number>();
 schedule(sites:SiteId[],query:StreamQuery,options:{cache:NativeDiscoveryStore;fetcher?:typeof fetch;timeouts?:Partial<Record<SiteId,number>>;timeoutMs?:number;forceRefresh?:boolean}):'none'|'started'|'shared'|'busy'|'cooldown'{
  if(!sites.length)return'none';if(this.closed)return'busy';
  const key=createHash('sha256').update(JSON.stringify([sites,query,!!options.forceRefresh])).digest('hex');
  if(this.jobs.has(key))return'shared';if(this.jobs.size>=2)return'busy';
  if(options.forceRefresh){if((this.refreshAfter.get(key)??0)>Date.now())return'cooldown';if(this.refreshAfter.size>=200&&!this.refreshAfter.has(key))this.refreshAfter.delete(this.refreshAfter.keys().next().value!);this.refreshAfter.set(key,Date.now()+300000);}
  const controller=new AbortController(),trace=newTrace();
  const work=traces.run(trace,async()=>{
   await Promise.allSettled(sites.map(async id=>{
    const timeout=options.timeouts?.[id]??options.timeoutMs??15000;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)]);
    // Even a transport ignoring cancellation cannot keep this group alive indefinitely.
    const task=createCustomProvider([id],options.fetcher,true,timeout,options.cache,options.forceRefresh).search(query,signal);
    await new Promise<void>(resolve=>{const done=()=>resolve();signal.addEventListener('abort',done,{once:true});Promise.resolve(task).then(done,done).finally(()=>signal.removeEventListener('abort',done));if(signal.aborted)done();});
   }));
   trace.closed=true;
  }).finally(()=>{this.jobs.delete(key);});
  this.jobs.set(key,{controller,work});return'started';
 }
 stats(){return{active:this.jobs.size,closed:this.closed};}
 async drain(){await Promise.allSettled([...this.jobs.values()].map(job=>job.work));}
 close(){this.closed=true;for(const job of this.jobs.values())job.controller.abort();}
}
