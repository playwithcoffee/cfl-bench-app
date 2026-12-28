import {study,service,stageService,endurance} from './campaign.mjs';
import {direct} from '../lab/subjects.mjs';
import {model,trace} from '../lab/model.mjs';
import {copyValue} from '../lab/ll12/message.mjs';
const now=()=>performance.now();
const check=(ok,why)=>{if(!ok)throw Error(why)};
const paths='JSBE';
let wasm,clock,ready=false;
function resolution(){
  let t=now(),start=t,zero=0,backwards=0;
  const ticks=[];
  for(let i=0;(i<50000||ticks.length<31)&&i<2000000&&t-start<250;i++){
    const n=now(),d=n-t;t=n;
    if(d>0)ticks.push(d);else if(d===0)zero++;else backwards++;
  }
  ticks.sort((a,b)=>a-b);
  return {positive:ticks.length,zero,backwards,min:ticks[0]??null,q:ticks[ticks.length>>1]??null,
          p90:ticks[Math.floor(.9*ticks.length)]??null};
}
async function init(){
  check(new Uint8Array(new Uint32Array([1]).buffer)[0]===1,'little endian required');
  clock=resolution();
  const start=now(),response=await fetch(new URL('../lab/compute/cfl/bridge.wasm',import.meta.url));
  check(response.ok,'wasm fetch');
  const module=await WebAssembly.compileStreaming(response);
  check(WebAssembly.Module.imports(module).length===0,'imports');
  const compiled=now();
  wasm=(await WebAssembly.instantiate(module,{})).exports;
  check(!wasm.batch(7,0,1)&&!wasm.batch(1,1024,1)&&!wasm.batch(1,0,1025),'bounds');
  const checks=[];
  const gateStart=now();
  for(let id=1;id<=30;id++)if(id!==7){
    const x=trace(id,256,0x916b1d),ref=model(id,x),pathsForId=lanes(id,x);
    for(const p of paths)exact(pathsForId[p](),ref,p+' gate '+id);
    checks.push({id,digest:fold(2166136261,ref)});
  }
  return {checks,clock,fetchCompileMs:compiled-start,instantiateAndProbeMs:gateStart-compiled,gateMs:now()-gateStart,memory:wasm.memory.buffer.byteLength};
}
function lanes(id,input){
  const n=input.length,rx=new Uint32Array(wasm.memory.buffer,wasm.in_ptr(),n),
    tx=new Uint32Array(wasm.memory.buffer,wasm.out_ptr(),2*n),
    js=new Uint32Array(2*n),host=new Uint32Array(2*n);
  rx.set(input);
  return {
    J:()=>direct(id,input,js),
    S:()=>{for(let i=0;i<n;i++)if(!wasm.batch(id,i,1))throw Error('scalar');return tx},
    B:()=>{if(!wasm.batch(id,0,n))throw Error('batch');return tx},
    E:()=>{rx.set(input);if(!wasm.batch(id,0,n))throw Error('end to end');host.set(tx);return host}
  };
}
function fold(h,a){
  for(let i=0;i<a.length;i++)h=Math.imul(h^a[i],16777619);
  return h>>>0;
}
function exact(a,b,p){
  const i=b.findIndex((x,i)=>x!==a[i]);
  check(i<0,p+' output '+i+' expected '+b[i]+' got '+a[i]);
}
function load(){
  const input=trace(23,1024,889),fn=lanes(23,input).E,start=now();
  let count=0,h=0;
  do{h=fold(h,fn());count++}while(now()-start<5000);
  return {count,h,elapsedMs:now()-start};
}
self.onmessage=async e=>{
  if(!ready){
    if(e.data!=='pwasome-worker-start-r1')return;
    ready=true;postMessage('pwasome-worker-ready-r1');return;
  }
  const command=copyValue(e.data);
  try{
    const data=command.op==='load'?load():command.op==='init'?await init():command.op==='stage'?stageService(wasm,command):command.op==='service'?service(wasm,command):command.id>=66?endurance(wasm,command.id):study(wasm,clock,command);
    const result=JSON.stringify(data);
    for(let i=0;i<result.length;i+=7000)postMessage(copyValue({part:result.slice(i,i+7000),last:i+7000>=result.length}));
  }catch(err){postMessage({error:String(err)})}
};
