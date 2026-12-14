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
import {makeCRC,moduleFor,decode,bytes,other,add,version} from './candidates.mjs';
import {summary,crcPaths,actors,routes,crc,specs} from './report.mjs';
import vectors from './vectors.mjs';
import {tryDecodeUleb128,crc32cAppend} from '../r82/foundation.js';
import {createEngine} from '../r8/workload.js';
const pool={};
async function setup(d){
  status('Verifying algorithms');
  const api={legacy:await createEngine()};
  d.init={};d.compile={};
  for(const bits of reverse([0,4,8],d.order)){
    const wasm=api['w'+bits]=await moduleFor(bits);
    d.compile[bits]=wasm.ms;
    const js=api['js'+bits]=makeCRC(bits);
    for(const k of ['js'+bits,'w'+bits]){
      const samples=d.init[k]=[],keep=[];
      for(let i=0;i<7;i++){
        const start=now();
        for(let j=0;j<128;j++){
          if(k.startsWith('w'))wasm.w.init();else keep.push(makeCRC(bits));
        }
        samples.push(now()-start);
      }
      if(keep.length)ok(keep.every(fn=>fn(Uint8Array.of(0))===0x527d5351));
    }
    const x=new TextEncoder().encode('123456789');
    for(const fn of [js,wasm.run]){
      ok(fn(x)===0xe3069283&&fn(new Uint8Array())===0,'CRC vector');
      const p=fn(x.slice(0,4)),rest=x.slice(4);
      ok((fn===js&&!bits?crc32cAppend(p,rest):fn(rest,p))===0xe3069283,'Append');
    }
    let refused=false;
    try{wasm.w.crc(1048577,0)}catch{refused=true}
    ok(refused,'Capacity bound');
    if(bits===8)ok(js(bytes('crc',16384))===crc&&wasm.run(bytes('crc',16384))===crc);
  }
  for(const [a,value] of vectors.uleb){
    const x=Uint8Array.of(0,...a);
    for(const fn of [decode,tryDecodeUleb128]){
      const r=fn(x,1);
      ok(value===null?r===undefined:r?.value===BigInt(value)&&r.nextOffset===x.length,'ULEB vector');
    }
  }
  for(const v of [-1,1.5,1,NaN])ok(decode(Uint8Array.of(1),v)===undefined);
  for(let a=0;a<256;a++)for(let b=0;b<256;b++)ok(add(a,b)===(a+b>255?255:a+b));
  ok(add(255n,1n)===255n&&add(-1n,1n)===undefined&&add(256,0)===undefined);
  d.validated=vectors.uleb.length;
  for(const kind of reverse(actors,d.order)){
    const start=now(),w=pool[kind]=new Worker('worker.js',{type:'module'});
    const result=await rpc(w,{kind,action:'init'});
    ok(result.kind===kind&&result.value===crc&&result.version===version,result.error||'Worker mismatch');
    d.setup[kind]=now()-start;d.workerVersions[kind]=result.version;
  }
  return api;
}
function sample(fn,count){
  let digest=0;
  const start=now();
  for(let i=0;i<count;i++)digest=(digest+fn())>>>0;
  return {count,ms:now()-start,digest};
}
async function sweep(d,api){
  for(const {op,n,value} of reverse(specs,d.order)){
    visible();status(op.toUpperCase()+' · '+n+' bytes');
    const x=bytes(op,n),keys=reverse(op==='crc'?crcPaths:['generic','fast','wasm'],d.order);
    const f={},counts={},rows=[];
    d.cells.push({op,n,rows});
    for(const k of keys){
      if(op!=='crc')f[k]=other(op,x,k,api.legacy);
      else if(k==='resident'){
        api.w8.view.set(x);f[k]=()=>api.w8.w.crc(n,0)>>>0;
      }else f[k]=k.startsWith('js')?()=>api[k](x):()=>api[k].run(x);
      ok(f[k]()===value,'Incorrect '+k+' '+op+' '+n);
      let count=1;
      while(count<1048576){
        const {ms}=sample(f[k],count);
        if(ms>=4){
          count=Math.max(1,Math.min(1048576,Math.round(count*Math.max(10,50*d.tick)/ms)));break;
        }
        count*=4;
      }
      sample(f[k],count);counts[k]=count;await frame();
    }
    for(let i=0;i<7;i++){
      const row={};
      for(let j=0;j<keys.length;j++){
        visible();
        const k=keys[(i+j)%keys.length];
        row[k]=sample(f[k],counts[k]);await frame();
      }
      rows.push(row);
    }
    $('progress').value++;
  }
}
async function batch(kind,n){
  const t=now(),r=await rpc(pool[kind],{action:'batch',n});
  const wall=now()-t;
  ok(r.digest===(Math.imul(n,crc)>>>0),r.error||'Worker batch');
  return {...r,wall};
}
async function transports(d){
  status('Persistent workers · jobs per message');
  for(const kind of reverse(actors,d.order)){
    const group=reverse([1,4,16,64],d.order).map(n=>({kind,n,samples:[]}));
    for(let i=0;i<12;i++)for(let j=0;j<4;j++){
      visible();
      const row=group[(i+j)%4],result=await batch(kind,row.n);
      if(i)row.samples.push(result);
    }
    d.transport.push(...group);
  }
}
async function memory(d){
  status('Calibrating buffer reuse');
  for(const size of reverse([4096,65536,1048576],d.order)){
    const list=reverse([0,1,4],d.order).map(slots=>{
      const t=now(),buffers=Array.from({length:slots},()=>new Uint8Array(size));
      const row={size,slots,setup:now()-t,retained:slots*size,samples:[]};
      const run=()=>{
        let digest=0;
        for(let k=0;k<4194304/size;k++){
          const a=slots?buffers[k%slots]:new Uint8Array(size);
          a.fill(k&255);digest+=a[size-1];
        }
        return digest;
      };
      let n=1;
      while(n<(slots?32:4)&&sample(run,n).ms<6)n*=2;
      return {row,run,n};
    });
    for(let i=0;i<7;i++)for(let j=0;j<3;j++){
      visible();await frame();
      const {row,run,n}=list[(i+j)%3];row.samples.push(sample(run,n));
    }
    d.memory.push(...list.map(x=>x.row));
  }
}
async function stress(d,api){
  const x=bytes('crc',16384),expected=Math.imul(16,crc)>>>0;
  for(const route of reverse(routes,d.order)){
    const [kind,background]=route.split(' ');
    const fn=kind==='js8'?()=>api.js8(x):()=>api.w8.run(x);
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
            const value=background?(await batch(kind,16)).digest:sample(fn,16).digest;
            ok(value===expected,'Stress mismatch');
            digest=(digest+value)>>>0;calls+=16;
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
  const rows=s.cells.filter(x=>x.verdict==='Wasm');
  const missing=s.loads.filter(r=>!r.taps).length;
  status(report.guided?'PASS · '+(missing?missing+' paths without taps':'All paths sampled'):
    'PASS · '+s.cells.length+' comparisons · '+rows.length+' Wasm leads');
  $('note').textContent=report.guided?'Tap counts and frame gaps are recorded separately.':
    'Wasm led specialized JS in '+rows.length+' comparisons. See JSON for spread and uncertainty.';
  for(const c of s.cells){
    const tr=$("comparison").insertRow();
    const crcRow=c.op==="crc";
    for(const v of [c.op+" "+c.n,c.stats[crcRow?"js8":"fast"].median.toFixed(2),c.stats[crcRow?"w8":"wasm"].median.toFixed(2),c.verdict])tr.insertCell().textContent=v;
  }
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
  $("comparison").replaceChildren();
  const d=report={version,order:$('order').value,guided:$('guided').checked,id:id(),status:'HOLD',
    agent:navigator.userAgent,started:new Date().toISOString(),setup:{},workerVersions:{},trials:[],cells:[],transport:[],memory:[],loads:[]};
  $('progress').max=d.guided?14:31;$('progress').value=0;
  let lock;
  try{
    try{lock=await navigator.wakeLock.request('screen')}catch{}
    d.tick=tick();
    const json=async path=>(await fetch(path,{cache:'no-store'})).json();
    d.base=await json('../r8/manifest.json');d.manifest=await json('manifest.json');
    ok(d.base.release==='R8.1-1'&&d.manifest.version===version);
    await delivery(d);
    const api=await setup(d);
    if(!d.guided){await sweep(d,api);await transports(d);await memory(d)}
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
  a.download='FirstMove-R82B-'+report.order+'-'+report.status+'-'+report.id+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
$('run').disabled=false;
status('Ready · Keep this page visible');
