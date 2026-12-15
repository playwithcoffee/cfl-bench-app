import {variants,works,seeds,orders,loadEngine,verifyOutput,hash} from './engine.mjs';
const send=(type,data)=>postMessage({type,...data});
async function verified(path,manifest){const res=await fetch(new URL(path,import.meta.url),{cache:'no-store'});if(!res.ok)throw Error('Fetch failed: '+path);const buf=await res.arrayBuffer();const e=manifest.files[path];if(!e||buf.byteLength!==e.bytes||await hash(buf)!==e.sha256)throw Error('Asset mismatch: '+path);return buf;}
let started=false;
onmessage=async ({data})=>{if(started)return;started=true;try{
 const res=await fetch(new URL('manifest.json',import.meta.url),{cache:'no-store'});if(!res.ok)throw Error('Manifest unavailable');const manifest=await res.json();
 const oracle=JSON.parse(new TextDecoder().decode(await verified('oracle.json',manifest)));
 send('identity',{manifest});
 const engines={};
 for(const v of variants){send('status',{message:`Loading ${v}`});const js=await verified(v+'.mjs',manifest),wasm=await verified(v+'.wasm',manifest);const url=URL.createObjectURL(new Blob([js],{type:'text/javascript'}));try{const {default:factory}=await import(url);engines[v]=await loadEngine(factory,new Uint8Array(wasm),p=>new URL(p,import.meta.url).href);}finally{URL.revokeObjectURL(url);}}
 if(manifest.campaign!=='CML_N4EW4_R1')throw Error('Campaign identity mismatch');
 let count=0;
 for(const work of works)for(const seed of seeds)for(const v of variants){const k=work+'_'+seed;const r=engines[v].run(work,seed,512,true);verifyOutput(r.output,oracle[k].rows);send('correctness',{record:{variant:v,work,seed,rows:512,heapBefore:r.heapBefore,heapAfter:r.heapAfter,output:r.output},count:++count});}
 send('correctnessDone',{count});
 if(!data.timing){send('done',{status:'PASS_BROWSER_CORRECTNESS_E_ONLY'});return;}
 // One unmeasured long-stream warmup for every variant and workload, then six prespecified orders per seed.
 const start=performance.now();let samples=0;const maxMs=20*60*1000;
 for(const work of works)for(const seed of seeds){const k=work+'_'+seed,expected=oracle[k].long;for(const v of variants){if(performance.now()-start>maxMs){send('done',{status:'HOLD_BROWSER_TIME_BUDGET'});return;}verifyOutput(engines[v].run(work,seed,65536,false).output,expected);}
 for(let block=0;block<orders[seed].length;block++){for(let pos=0;pos<variants.length;pos++){if(performance.now()-start>maxMs){send('done',{status:'HOLD_BROWSER_TIME_BUDGET'});return;}
 const v=variants[orders[seed][data.order==='B'?orders[seed].length-1-block:block][pos]],r=engines[v].run(work,seed,65536,false);verifyOutput(r.output,expected);
 send('sample',{record:{variant:v,work,seed,block:block+1,position:pos+1,rows:65536,ms:r.ms,valid:r.ms>=20,heapBefore:r.heapBefore,heapAfter:r.heapAfter,digest:r.output},count:++samples});
 // yield between measurements (never inside a measured call)
 await new Promise(resolve=>setTimeout(resolve,0));
 }}}
 send('done',{status:'COMPLETE_BROWSER_TIMING_PILOT_NOT_ADOPTION'});
}catch(e){send('done',{status:'HOLD_BROWSER_EXECUTION',error:String(e?.stack||e)});}};
