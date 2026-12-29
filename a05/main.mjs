import {prepare,execute} from './controller.mjs'
import {revision,build,assets,integrity} from './assets.mjs'
import {journal} from './journal.mjs'
const button=document.querySelector('#run'),progress=document.querySelector('progress'),out=document.querySelector('output')
const base=new URL('./',location.href).href
let link,filename
const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('')
function save(){
 const a=document.createElement('a')
 a.href=link;a.download=filename;document.body.append(a);a.click();a.remove()
}
async function check(fn){
 let timer
 try{return await Promise.race([fn(),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('timeout')),25000))])}
 catch(e){return {ok:false,error:String(e)}}finally{clearTimeout(timer)}
}
async function platform(){
 const info={started:new Date().toISOString(),url:base,browser:navigator.userAgent,standalone:navigator.standalone===true||matchMedia('(display-mode: standalone)').matches,online:navigator.onLine,secure:isSecureContext,isolated:crossOriginIsolated,locks:!!navigator.locks,manual:['offline cold launch','home screen installation','update and recovery','background and resume']}
 info.cache=await check(async()=>{
  const r=await navigator.serviceWorker.ready
  const active=r.active?.scriptURL,controlled=navigator.serviceWorker.controller?.scriptURL
  const name='cbl-sdk-'+encodeURIComponent(base)+'-'+revision
  if(!(await caches.keys()).includes(name))throw Error('Missing generation')
  const c=await caches.open(name),bad=[]
  for(const f of [...assets,'assets.mjs','sw.js']){
   const response=await c.match(base+f)
   if(!response?.ok){bad.push(f);continue}
   if(integrity[f]&&'sha256-'+btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',await response.arrayBuffer()))))!==integrity[f])bad.push(f)
  }
  return {ok:!bad.length&&r.scope===base&&active===base+'sw.js'&&controlled===active,scope:r.scope,active,controlled,bad,expected:assets.length+2,hashed:assets.length}
 })
 info.storage=await check(async()=>{
  const name='a05-mobile-'+revision,key=crypto.randomUUID()
  let db=await journal(name)
  try{await db.write(key,key)}finally{await db.close()}
  db=await journal(name)
  try{const ok=(await db.read(key))===key;await db.write(key,undefined);return {ok,reopened:true}}finally{await db.close()}
 })
 info.wasm=await check(async()=>{
  const res=await fetch('./compute/cfl/bridge.wasm'),b=await res.arrayBuffer(),sha256=await hash(b)
  if(sha256!==build.wasmSha256)throw Error('WASM digest mismatch')
  const w=(await WebAssembly.instantiate(b,{})).instance.exports,v=new DataView(w.memory.buffer)
  v.setUint32(w.in_ptr(),8,true)
  const vector=[w.batch(1,0,1),v.getUint32(w.out_ptr(),true),v.getUint32(w.out_ptr()+4,true)]
  return {ok:vector.join()==='1,25,1'&&b.byteLength===24015,vector,sha256,bytes:b.byteLength,mime:res.headers.get('content-type')}
 })
 return info
}
function show(message,n){out.textContent=message;progress.hidden=false;progress.value=n;button.textContent='Running · '+n+' / 68'}
button.onclick=async()=>{
 if(link)return save()
 button.disabled=true
 let lock,report,info
 try{
  button.textContent='Checking device…'
  try{lock=await navigator.wakeLock?.request('screen')}catch{}
  info=await platform()
  ;({report}=await execute(show))
 }catch(e){report={status:'HOLD',error:String(e),revision,build,runId:Date.now()}}
 finally{try{await lock?.release()}catch{}}
 try{
  report.mobile={...info,screenLock:!!lock,finished:new Date().toISOString(),status:report.status==='PASS'&&info?.cache.ok&&info.storage.ok&&info.wasm.ok?'PASS':'REVIEW'}
  const payload=JSON.stringify(report)
  const sha256=await hash(new TextEncoder().encode(payload))
  filename='PWAsome_A05_'+report.mobile.status+'_'+report.runId+'.json'
  link=URL.createObjectURL(new Blob([JSON.stringify({sha256,payload:report})],{type:'application/json'}))
  progress.hidden=true;button.textContent='Save JSON again'
  out.textContent='Finished · '+report.mobile.status+'. If the download did not start, tap Save JSON again.'
  save()
 }catch(e){out.textContent=String(e);button.textContent='Retry'}
 finally{button.disabled=false}
}
prepare().then(resume=>{button.textContent=resume?'Resume tests':'Run tests';button.disabled=false}).catch(e=>{out.textContent=String(e);button.textContent='Run tests';button.disabled=false})
