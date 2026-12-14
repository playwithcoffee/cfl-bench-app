import vectors from './vectors.mjs';
import {check,version} from './candidates.mjs';
import {describe} from '../r8/accuracy.js';
import {inspect,reverse,lanes,same} from '../r8/protocol.mjs';
export const crcPaths=['js0','js4','js8','w0','w4','w8','resident'];
export const actors=['js8','w8'];
export const routes=['js8','w8','js8 worker','w8 worker'];
export const specs=vectors.cases;
export const crc=specs.find(r=>r.op==='crc'&&r.n===16384).value;
const time=v=>Number.isFinite(v)&&v>=0;
const count=n=>Number.isSafeInteger(n)&&n>0&&n<=1048576;
const digest=(v,n)=>Math.imul(v,n)>>>0;
export function summary(d,base,manifest){
  check(d.version===version&&same(d.manifest,manifest)&&same(d.base,base)&&['A','B'].includes(d.order)&&typeof d.guided==='boolean'&&/^[a-f0-9]{24}$/.test(d.id));
  check(time(d.tick)&&d.tick>0&&d.trials.length===10&&d.validated===vectors.uleb.length);
  const pairs=new Set([d.id]);
  d.trials.forEach((t,i)=>{
    check(t.build===reverse(lanes,d.order)[i>>1]&&t.mode===(i%2?'repeat':'fresh')&&same(t.gzip,inspect(t,base)));
    if(i%2)check(t.pair===d.trials[i-1].pair);
    else{check(/^[a-f0-9]{24}$/.test(t.pair)&&!pairs.has(t.pair));pairs.add(t.pair)}
  });
  const dist=rows=>{
    const v=describe(rows.map(s=>s.ms*1000/s.count));
    if(rows.some(s=>s.ms<Math.max(2,d.tick*20)))v.quality='short';
    return v;
  };
  const cells=[],init={},memory=[],batch=[],loads=[];
  for(const k of crcPaths.slice(0,6)){
    const a=d.init[k];check(a.length===7&&a.every(time));
    init[k]=describe(a.map(x=>1000*x/128));
  }
  for(const bits of [0,4,8])check(time(d.compile[bits]));
  check(d.cells.length===(d.guided?0:specs.length));
  for(const [i,c] of d.cells.entries()){
    const {n,op,value}=reverse(specs,d.order)[i];
    const paths=op==='crc'?crcPaths:['generic','fast','wasm'];
    check(n===c.n&&op===c.op&&c.rows.length===7);
    const stats={};
    for(const k of paths){
      const samples=c.rows.map(r=>r[k]);
      check(samples.every(s=>time(s.ms)&&count(s.count)&&s.count===samples[0].count&&s.digest===digest(value,s.count)),'Incorrect '+op+' '+k);
      stats[k]=dist(samples);
    }
    const a=op==='crc'?'js8':'fast',b=op==='crc'?'w8':'wasm';
    const ratio=c.rows.every(r=>r[b].ms)?describe(c.rows.map(r=>r[a].ms/r[a].count*r[b].count/r[b].ms)):null;
    const verdict= !ratio||[ratio,stats[a],stats[b]].some(x=>x.quality!=='measured')?'uncertain':
      ratio.q1>1.1?'Wasm':ratio.q3<1/1.1?'JS':'close';
    cells.push({n,op,stats,ratio,verdict});
  }
  check(d.transport.length===(d.guided?0:8)&&d.memory.length===(d.guided?0:9));
  for(const kind of actors){
    check(time(d.setup[kind])&&d.workerVersions[kind]===version);
    if(!d.guided)for(const n of [1,4,16,64]){
      const a=d.transport.find(t=>t.kind===kind&&t.n===n).samples;
      check(a.length===11&&a.every(s=>s.digest===digest(crc,n)&&time(s.ms)&&time(s.wall)&&s.wall+2*d.tick>=s.ms));
      batch.push({kind,n,wallUs:describe(a.map(s=>1000*s.wall/n)),computeUs:describe(a.map(s=>1000*s.ms/n))});
    }
  }
  if(!d.guided)for(const size of [4096,65536,1048576])for(const slots of [0,1,4]){
    const r=d.memory.find(x=>x.size===size&&x.slots===slots);
    const total=4194304/size;
    check(r.retained===slots*size&&r.samples.length===7&&time(r.setup)&&r.samples.every(s=>count(s.count)&&s.count<=32&&time(s.ms)&&s.digest===s.count*(total===1024?130560:total*(total-1)/2)));
    memory.push({size,slots,stats:dist(r.samples)});
  }
  check(d.loads.length===4);
  for(const [i,r] of d.loads.entries()){
    check(r.route===reverse(routes,d.order)[i]&&r.windows.length===(d.guided?6:8));
    const rate=r.windows.map(w=>{
      check(time(w.ms)&&w.ms>=1000&&Number.isSafeInteger(w.calls)&&w.calls>0&&w.calls%16===0&&w.digest===digest(crc,w.calls));
      return w.calls*1000/64/w.ms;
    });
    check(r.frames.length&&r.frames.every(time)&&r.taps.every(t=>d.guided&&time(t.frame)&&time(t.delay)));
    loads.push({route:r.route,rate,drift:(rate.at(-1)+rate.at(-2))/(rate[0]+rate[1])-1,
      frameGap:describe(r.frames),taps:r.taps.length,dispatch:r.taps.length?describe(r.taps.map(t=>t.delay)):null});
  }
  return {cells,init,batch,memory,loads,recommendation:'withheld'};
}
