import {monitor} from '../lab/monitor.mjs';
import {kernel} from './kernels.mjs';
import {fixture} from '../lab/fixtures.mjs';
import {scenarios} from '../lab/assets.mjs';
import {summarize} from '../lab/stats.mjs';
const now=()=>performance.now();
function check(x,msg){if(!x)throw Error(msg)}
function fold(a){
  let h=2166136261;
  for(let i=0;i<a.length;i++)h=Math.imul(h^a[i],16777619);
  return h>>>0;
}
function order(paths,seed){
  const out=[];
  for(let round=0;round<2;round++){
    const rows=paths.length===4?['JSEB','SBJE','BESJ','EJBS']:
      paths.length===3?['JBE','JEB','BJE','BEJ','EJB','EBJ']:
      [paths.join(''),paths.slice().reverse().join('')];
    for(let i=rows.length-1;i;i--){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=seed%(i+1);[rows[i],rows[j]]=[rows[j],rows[i]];
    }
    out.push(...rows);
  }
  return paths.length===2?[...out,...out]:out;
}
function prepare(w,k,salt=0,bank=0){
  const f=fixture(k,salt),{x,n}=f;
  const rx=new Uint32Array(w.memory.buffer,w.select_bank(bank),x.length);
  const tx=new Uint32Array(w.memory.buffer,w.trace_out(),16384);
  const js=kernel(f),model=kernel(f,true),a=model(0).slice();
  const b=k===29||k===64?model(1).slice():a;
  // Independent Q01 fixture digests for primary and verification traces.
  const golden=({17:[1144966840,3339775640],20:[2532484549,2532484549],30:[198209687,1681672307]})[k];
  if(golden&&(salt===0||salt===0xb4a53))
    check(fold(a)===golden[+(salt!==0)],'reference digest '+k+' salt '+salt);
  const host=new Uint32Array(a.length);
  function reset(){w.select_bank(bank);rx.set(x);if([36,46,47].includes(k))w.prepare_rank()}
  reset();
  function result(length){
    check(length===a.length,'output length '+length+' expected '+a.length);
    return tx.subarray(0,length);
  }
  const lane={
    J:js,
    S:mode=>{let length;for(let i=0;i<n;i++)length=w.run_trace(k,i,1,mode);return result(length)},
    B:mode=>result(w.run_trace(k,0,n,mode)),
    E:mode=>{rx.set(x);host.set(k===63?rx:result(w.run_trace(k,0,n,mode)));return host}
  };
  return {f,lane,reset,refs:[a,b],digests:[fold(a),fold(b)]};
}
function verify(test,paths){
  const first={};
  for(const p of paths){
    for(const mode of test.refs[0]===test.refs[1]?[0]:[0,1]){
      const start=now(),out=test.lane[p](mode);
      if(!mode)first[p]=now()-start;
      const expected=test.refs[mode];
      check(out.length===expected.length,p+' length');
      const bad=out.findIndex((v,i)=>v!==expected[i]);
      check(bad<0,p+' word '+bad+' expected '+expected[bad]+' got '+out[bad]);
    }
  }
  return first;
}
export function clockPlan(clock){
  const target=Math.max(40,200*(clock.q||0));
  const coarse=target>125;
  const eligible=Number.isFinite(clock.q)&&clock.q>0&&!clock.backwards&&target<=200&&(!coarse||clock.positive>=31);
  return {target,coarse,eligible,goal:coarse?225:Math.min(125,target*2)};
}
export function study(w,clock,{id:k,orderSeed}){
  const {paths}=scenarios[k];
  const test=prepare(w,k),first=verify(test,paths);
  verify(prepare(w,k,0xb4a53),paths);test.reset();
  const {f,lane,digests,refs}=test;
  const raw=[],counts={},{target,goal,coarse,eligible}=clockPlan(clock);
  const row={id:k,seed:f.seed,orderSeed,first,counts,target,goal,raw,units:f.units,reference:digests,
    inputBytes:f.b.length,outputBytes:refs[0].byteLength,scalarCrossings:paths.includes('S')?f.n:null,
    absent:k===63?0:refs[0].filter((v,i)=>i%3===2&&!v).length};
  if(!eligible)return {...row,quality:'correctness-only'};
  const env=monitor(clock),expected=new Map();
  function run(p,phase,reps,block=-1,position=-1){
    let h=1;const fn=lane[p],start=now();
    for(let r=0;r<reps;r++)h=Math.imul(h^fold(fn(r&1)),16777619);
    const ms=now()-start;
    if(!expected.has(reps)){
      let d=1;for(let i=0;i<reps;i++)d=Math.imul(d^digests[i&1],16777619);
      expected.set(reps,d);
    }
    raw.push({p,phase,reps,ms,units:reps*f.units,block,position,digest:h>>>0,precise:ms>=target});
    check(h===expected.get(reps),p+' timed digest '+phase+' reps '+reps+' expected '+(expected.get(reps)>>>0)+' got '+(h>>>0));
    return ms;
  }
  for(const p of paths){
    const start=now();
    for(let count=1;count<=1048576;count*=2){
      counts[p]=count;
      const ms=run(p,'calibration',count);
      if(coarse&&ms>=100){
        const next=Math.max(1,Math.min(1048576,Math.round(count*goal/ms)));
        if(next!==count)run(p,'calibration',next);
        counts[p]=next;
        break;
      }
      if(ms>=goal||ms*2>250||now()-start>=1000)break;
    }
  }
  for(let i=0;i<4;i++)for(const p of paths)run(p,'warmup',counts[p]);
  if(counts.E){
    const matched=Math.min(counts.J,counts.E);
    run('J','sensitivity',matched);run('E','sensitivity',matched);
  }
  const rows=order(paths,orderSeed);
  env.sample();
  rows.forEach((sequence,block)=>{
    [...sequence].forEach((p,j)=>run(p,'measure',counts[p],block,j));
    env.sample();
  });
  row.environment=env.finish();
  row.summary=summarize(raw,paths);
  row.quality=row.environment.flags.length?'environment-review':row.summary.standing;
  return row;
}
let serviceCase=null;
export function stageService(w,{id,seed}){
  serviceCase=prepare(w,id,seed);
  return {inputBytes:serviceCase.f.b.length};
}
export function service(w,{id,p}){
  const test=serviceCase;
  check(test?.f.k===id,'service fixture');
  serviceCase=null;
  const start=now(),out=test.lane[p](0),computeMs=now()-start;
  const digest=fold(out);
  check(digest===test.digests[0],'service digest');
  return {computeMs,digest,bytes:out.byteLength};
}
export function endurance(w,id){
  const mix=id===66?[21,23,24,33]:[26,27,28,36];
  const sequence=id===66?'JBBJ':'BJJB',windows=[];
  for(const p of sequence){
    const list=mix.map((k,j)=>prepare(w,k,0,j+1));
    for(const t of list){t.reset();verify(t,[p])}
    const start=now(),intervals=[];
    let total=0;
    while(now()-start<15000){
      const t0=now();let count=0,h=0;
      do{
        for(const [j,t] of list.entries()){
          if(p==='B')w.select_bank(j+1);
          const d=fold(t.lane[p](0));
          check(d===t.digests[0],'endurance digest');
          h=Math.imul(h^d,16777619);
        }
        count++;
      }while(now()-t0<500);
      intervals.push({count,ms:now()-t0,digest:h>>>0,linearBytes:w.memory.buffer.byteLength});total+=count;
    }
    windows.push({p,total,ms:now()-start,intervals});
  }
  w.select_bank(0);return {id,mix,windows,quality:'descriptive'};
}
// Preflight is separate from the measured browser worker.
export function preflight(w,k){
  const result=[];
  for(const salt of [0,0xb4a53]){
    const t=prepare(w,k,salt);
    verify(t,scenarios[k].paths);
    result.push({seed:t.f.seed,reference:t.digests,words:t.refs[0].length});
  }
  return result;
}
