import {checkCache,describe,summarize} from './accuracy.js';
import {orderFor,stressOrder,profiles} from './plan.js';
import {validReport as delivery} from './plan.js';
const expected=[
  [3316659283,844880207,328837945],[267856,4194816,67117056],
  [276819544,16776576,4294965248],[6628,110922,1778432]
];
const time=x=>Number.isFinite(x)&&x>=0;
export function validReport(data,manifest){
  if(data?.schema!==7 || !delivery(data,manifest)) return false;
  if(data.status==='HOLD') return true;
  const order=orderFor(data.sequence),stress=stressOrder(data.sequence);
  if(data.transport!=='pages-controlled-v1'||manifest.release!=='R7-pages-1'||
     !order.every((p,i)=>data.reservations[i]===profiles[p].reservedBytes)) return false;
  const pairs=new Set();
  for(const [index,t] of data.trials.entries()){
    if(!/^[a-f0-9]{24}$/.test(t.pair)||t.observedBuild!==t.build||t.observedMode!==t.mode||
       t.network!==profiles[t.profile].network||!checkCache(t,manifest)) return false;
    if(index%2===0){
      if(pairs.has(t.pair)) return false;
      pairs.add(t.pair);
    }else if(data.trials[index-1].pair!==t.pair) return false;
    for(const probe of Object.values(t.probes)){
      if(!Number.isSafeInteger(probe.count)||probe.count<1||probe.us.length!==7 || !probe.us.every(x=>time(x)&&x>0) ||
         JSON.stringify(describe(probe.us))!==JSON.stringify(probe.spread)||probe.spread.median!==probe.medianUs) return false;
    }
  }
  const {lab,offline}=data;
  if(!offline || !(offline.cacheOnly===true && offline.moves===255 && time(offline.replayAndLoadMs) ||
    offline.skipped==='insecure' || offline.skipped==='unsupported')) return false;
  if(lab?.batches?.length!==12 || lab.allocations?.length!==36 || lab.stress?.length!==4 ||
     lab.idleFrameMs?.count!==30 || lab.wasmBytes!==131072) return false;
  for(const [i,row] of lab.batches.entries()){
    const op=Math.floor(i/3);
    if(row?.name!==['crc32c','uleb128','read32le','saturatingAdd8'][op] ||
      row.size!==[64,1024,16384][i%3] || row.expected!==expected[op][i%3]) return false;
    for(const key of ['js','wasm','resident']){
      if(row[key]?.length!==9 || !row[key].every((s,j)=>s.block===j && s.ms>0 &&
         (data.sequence==='B'?2-s.position:s.position)===(['js','wasm','resident'].indexOf(key)-op-j+15)%3 && Number.isSafeInteger(s.count)&&s.count>0&&
         time(s.ms)&&s.digest===(Math.imul(row.expected,s.count)>>>0))) return false;
    }
  }
  for(const [i,row] of lab.allocations.entries()){
    if(row.size!==[4096,65536,1048576][Math.floor(i/12)] || row.block!==Math.floor(i/2)%6 || row.reuse!==Boolean((i%2)^(row.block%2)^(data.sequence==='B')) ||
      row.count*row.size!==4194304 || !time(row.ms) || row.digest!==[130560,2016,6][Math.floor(i/12)]) return false;
  }
  if(JSON.stringify(data.summary)!==JSON.stringify(summarize(data))) return false;
  return lab.stress.every((r,i)=>r.kind===stress[i][0] &&
    r.thread===stress[i][1] && time(r.elapsed) &&
    r.count===lab.stress[0].count && Number.isSafeInteger(r.count) && r.count>0 && r.elapsed>=(data.rounds===3?20000:2000) && r.frameGapMs.count>0 &&
    r.timerDelayMs.count>0 && r.windows.length>0 &&
    r.windows.every(w=>w===null || (w.bytes===w.batches*r.count*16384 && w.bytes>0 && time(w.computeMs))));
}
