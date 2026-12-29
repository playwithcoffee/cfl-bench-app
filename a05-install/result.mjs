import {base,check,read,verify,save,digest} from './audit.mjs'
import {revision,integrity,assets} from './generation2.mjs'
const text=document.querySelector('p'),out=document.querySelector('output')
const result={schema:'A05-update-2',revision,id:crypto.randomUUID(),at:Date.now(),ua:navigator.userAgent,online:navigator.onLine,app:navigator.standalone===true||matchMedia('(display-mode: standalone)').matches,workerStart:performance.getEntriesByType('navigation')[0]?.workerStart}
async function run(){
 const before=result.before=await read('upgrade-start')
 check(before?.next===revision,'Preparation record missing')
 result.after=await verify(before)
 result.ready=await read('upgrade-ready')
 check(result.ready?.id===before.id&&result.ready.waiting,'Update check incomplete. Return to the Chrome update tab.')
 const c=await caches.open(result.after.keys[0])
 for(const f of [...assets,'generation2.mjs','sw2.js']){
  const r=await c.match(base+f)
  check(r?.ok,'Missing '+f)
  if(integrity[f])check('sha256-'+btoa(String.fromCharCode(...await digest(await r.arrayBuffer())))===integrity[f],'Changed '+f)
 }
 result.cached=assets.length+2
 const w=(await WebAssembly.instantiateStreaming(fetch('./compute/cfl/bridge.wasm'),{})).instance.exports
 const v=new DataView(w.memory.buffer)
 v.setUint32(w.in_ptr(),8,true)
 result.vector=[w.batch(1,0,1),v.getUint32(w.out_ptr(),true),v.getUint32(w.out_ptr()+4,true)]
 check(result.vector.join()==='1,25,1','WASM mismatch')
 result.controller=navigator.serviceWorker.controller?.scriptURL
 check(result.controller===base+'sw2.js','Wrong service worker')
 try{await fetch('./client.html?probe='+result.id,{cache:'no-store',signal:AbortSignal.timeout(4000)});result.reachable=true}catch{result.reachable=false}
 if(result.online||result.reachable){text.textContent='Update installed. Turn on airplane mode, turn Wi-Fi off, swipe this app away and reopen its icon.';return}
 result.status=result.app&&result.workerStart>0?'OFFLINE_UPDATE_OBSERVED':'REVIEW'
 text.textContent='Update 2 · '+(result.status==='REVIEW'?'Review needed':'Saved data verified offline')
 out.textContent='Save the JSON before reconnecting.'
 await save(result)
}
run().catch(e=>{result.status='HOLD';result.error=String(e);text.textContent=String(e);return save(result)})
