import {createWorkers} from './ll12/workers.mjs';
import {createCrypto} from './crypto/crypto.mjs';
import {journal} from './journal.mjs';
import {revision,build,contracts,scenarios,assets} from './assets.mjs';
const now=()=>performance.now(),dbName='cbl'+revision.slice(0,20);
let registration='unavailable',storageError=null;
async function storage(){
  try{return await journal(dbName)}catch(e){storageError=String(e);return null}
}
function timeout(p,ms){
  let t;
  return Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(Error('timeout')),ms)})])
    .finally(()=>clearTimeout(t));
}
export async function prepare(){
  if('serviceWorker' in navigator)try{
    await timeout(navigator.serviceWorker.register('./sw.mjs',{type:'module',updateViaCache:'none'}),12000);
    await timeout(navigator.serviceWorker.ready,12000);
    registration='ready';
  }catch(e){registration=String(e)}
  const db=await storage();
  try{return !!(await db?.read('current'))}finally{await db?.close()}
}
function connect(){
  const owner=createWorkers(new URL('./worker.mjs',import.meta.url)).start({startupMs:15000});
  return {ready:owner.awaitReady(),stop:()=>owner.terminate(),async request(data){
    let off;
    try{
      const result=new Promise((resolve,reject)=>{
        let json='';
        off=owner.subscribe(e=>{
          try{
            if(e.kind!=='message'||e.value.error)throw Error(e.value?.error||e.code);
            json+=e.value.part;
            if(json.length>1048576)throw Error('oversize');
            if(e.value.last)resolve(JSON.parse(json));
          }catch(err){reject(err)}
        });
        owner.postCopy(data);
      });
      return await timeout(result,data.id>=66?120000:90000);
    }finally{off?.()}
  }};
}
async function digest(text){
  const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(data),v=>v.toString(16).padStart(2,'0')).join('');
}
async function gaps(){
  const buffer=new Float64Array(2048);
  let prev=0,n=0,frame;
  try{
    await new Promise(resolve=>{
      function tick(t){
        if(prev&&n<buffer.length)buffer[n++]=t-prev;
        prev=t;frame=requestAnimationFrame(tick);
      }
      frame=requestAnimationFrame(tick);setTimeout(resolve,5000);
    });
    return Array.from(buffer.subarray(0,n));
  }finally{cancelAnimationFrame(frame)}
}
async function start(show){
  if(document.hidden)throw Error('Bring this window to the foreground.');
  const heap=()=>performance.memory?{used:performance.memory.usedJSHeapSize,limit:performance.memory.jsHeapSizeLimit}:null;
  const startAt=now(),uuid=()=>createCrypto().randomUUID(),sessionId=uuid();
  const session={sessionId,started:new Date().toISOString(),registration,controlled:!!navigator.serviceWorker?.controller,
    standalone:matchMedia('(display-mode: standalone)').matches,online:navigator.onLine,
    browser:navigator.userAgent,threads:navigator.hardwareConcurrency,isolated:crossOriginIsolated};
  let db=navigator.locks?await storage():null,worker,interrupted=false;
  const report={schemaVersion:'CBL/2.0',revision,build,contracts,scenarios,assets:assets.length,session,
    status:'HOLD',runId:uuid(),rows:[],services:[],events:[],storageError,
    paths:{J:'direct JS',S:'resident per-item export',B:'resident batch',E:'JS copy in, batch, JS copy out'},
    trace:'scenario-specific traces, low/high/valid output words except raw copy, folded observer included',
    protocol:'CBL-DE1 R2 counts, one fixed-work probe at each block boundary'};
  function visibility(){
    report.events.push({ms:now()-startAt,hidden:document.hidden});
    if(document.hidden)interrupted=true;
  }
  document.addEventListener('visibilitychange',visibility);
  const schedule=scenarios.map((item,id)=>({id,name:item.id}));
  const resume=async()=>{
    const current=await db?.read('current');
    if(current)report.runId=current;
    else if(db)await db.write('current',report.runId);
    report.resources={windowHeapStart:heap(),windowHeapSource:'optional browser estimate, not worker or process RSS'};report.resume=!!current;report.durable=!!db;
    if(current)for(const {id} of schedule){
      const saved=await db.get(current+':'+id);
      if(!saved)break;
      if(saved.id!==id||saved.revision!==revision||!saved.sessionId)throw Error('invalid checkpoint');
      report.rows.push(saved);
    }
  };
  async function newWorker(){
    worker?.stop();
    const t=now();
    worker=connect();
    const ready=await worker.ready;
    if(ready.kind!=='ready')throw Error('worker '+ready.code);
    return {readyMs:now()-t,...await worker.request({op:'init'})};
  }
  function active(){if(now()-startAt>=1800000)throw Error("Session limit. Reload to resume.");if(interrupted||document.hidden)throw Error('Visibility interrupted. Reload to resume.')}
  try{
    await resume();
    show('Checking timing and WebAssembly',report.rows.length);
    session.worker=await newWorker();
    for(const {id,name} of schedule.slice(report.rows.length,66)){
      active();
      show(name,report.rows.length);
      const row={id,scenario:name,revision,sessionId,session};
      try{
        Object.assign(row,await worker.request({op:'study',id,seed:0x916b1d,orderSeed:0x5183^id}));
        row.status='PASS';
      }catch(e){
        row.status='FAIL';row.error=String(e);
        if(row.error.includes('timeout'))throw e;
      }
      active();
      report.rows.push(row);
      if(db)await db.put(report.runId+':'+id,row);
    }
    show('Checking application workloads',66);
    session.serviceWorkerEpoch=await newWorker();
    for(const [caseName,id,n] of [['ledger',60,256],['packet',55,32],['compact',56,512],['events',54,256]]){
      for(let pair=0;pair<8;pair++){
        let expected;
        for(const p of pair%2?'EJ':'JE'){
          active();
          const seed=8821+pair;
          const prepared=await worker.request({op:'stage',id,seed});
          const start=now();
          const sample=await worker.request({op:'service',id,p});
          const reply=now();
          if(db&&[60,55].includes(id)){
            const value=[sessionId,id,p,pair,sample.digest].join('/');
            await db.write('probe',value);
            if(await db.read('probe')!==value)throw Error('readback');
          }
          if(expected!==undefined&&expected!==sample.digest)throw Error('service mismatch');
          expected=sample.digest;
          report.services.push({caseName,id,n,p,pair,seed,...prepared,...sample,replyMs:reply-start,totalMs:now()-start,
            persistence:!!db&&[60,55].includes(id)});
        }
      }
    }
    active();
    report.resources.windowHeapAfterServices=heap();
    if(db){
      const t=now();
      await db.put('test',{sequence:1});
      await db.write('test:uncommitted:0','bad');
      await db.close();db=await journal(dbName);
      if((await db.get('test')).sequence!==1)throw Error('recovery');
      report.reopenMs=now()-t;
    }
    show('Measuring foreground responsiveness',66);
    active();
    report.idleFrameGapsMs=await gaps();
    active();
    [report.loadFrameGapsMs,report.load]=await Promise.all([gaps(),worker.request({op:'load'})]);
    active();
    for(const {id,name} of schedule.slice(Math.max(66,report.rows.length))){
      active();
      show('Endurance · '+name,report.rows.length);
      const row={id,scenario:name,revision,sessionId,session};
      try{
        Object.assign(row,await worker.request({op:'endurance',id}));
        row.status='PASS';
      }catch(e){row.status='FAIL';row.error=String(e)}
      active();report.rows.push(row);
      if(db)await db.put(report.runId+':'+id,row);
    }
    report.resources.windowHeapAfterStress=heap();
    report.summary={measured:report.rows.reduce((s,r)=>s+(r.raw?.filter(x=>x.phase==='measure').length||0),0),
      flagged:report.rows.filter(r=>r.summary?.flags.length).map(r=>r.scenario),
      environment:report.rows.filter(r=>r.environment?.flags.length).map(r=>r.scenario),
      sessions:[...new Set(report.rows.map(r=>r.sessionId))]};
    report.status=report.rows.every(r=>r.status==='PASS')?'PASS':'FAIL';
    if(db){
      await db.write('current',undefined);
      try{
        for(const row of report.rows)await db.remove(report.runId+':'+row.id);
        await db.remove('test');await db.write('test:uncommitted:0',undefined);await db.write('probe',undefined);
      }catch(err){report.journalCleanup=String(err)}
    }
  }catch(e){report.error=String(e)}
  finally{
    worker?.stop();document.removeEventListener('visibilitychange',visibility);
    try{await db?.close()}catch(e){report.closeError=String(e)}
  }
  report.elapsedMs=now()-startAt;
  report.unfinished=schedule.slice(report.rows.length).map(x=>x.id);
  const t=now();
  await digest(JSON.stringify(report));
  report.exportDryRunMs=now()-t;
  report.timingStanding=report.status!=='PASS'||report.rows.some(x=>x.quality==='correctness-only')?'INCOMPLETE':
    (report.summary?.flagged.length||report.summary?.environment.length)?'REVIEW':'DESCRIPTIVE';
  const payload=JSON.stringify(report);
  return {report,json:JSON.stringify({sha256:await digest(payload),payload:report})};
}
export function execute(show){
  if(!navigator.locks)return start(show);
  return navigator.locks.request('cbl-bc-'+revision,{ifAvailable:true},lock=>{
    if(!lock)throw Error('Another run is active.');
    return start(show);
  });
}
