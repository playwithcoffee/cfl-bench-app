import {check,version,ops,paths,sizes,limit,oracle} from './kernels.mjs';
import {inspect,reverse,lanes,same} from '../r8/protocol.mjs';
import {describe} from '../r8/accuracy.js';
export const targets=[64,16384,1048576],workers=['generic','copied'],modes=['clone','transfer','retained'];
export const routes=['generic','copied','generic worker','copied worker'];
export function grid(order){
  return reverse(ops.flatMap(op=>sizes.map(size=>({op,size}))),order);
}
export const available=n=>paths.filter(k=>k!=='resident'||n<=limit);
const time=x=>Number.isFinite(x)&&x>=0;
const sum=a=>a.reduce((v,w)=>v+w,0);
export function refine(rows){
  const a=rows.map(r=>r.generic.ms/r.generic.count/(r.copied.ms/r.copied.count));
  return a.some(x=>x>.75&&x<1.35)||Math.min(...a)<1&&Math.max(...a)>1;
}
export function summary(d,base,manifest){
  check(d.version===version&&same(d.base,base)&&same(d.manifest,manifest)&&['A','B'].includes(d.order)&&
    typeof d.guided==='boolean'&&/^[a-f0-9]{24}$/.test(d.id)&&time(d.tick)&&d.tick>0);
  const ids=new Set([d.id]);
  check(d.trials.length===10);
  d.trials.forEach((t,i)=>{
    check(t.build===reverse(lanes,d.order)[i>>1]&&t.mode===(i%2?'repeat':'fresh')&&same(t.gzip,inspect(t,base)));
    if(i%2)check(t.pair===d.trials[i-1].pair);
    else{check(/^[a-f0-9]{24}$/.test(t.pair)&&!ids.has(t.pair));ids.add(t.pair)}
  });
  const cells=[],transports=[],memory=[],loads=[],crossings=[];
  const plan=grid(d.order);
  check(d.cells.length===(d.guided?0:72));
  for(const [i,c] of d.cells.entries()){
    const {op,size}=plan[i],keys=available(size),expected=oracle(op,size);
    check(c.op===op&&c.size===size&&[5,9].includes(c.rows.length));
    for(const r of c.rows){
      check(same(Object.keys(r).sort(),[...keys].sort()));
      for(const k of keys){
        const v=r[k];
        check(Number.isInteger(v.count)&&v.count>0&&v.count<=1048576&&time(v.ms)&&v.count===c.rows[0][k].count&&
          v.digest===(Math.imul(k==='copy'?expected.copy:expected.value,v.count)>>>0),'Batch digest');
      }
    }
    check(c.rows.length===(refine(c.rows.slice(0,5))?9:5));
    const stats={};
    for(const k of keys){
      const samples=c.rows.map(r=>r[k]);
      const dist=describe(samples.map(v=>1000*v.ms/v.count));
      if(samples.some(v=>v.ms<Math.max(2,20*d.tick)))dist.quality='short';
      stats[k]=dist;
    }
    const ratio=k=>c.rows.some(r=>!r.copied.ms)?null:describe(c.rows.map(r=>r[k].ms/r[k].count*r.copied.count/r.copied.ms));
    const ratios={generic:ratio('generic'),special:ratio('special')};
    const verdict={};
    for(const k of ['generic','special']){
      const v=ratios[k];
      verdict[k]=!v||[stats[k],stats.copied,v].some(s=>s.quality!=='measured')?'uncertain':
        v.q1>1.1?'Wasm':v.q3<1/1.1?'JS':'close';
    }
    cells.push({op,size,stats,ratios,verdict});
  }
  for(const op of ops)for(const path of ['generic','special']){
    const sorted=cells.filter(c=>c.op===op).sort((a,b)=>a.size-b.size);
    for(let i=1;i<sorted.length;i++){
      const a=sorted[i-1],b=sorted[i],x=a.verdict[path],y=b.verdict[path];
      if(a.size!==limit&&['JS','Wasm'].includes(x)&&['JS','Wasm'].includes(y)&&x!==y)
        crossings.push({op,path,from:a.size,to:b.size,x,y});
    }
  }
  check(d.transport.length===(d.guided?0:18)&&d.memory.length===(d.guided?0:9));
  for(const k of workers){
    check(time(d.setup[k])&&d.workerVersions[k]===version);
    if(!d.guided)for(const size of targets)for(const mode of modes){
      const a=d.transport.find(t=>t.size===size&&t.mode===mode&&t.kind===k)?.samples;
      const expected=oracle('CRC32C',size).value;
      check(a?.length===9&&a.every(s=>time(s.ms)&&time(s.wall)&&s.value===expected&&s.returned===(mode==='transfer'?size:0)));
      transports.push({size,mode,kind:k,wall:describe(a.map(s=>s.wall)),compute:describe(a.map(s=>s.ms))});
    }
  }
  if(!d.guided)for(const size of [4096,65536,1048576])for(const slots of [0,1,4]){
    const r=d.memory.find(x=>x.size===size&&x.slots===slots);
    const count=4194304/size;
    check(r?.samples.length===7&&time(r.setup)&&r.samples.every(x=>time(x.ms)&&x.digest===(count===1024?130560:count*(count-1)/2))&&
      r.retained===slots*size&&r.allocated===(slots?0:4194304));
    memory.push({size,slots,ms:describe(r.samples.map(x=>x.ms))});
  }
  check(d.loads.length===4);
  for(const [i,r] of d.loads.entries()){
    check(r.route===reverse(routes,d.order)[i]&&r.windows.length===(d.guided?6:8));
    const rate=r.windows.map(w=>{
      check(time(w.ms)&&w.ms>=1000&&Number.isSafeInteger(w.calls)&&w.calls>0&&w.bytes===w.calls*limit&&
        w.digest===(Math.imul(oracle('CRC32C',limit).value,w.calls)>>>0));
      return w.calls*1000/64/w.ms;
    });
    check(r.frames.every(time)&&r.frames.length>0&&r.taps.every(t=>d.guided&&time(t.delay)&&time(t.frame)));
    loads.push({route:r.route,rate,drift:sum(rate.slice(-2))/sum(rate.slice(0,2))-1,
      frameGap:describe(r.frames),taps:r.taps.length,dispatch:r.taps.length?describe(r.taps.map(t=>t.delay)):null});
  }
  return {cells,crossings,transports,memory,loads,recommendation:'withheld'};
}
