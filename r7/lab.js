import {stressOrder} from './plan.js';
import {createEngine,input,names,sizes,timed,check,clock} from './workload.js';

const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const heap=()=>performance.memory?.usedJSHeapSize??null;
const percentile=(a,q)=>a.length?a.slice().sort((x,y)=>x-y)[Math.ceil(q*a.length)-1]:null;
function stats(values){
  return {count:values.length,p50:percentile(values,.5),p95:percentile(values,.95),max:percentile(values,1)};
}
function calibrate(fn,expected,target){
  let count=1;
  while(count<65536){
    const {ms}=check(timed(fn,count),expected);
    if(ms>=4) return Math.max(1,Math.round(count*target/ms));
    count*=2;
  }
  return count;
}
function observe(){
  const lists={},observers=[];
  for(const type of ['longtask','event','gc']){
    lists[type]=null;
    if(!globalThis.PerformanceObserver?.supportedEntryTypes?.includes(type)) continue;
    const rows=[];
    const collect=entries=>{for(const e of entries) rows.push(e.duration);};
    try{
      const watcher=new PerformanceObserver(list=>collect(list.getEntries()));
      watcher.observe(type==='event'?{type,durationThreshold:16}:{type});
      observers.push(()=>{collect(watcher.takeRecords());watcher.disconnect();});
      lists[type]=rows;
    }catch{}
  }
  return ()=>{
    observers.forEach(stop=>stop());
    return Object.fromEntries(Object.entries(lists).map(([k,v])=>[k,v?stats(v):null]));
  };
}
function message(worker,request){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>fail('Worker timeout'),15000);
    function fail(reason){clearTimeout(timer);reject(Error(reason));}
    worker.onerror=e=>fail(e.message||'Worker failed');
    worker.onmessage=e=>{clearTimeout(timer);resolve(e.data);};
    if(request) worker.postMessage(request);
  });
}
async function stress(engine,kind,thread,count,duration,visible){
  const x=input(0,16384);
  const expected=engine.js(0,x);
  const fn=()=>engine[kind](0,x);
  const taps=[];
  const button=document.querySelector('#tap');
  function tap(e){
    const handled=clock(),delay=handled-e.timeStamp;
    button.textContent='Tap registered · '+(taps.length+1);
    const row={delayMs:delay,nextFrameMs:null};
    taps.push(row);
    requestAnimationFrame(()=>{row.nextFrameMs=clock()-handled;});
  }
  let worker=null,setupMs=null;
  try{
    if(thread==='worker'){
      const start=clock();
      worker=new Worker('./worker.js',{type:'module'});
      if(!(await message(worker)).ready) throw Error('Worker initialization failed');
      check(await message(worker,{kind,input:x,count:1}),expected);
      setupMs=clock()-start;
    }
    button.hidden=false;
    button.textContent='Tap to sample interaction delay';
    button.addEventListener('pointerdown',tap);
    const stop=observe();
    const frames=[],queue=[],heapBytes=[heap()],windows=[];
    let running=true,last=await frame();
    function tick(t){
      frames.push(t-last);
      last=t;
      if(running) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
    const start=clock();
    let elapsed=0,events;
    try{
      while(elapsed<duration){
        visible();
        const t=clock();
        const lag=new Promise(resolve=>setTimeout(()=>resolve(clock()-t),0));
        const sample=check(worker?await message(worker,{kind,count}):timed(fn,count),expected);
        const wallMs=clock()-t;
        queue.push(await lag);
        const index=Math.floor(elapsed/1000);
        const w=windows[index]??={batches:0,bytes:0,computeMs:0,wallMs:0};
        w.batches++;
        w.bytes+=count*x.length;
        w.computeMs+=sample.ms;
        w.wallMs+=wallMs;
        elapsed=clock()-start;
        if(Math.floor(elapsed/1000)>index) heapBytes.push(heap());
      }
      await frame();
      await frame();
    }finally{
      running=false;
      events=stop();
    }
    return {kind,thread,taps,setupMs,elapsed,count,windows,heapBytes,events,
      frameGapMs:stats(frames),timerDelayMs:stats(queue),over50ms:frames.filter(v=>v>50).length};
   }finally{
    worker?.terminate();
    button.removeEventListener('pointerdown',tap);
    button.hidden=true;
  }
}
export async function runLab(report,status,visible){
  const lab=report.lab={batches:[],stress:[],allocations:[],heapStart:heap()};
  const engine=await createEngine();
  lab.wasmBytes=engine.capacity;
  const idle=[];
  let last=await frame();
  for(let i=0;i<30;i++){
    const t=await frame();
    idle.push(t-last);
    last=t;
  }
  lab.idleFrameMs=stats(idle);
  for(const [op,name] of names.entries()) for(const size of sizes){
    status.textContent='CFL · '+name+' · '+size+' bytes';
    visible();
    const x=input(op,size);
    const expected=engine.js(op,x);
    if(engine.wasm(op,x)!==expected) throw Error(name+' parity failed');
    const row={name,size,expected};
    const kinds=['js','wasm','resident'];
    const counts={};
    for(const kind of kinds){
      const fn=()=>engine[kind](op,x);
      check(timed(fn,3),expected);
      counts[kind]=calibrate(fn,expected,10);
      check(timed(fn,counts[kind]),expected);
      row[kind]=[];
    }
    // Each implementation goes first, second and last three times.
    for(let i=0;i<9;i++){
      for(let j=0;j<3;j++){
        visible();
        await frame();
        const kind=kinds[(op+i+(report.sequence==='B'?2-j:j))%3];
        const sample=check(timed(()=>engine[kind](op,x),counts[kind]),expected);
        row[kind].push({...sample,block:i,position:j});
      }
    }
    lab.batches.push(row);
  }
  for(const size of [4096,65536,1048576]){
    status.textContent='Allocation and reuse · '+size+' bytes';
    const count=4194304/size;
    for(let block=0;block<6;block++) for(const reuse of Boolean(block%2)!==(report.sequence==='B')?[true,false]:[false,true]){
      visible();
      await frame();
      const storage=reuse?new Uint8Array(size):null;
      const before=heap(),start=clock();
      let digest=0;
      for(let i=0;i<count;i++){
        const bytes=storage??new Uint8Array(size);
        bytes.fill(i&255);
        digest+=bytes[size-1];
      }
      lab.allocations.push({size,reuse,block,count,digest,ms:clock()-start,before,after:heap()});
    }
  }
  const seconds=report.rounds===3?20:2;
  const batch=input(0,16384);
  const count=calibrate(()=>engine.js(0,batch),engine.js(0,batch),24);
  for(const [kind,thread] of stressOrder(report.sequence)){
    status.textContent='Sustained CRC32C · '+kind+' · '+thread+' · '+seconds+' s';
    await frame();
    lab.stress.push(await stress(engine,kind,thread,count,seconds*1000,visible));
  }
  lab.heapEnd=heap();
  visible();
}
