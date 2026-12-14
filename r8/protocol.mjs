import {describe,checkCache} from './accuracy.js';
export const version='R8.1-1';
export const lanes=['js','serial','parallel','stream','hybrid'];
export const engines=['js','wasm','jsWorker','wasmWorker'];
export const reverse=(list,order)=>order==='A'?[...list]:[...list].reverse();
export const crc=328837945;
export function schedule(order){
  const blocks=[];
  for(const count of [11,38]) for(const pace of ['timer','direct']){
    const shift=blocks.length/4;
    for(let j=0;j<4;j++) blocks.push({engine:engines[(j+shift)%4],count,pace});
  }
  const ref={engine:'js',pace:'direct',count:11};
  const plan=reverse(blocks,order);
  plan.splice(8,0,ref);
  return [ref,...plan,ref];
}
export const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function requireOK(test,msg='Invalid evidence'){if(!test) throw Error(msg)}
const ok=requireOK;
const time=x=>Number.isFinite(x)&&x>=0;
const monotone=a=>a.every((x,i)=>time(x)&&(!i||x>=a[i-1]));
export const threshold=tick=>Math.max(2,20*tick);
export function nextCount(samples,tick){
  if(!samples.length)return 1;
  const {ms,count}=samples.at(-1);
  const goal=Math.max(10,50*tick);
  if(samples.length>=10||ms>=goal||count>=512)return 0;
  return Math.min(512,count*Math.min(4,Math.max(2,Math.ceil(goal/Math.max(ms,.001)))));
}
export function inspect(t,m){
  const lane=lanes.slice(1,4).includes(t.build)?'wasm':t.build;
  ok(t.lane===lane&&t.checked===51&&t.n===255&&t.profile===0&&t.network==='wifi'&&
    t.observedMode===t.mode&&t.observedBuild===t.build&&checkCache(t,m),'Delivery evidence');
  const names=['board.html','player.js','255.bin'];
  const keys=['full'];
  if(lane!=='wasm')names.push('single.js');
  if(lane!=='js'){
    keys.push('copy','residentKernel','unpack');
    ok(t.wasm.memoryBytes===131072&&time(t.wasm.loadMs)&&t.wasm.method===(lane==='hybrid'?'stream':t.build));
  }
  if(lane==='hybrid'){keys.push('js');ok(t.checkedAfterSwitch===51&&time(t.switchMs))}
  ok(same(Object.keys(t.probes).sort(),keys.sort()));
  const extra=['bridge.js','compact.wasm'];
  if(lane==='wasm')names.push(...extra);
  const sizes=[];
  for(const rows of [t.initial,t.loaded]){
    if(rows===t.loaded&&lane==='hybrid')names.push(...extra);
    ok(same(rows.map(x=>x.file).sort(),[...names].sort()),'Asset set');
    sizes.push(names.reduce((n,f)=>n+m.assets['trial/'+lane+'/'+f].gzip,0));
  }
  ok(monotone([t.hostStartMs,t.inputsReadyMs,t.domMs,t.readyProxyMs])&&time(t.firstReplayMs)&&t.firstReplayMs<=t.domMs-t.inputsReadyMs+.00001);
  for(const p of Object.values(t.probes))ok(Number.isSafeInteger(p.count)&&p.count>0&&p.count<=32768&&p.us.length===7&&p.us.every(time));
  return sizes;
}
export function summarize(d,m){
  ok(d.schema===8&&d.version===version&&m.release===version&&same(d.manifest,m)&&
    /^[a-f0-9]{24}$/.test(d.id)&&['A','B'].includes(d.order)&&typeof d.guided==='boolean'&&
    time(d.tick)&&d.tick>0&&time(d.workerTick)&&d.workerTick>0&&d.workerVersion===version,'Release or timer');
  const pairs=new Set([d.id]);
  ok(d.trials.length===10);
  let shortProbes=0;
  d.trials.forEach((t,i)=>{
    ok(t.build===reverse(lanes,d.order)[i>>1]&&t.mode===(i%2?'repeat':'fresh')&&same(t.gzip,inspect(t,m)));
    if(i%2)ok(t.pair===d.trials[i-1].pair);
    else{ok(/^[a-f0-9]{24}$/.test(t.pair)&&!pairs.has(t.pair));pairs.add(t.pair)}
    for(const p of Object.values(t.probes))shortProbes+=p.us.filter(us=>us*p.count/1000<threshold(d.tick)).length;
  });
  ok(time(d.setupMs)&&d.frames.length>=2&&monotone(d.frames)&&d.taps.every(t=>d.guided&&Number.isInteger(t.block)&&t.block>=1&&t.block<=19&&time(t.delay)));
  ok(d.controls.length===12&&d.controls.every(c=>[c.timer,c.noop,c.ping].every(time)));
  const floor=k=>threshold(k.endsWith('Worker')?d.workerTick:d.tick);
  const calibration=[];
  for(const k of engines){
    const a=d.calibration[k],tick=k.endsWith('Worker')?d.workerTick:d.tick;
    ok(a.length>=2&&a.length<=11);
    for(const [i,r] of a.entries()){
      const count=nextCount(a.slice(0,i),tick);
      ok(time(r.ms)&&r.digest===(Math.imul(crc,r.count)>>>0)&&
        (i===a.length-1?!count&&r.count===a[i-1].count:count>0&&r.count===count));
    }
    calibration.push({engine:k,quality:a.at(-1).ms<floor(k)?'short':'measured'});
  }
  const plan=schedule(d.order);
  ok(d.blocks.length===plan.length);
  let previous=0;
  const results=d.blocks.map(({spec,samples},i)=>{
    ok(same(spec,plan[i])&&samples.length===12,'Schedule');
    const {count,engine,pace}=spec;
    const compute=[],roundtrip=[],cycle=[];
    for(const s of samples){
      ok(monotone([previous,s.start,s.reply,s.end])&&time(s.ms)&&s.ms<=s.reply-s.start+d.tick+d.workerTick+.01&&
        s.digest===(Math.imul(count,crc)>>>0)&&s.bytes===count*16384,'Batch');
      ok(tempo(s,pace),'Pacing');
      previous=s.end;
      compute.push(s.ms);roundtrip.push(s.reply-s.start);cycle.push(s.end-s.start);
    }
    const stats=describe(compute);
    const sum=a=>a.reduce((x,y)=>x+y,0);
    const rate=a=>sum(a)>0?count*12*1000/64/sum(a):null;
    const quality=stats.min<floor(engine)?'short':stats.max>50?'oversize':stats.quality;
    return {...spec,quality,stats,compute:rate(compute),turnaround:rate(roundtrip),paced:rate(cycle),
      waitMs:(sum(cycle)-sum(roundtrip))/12};
  });
  const refs=[0,9,18].map(i=>results[i].stats.median);
  return {results,calibration,shortProbes,refs,drift:refs[0]>0?refs[2]/refs[0]-1:null,frameMs:describe(d.frames.slice(1).map((x,i)=>x-d.frames[i])),
    controls:Object.fromEntries(['timer','noop','ping'].map(k=>[k,describe(d.controls.map(c=>c[k]))])),
    interaction:d.guided?(d.taps.length?'sampled':'missing'):'passive',recommendation:'withheld'};
}
function tempo(s,pace){
  return pace==='timer'?monotone([s.start,s.fired,s.end]):s.fired===null&&s.end===s.reply;
}
export function validate(d,m){
  ok(d.status==='PASS'&&same(d.summary,summarize(d,m)),'Incomplete or inconsistent report');
}
