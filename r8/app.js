import {prepare,tick} from './engine.js';
import {connect,trace} from './cache.js';
import {lanes,reverse,version,inspect,requireOK as ok,schedule,engines,nextCount,summarize,validate} from './protocol.mjs';
const $=id=>document.getElementById(id);
const now=()=>performance.now();
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const timer=()=>new Promise(resolve=>setTimeout(()=>resolve(now()),0));
const hex=a=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,'0')).join('');
const id=()=>hex(crypto.getRandomValues(new Uint8Array(12)));
let report,worker,hidden,running;
const status=text=>$('status').textContent=text;
const visible=()=>ok(!hidden&&!document.hidden,'Page hidden during run');
document.addEventListener('visibilitychange',()=>{if(document.hidden)hidden=true});
function rpc(request){
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Worker timeout')),15000);
    worker.onmessage=e=>{clearTimeout(timeout);resolve(e.data)};
    worker.onerror=e=>{clearTimeout(timeout);reject(Error(e.message||'Worker error'))};
    if(request)worker.postMessage(request);
  });
}
async function delivery(d){
  await connect();
  const raw=await (await fetch('audit.json',{cache:'no-store'})).arrayBuffer();
  ok(hex(await crypto.subtle.digest('SHA-256',raw))===d.manifest.assets['audit.json'].sha256,'Fixture hash');
  const cases=JSON.parse(new TextDecoder().decode(raw));
  const x=Uint8Array.from(atob(cases.find(c=>c.id==='shuffled-256-valid').payload),c=>c.charCodeAt(0));
  x[x.length-5]^=1;
  let crc=-1;
  for(const b of x.subarray(0,-4)){
    crc^=b;
    for(let j=0;j<8;j++)crc=crc>>>1^((crc&1)?0x82f63b78:0);
  }
  new DataView(x.buffer).setUint32(x.length-4,~crc,true);
  cases.push({id:'inner-crc',valid:false,payload:btoa(String.fromCharCode(...x))});
  window.r8Fixtures=cases;
  for(const build of reverse(lanes,d.order)){
    const pair=id(),lane=['js','hybrid'].includes(build)?build:'wasm';
    try{
      for(const mode of ['fresh','repeat']){
        visible();status('Checking '+build+' · '+mode);
        await trace('begin',pair,mode);
        const player=$('player');
        const t=await new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>end({error:'Replay timeout'}),45000);
          function end(data){
            clearTimeout(timeout);
            removeEventListener('message',receive);
            if(data.error)reject(Error(data.error));else resolve(data.result);
          }
          function receive(e){if(e.origin===location.origin&&e.source===player.contentWindow)end(e.data)}
          addEventListener('message',receive);
          player.src='trial/'+lane+'/board.html?'+new URLSearchParams({build,mode,id:pair,n:255,profile:'wifi'});
        });
        ok(t.pair===pair);
        Object.assign(t,{mode,build,profile:0,cache:await trace('finish',pair,mode)});
        t.gzip=inspect(t,d.manifest);
        d.trials.push(t);
        $('progress').value++;
      }
    }finally{await trace('clean',pair,'repeat')}
  }
  $('player').removeAttribute('src');
}
async function measure(d){
  const batch=await prepare();
  const start=now();
  worker=new Worker('worker.js',{type:'module'});
  const ready=await rpc();
  d.setupMs=now()-start;
  ok(ready.version===version,'Compute worker mismatch');
  d.workerVersion=ready.version;d.workerTick=ready.tick;
  function job(key,count){
    const mode=key.startsWith('js')?'js':'wasm';
    return key.endsWith('Worker')?rpc({mode,count}):batch(mode,count);
  }
  status('Checking timer and message overhead');
  const delays=[];
  for(let i=0;i<12;i++){
    const begin=now();
    delays.push(await timer()-begin);
  }
  for(const delay of delays){
    const sent=now();ok(await rpc({})==='pong');
    const ping=now()-sent;
    const a=now();let v=0;
    const noop=x=>x;
    for(let j=0;j<1024;j++)v+=noop(j);
    const ms=now()-a;ok(v===523776);
    d.controls.push({timer:delay,ping,noop:ms});
  }
  for(const key of reverse(engines,d.order)){
    const a=d.calibration[key]=[];
    await job(key,2);
    let count;
    while((count=nextCount(a,key.endsWith('Worker')?d.workerTick:d.tick))){
      visible();await frame();a.push(await job(key,count));
    }
    await frame();a.push(await job(key,a.at(-1).count));
  }
  $('tap').hidden=!d.guided;
  $('tap').onpointerdown=e=>{d.taps.push({block:d.blocks.length,delay:Math.max(0,now()-e.timeStamp)});$('tap').textContent='Tap again · '+d.taps.length};
  let active=true;
  function record(t){if(active){d.frames.push(t);requestAnimationFrame(record)}}
  requestAnimationFrame(record);
  try{
    for(const spec of schedule(d.order)){
      const {engine,count,pace}=spec,samples=[];
      if(d.guided)$('tap').textContent='Tap · block '+(d.blocks.length+1);
      d.blocks.push({spec,samples});
      status(engine+' · '+count+' buffers · '+pace+' · '+d.blocks.length+'/19');
      await frame();
      for(let i=0;i<12;i++){
        visible();
        const start=now(),pending=pace==='timer'?timer():null;
        const {ms,digest}=await job(engine,count);
        const reply=now(),fired=pending?await pending:null,end=pending?now():reply;
        samples.push({start,reply,fired,end,ms,digest,bytes:count*16384});
        ok(ms<=250,'Batch exceeded 250 ms');
        if(!pending)await frame();
      }
      $('progress').value++;
    }
    await frame();
  }finally{active=false;$('tap').hidden=true}
}
$('run').onclick=async()=>{
  hidden=false;running=true;
  for(const key of ['run','order','guided','save'])$(key).disabled=true;
  $('progress').value=0;$('results').replaceChildren();
  const d=report={schema:8,version,id:id(),order:$('order').value,guided:$('guided').checked,
    started:new Date().toISOString(),agent:navigator.userAgent,platform:navigator.platform,
    trials:[],blocks:[],frames:[],taps:[],controls:[],calibration:{},status:'HOLD'};
  let lock;
  try{
    try{lock=await navigator.wakeLock.request('screen')}catch{}
    d.tick=tick();
    d.manifest=await (await fetch('manifest.json',{cache:'no-store'})).json();
    ok(d.manifest.release===version,'Refresh for current release');
    await delivery(d);visible();await measure(d);visible();
    d.summary=summarize(d,d.manifest);d.status='PASS';validate(d,d.manifest);
    const rows=d.summary.results;
    for(const r of rows.filter((_,i)=>![0,9,18].includes(i))){
      const tr=$('results').insertRow();
      for(const value of [r.engine+' '+r.count,r.pace,r.compute?.toFixed(1)??'—',r.paced?.toFixed(1)??'—',r.quality])
        tr.insertCell().textContent=value;
    }
    status('PASS · '+rows.filter(r=>r.quality!=='measured').length+' of 19 blocks flagged. Save your report.');
  }catch(e){d.status='HOLD';d.error=String(e);status('HOLD · '+d.error)}
  finally{
    running=false;worker?.terminate();lock?.release();
    d.finished=new Date().toISOString();
    for(const key of ['run','order','guided','save'])$(key).disabled=false;
  }
};
$('save').onclick=()=>{
  if(running||!report)return;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}));
  a.download='FirstMove-R81-'+report.order+'-'+report.status+'-'+report.id+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
$('run').disabled=false;
status('Ready · Keep this page visible');
