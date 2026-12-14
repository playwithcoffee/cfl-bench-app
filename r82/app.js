import {tick} from '../r8/engine.js';
import {connect,trace} from './cache.js';
import {lanes,reverse,inspect,requireOK as ok} from '../r8/protocol.mjs';
const $=id=>document.getElementById(id);
const now=()=>performance.now();
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const timer=()=>new Promise(resolve=>setTimeout(()=>resolve(now()),0));
const hex=a=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,'0')).join('');
const id=()=>hex(crypto.getRandomValues(new Uint8Array(12)));
let report,hidden,running;
const status=text=>$('status').textContent=text;
const visible=()=>ok(!hidden&&!document.hidden,'Page hidden during run');
document.addEventListener('visibilitychange',()=>{if(document.hidden)hidden=true});
function rpc(worker,request,transfer=[]){
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Worker timeout')),15000);
    worker.onmessage=e=>{clearTimeout(timeout);resolve(e.data)};
    worker.onerror=e=>{clearTimeout(timeout);reject(Error(e.message||'Worker error'))};
    if(request)worker.postMessage(request,transfer);
  });
}
async function delivery(d){
  await connect();
  const raw=await (await fetch('../r8/audit.json',{cache:'no-store'})).arrayBuffer();
  ok(hex(await crypto.subtle.digest('SHA-256',raw))===d.base.assets['audit.json'].sha256,'Fixture hash');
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
          player.src='../r8/trial/'+lane+'/board.html?'+new URLSearchParams({build,mode,id:pair,n:255,profile:'wifi'});
        });
        ok(t.pair===pair);
        Object.assign(t,{mode,build,profile:0,cache:await trace('finish',pair,mode)});
        t.gzip=inspect(t,d.base);
        d.trials.push(t);
        $('progress').value++;
      }
    }finally{await trace('clean',pair,'repeat')}
  }
  $('player').removeAttribute('src');
}
import {version,job,engine,split,data,oracle} from './kernels.mjs';
import {grid,available,refine,targets,workers,modes,routes,summary} from './report.mjs';
const pool={};
function sample(fn,count){
  let digest=0;
  const t=now();
  for(let i=0;i<count;i++)digest=(digest+fn())>>>0;
  return {ms:now()-t,count,digest};
}
async function sweep(d,api){
  for(const {op,size} of grid(d.order)){
    status(op+' · '+size+' bytes · '+(d.cells.length+1)+'/72');
    visible();await frame();
    const chunks=split(data(op,size)),keys=reverse(available(size),d.order);
    const fn={},counts={},rows=[],expected=oracle(op,size);
    d.cells.push({op,size,rows});
    for(const k of keys){
      fn[k]=job(op,chunks,k,api);
      ok(fn[k]() === (k==='copy'?expected.copy:expected.value),'Parity '+op);
      let n=1;
      for(let j=0;j<10;j++){
        const {ms}=sample(fn[k],n);
        if(ms>=4||n===1048576){
          n=Math.max(1,Math.min(1048576,Math.round(n*Math.max(10,50*d.tick)/Math.max(ms,.01))));
          break;
        }
        n=Math.min(1048576,n*4);
      }
      sample(fn[k],n);counts[k]=n;
      await frame();visible();
    }
    for(let i=0;i<9;i++){
      const row={};
      for(let j=0;j<keys.length;j++){
        const k=keys[(i+j)%keys.length];
        row[k]=sample(fn[k],counts[k]);
        visible();await frame();
      }
      rows.push(row);
      if(i===4&&!refine(rows))break;
    }
    $('progress').value++;
  }
}
async function send(kind,action,x){
  const start=now(),transfer=action==='transfer';
  const pending=rpc(pool[kind],{kind,action,x},transfer?[x.buffer]:[]);
  if(transfer)ok(x.byteLength===0,'Transfer failed');
  const r=await pending;
  ok(!r.error,r.error);
  return {...r,wall:now()-start};
}
async function transport(d){
  status('Worker messages · clone, transfer and retained input');
  for(const kind of reverse(workers,d.order))for(const size of reverse(targets,d.order)){
    let x=data('CRC32C',size);
    ok((await send(kind,'keep',x)).stored===size);
    const list=reverse(modes,d.order).map(mode=>({mode,size,kind,samples:[]}));
    for(let i=0;i<10;i++)for(let j=0;j<3;j++){
      const r=list[(i+j)%3];
      visible();
      const {ms,value,wall,x:returned}=await send(kind,r.mode,r.mode==='retained'?undefined:x);
      if(r.mode==='transfer'){ok(returned?.length===size);x=returned}
      if(i)r.samples.push({ms,value,wall,returned:returned?.length??0});
    }
    d.transport.push(...list);
  }
}
async function memory(d){
  status('Allocation · reuse · four-slot pool');
  for(const size of reverse([4096,65536,1048576],d.order)){
    const list=reverse([0,1,4],d.order).map(slots=>{
      const t=now(),buffers=Array.from({length:slots},()=>new Uint8Array(size));
      return {buffers,row:{size,slots,setup:now()-t,allocated:slots?0:4194304,retained:size*slots,samples:[]}};
    });
    for(let i=0;i<7;i++)for(let j=0;j<3;j++){
      await frame();visible();
      const {buffers,row}=list[(i+j)%3];
      let digest=0;
      const t=now();
      for(let k=0;k<4194304/size;k++){
        const a=row.slots?buffers[k%row.slots]:new Uint8Array(size);
        a.fill(k&255);
        digest+=a[size-1];
      }
      row.samples.push({ms:now()-t,digest});
    }
    d.memory.push(...list.map(x=>x.row));
  }
}
async function stress(d,api){
  const x=data('CRC32C',16384),expected=oracle('CRC32C',16384).value;
  for(const route of reverse(routes,d.order)){
    const [kind,background]=route.split(' ');
    const fn=job('CRC32C',[x],kind,api);
    if(background)await send(kind,'keep',x);
    const r={route,windows:[],frames:[],taps:[]};
    d.loads.push(r);
    const tap=$('tap');
    tap.hidden=!d.guided;
    tap.textContent='Tap here · '+route;
    tap.onpointerdown=e=>{
      const at=now(),t={delay:Math.max(0,at-e.timeStamp),frame:null};
      r.taps.push(t);
      tap.textContent='Keep tapping · '+r.taps.length;
      requestAnimationFrame(()=>t.frame=now()-at);
    };
    let active=true,last=await frame();
    function record(t){if(active){r.frames.push(t-last);last=t;requestAnimationFrame(record)}}
    requestAnimationFrame(record);
    try{
      const seconds=d.guided?6:8;
      for(let sec=0;sec<seconds;sec++){
        status(route+' · '+(seconds-sec)+' s left');
        const start=now();
        let calls=0,digest=0;
        while(now()-start<1000){
          visible();
          const t=now();
          do{
            const value=background?(await send(kind,'retained')).value:fn();
            ok(value===expected,'Stress mismatch');
            digest=(digest+value)>>>0;calls++;
          }while(now()-t<8);
          if(!background)await timer();
        }
        r.windows.push({calls,digest,bytes:calls*x.length,ms:now()-start});
      }
    }finally{active=false;tap.hidden=true;tap.onpointerdown=null}
    await frame();await frame();$('progress').value++;
  }
}
function render(s){
  const rows=s.cells.filter(x=>x.verdict.special==='Wasm');
  const missing=s.loads.filter(r=>!r.taps).length;
  status(report.guided?'PASS · '+(missing?missing+' paths without taps':'All paths sampled'):
    'PASS · '+s.cells.length+' comparisons · '+s.crossings.length+' candidate transitions');
  $('note').textContent=report.guided?'Tap counts and frame gaps are recorded separately.':
    'Wasm led specialized JS in '+rows.length+' comparisons. See JSON for spread and uncertainty.';
  for(const r of s.loads){
    const tr=$('results').insertRow();
    for(const v of [r.route,(r.rate.reduce((a,b)=>a+b)/r.rate.length).toFixed(1),Math.round(100*r.drift)+'%',r.taps])
      tr.insertCell().textContent=v;
  }
}
$('run').onclick=async()=>{
  hidden=false;running=true;
  for(const k of ['order','guided','run','save'])$(k).disabled=true;
  $('results').replaceChildren();$('note').textContent='';
  const d=report={version,order:$('order').value,guided:$('guided').checked,id:id(),status:'HOLD',
    agent:navigator.userAgent,started:new Date().toISOString(),setup:{},workerVersions:{},trials:[],cells:[],transport:[],memory:[],loads:[]};
  $('progress').max=d.guided?14:86;$('progress').value=0;
  let lock;
  try{
    try{lock=await navigator.wakeLock.request('screen')}catch{}
    d.tick=tick();
    const json=async path=>(await fetch(path,{cache:'no-store'})).json();
    d.base=await json('../r8/manifest.json');d.manifest=await json('manifest.json');
    ok(d.base.release==='R8.1-1'&&d.manifest.version===version);
    await delivery(d);
    const api=await engine();
    for(const kind of reverse(workers,d.order)){
      const t=now();
      pool[kind]=new Worker('worker.js',{type:'module'});
      const ready=await send(kind,'init');
      ok(ready.kind===kind&&ready.version===version);
      d.setup[kind]=now()-t;d.workerVersions[kind]=ready.version;
    }
    if(!d.guided){await sweep(d,api);await transport(d);await memory(d)}
    await stress(d,api);visible();
    d.summary=summary(d,d.base,d.manifest);render(d.summary);d.status='PASS';
  }catch(e){d.error=String(e);status('HOLD · '+e)}
  finally{
    for(const w of Object.values(pool))w.terminate();
    lock?.release();d.finished=new Date().toISOString();running=false;
    for(const k of ['order','guided','run','save'])$(k).disabled=false;
  }
};
$('save').onclick=()=>{
  if(running||!report)return;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}));
  a.download='FirstMove-R82-'+report.order+'-'+report.status+'-'+report.id+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
$('run').disabled=false;
status('Ready · Keep this page visible');
