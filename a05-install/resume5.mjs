import {base,initial,prefix,key,check,read,write,save,digest,hash} from './audit.mjs'
import {revision,integrity,assets} from './standalone5.mjs'
import {journal} from './journal.mjs'
const text=document.querySelector('p'),out=document.querySelector('output')
const result={schema:'A05-standalone-5',revision,id:crypto.randomUUID(),at:Date.now(),ua:navigator.userAgent,online:navigator.onLine,app:navigator.standalone===true||matchMedia('(display-mode: standalone)').matches,workerStart:performance.getEntriesByType('navigation')[0]?.workerStart}
async function fingerprints(){
 const keys=await new Promise((resolve,reject)=>{
  const req=indexedDB.open(key)
  req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{
   const db=req.result
   try{
    const list=db.transaction('runs').objectStore('runs').getAllKeys(IDBKeyRange.bound('marker:','marker;'))
    list.onsuccess=()=>resolve(list.result)
    list.onerror=()=>reject(list.error)
   }catch(e){reject(e)}finally{db.close()}
  }
 })
 const db=await journal(key),valid=[]
 try{
  for(const k of keys){
   if(!/^marker:[a-f0-9]{64}:0$/.test(k))continue
   const obj=JSON.parse(await db.read(k))
   if(obj?.app&&obj.revision===initial&&await hash(obj)===k.split(':')[1])valid.push(k.split(':')[1])
  }
 }finally{await db.close()}
 return valid
}
async function run(){
 check(result.app,'Open the original Home Screen icon')
 result.controller=navigator.serviceWorker.controller?.scriptURL
 check(result.controller===base+'sw.js','Unexpected worker')
 const names=result.keys=(await caches.keys()).filter(n=>n.startsWith(prefix))
 check(names.includes(prefix+revision),'Current cache missing')
 const c=await caches.open(prefix+revision)
 result.before=await (await c.match(base+'transition'))?.json()
 check(result.before?.previous?.length&&result.before.next===revision,'Missing first installation')
 result.marker=await read('marker')
 check(result.marker?.app&&result.marker.revision===initial,'Original data missing')
 result.fingerprints=await fingerprints()
 check(result.fingerprints.includes(await hash(result.marker)),'Saved marker changed')
 for(const f of [...assets,'standalone5.mjs','sw.js']){
  const r=await c.match(base+f)
  check(r?.ok,'Missing '+f)
  if(integrity[f])check('sha256-'+btoa(String.fromCharCode(...await digest(await r.arrayBuffer())))===integrity[f],'Changed '+f)
 }
 result.cached=assets.length+2
 const w=(await WebAssembly.instantiate(await (await fetch("./compute/cfl/bridge.wasm")).arrayBuffer(),{})).instance.exports
 const v=new DataView(w.memory.buffer)
 v.setUint32(w.in_ptr(),8,true)
 result.vector=[w.batch(1,0,1),v.getUint32(w.out_ptr(),true),v.getUint32(w.out_ptr()+4,true)]
 check(result.vector.join()==='1,25,1','WASM mismatch')
 try{await fetch('./client.html?probe='+result.id,{cache:'no-store',signal:AbortSignal.timeout(4500)});result.reachable=true}catch{result.reachable=false}
 const receipt='retirement-'+revision
 result.priorCleanup=await read(receipt)
 result.removals=[]
 const owned=[prefix+initial,prefix+'2ffb6ff936f69c8934d98c6daadac1e0fad49f32af2abbcbe1fd4969ece9de4e',prefix+'1aa90e630b378c153fc7229ba0a6ab0ab228008fb0055ef9541351a465692133']
 for(const n of names)if(owned.includes(n)&&result.before.previous.includes(n)){
  const attempt={name:n}
  result.removals.push(attempt)
  try{attempt.deleted=await caches.delete(n)}catch(e){attempt.error=String(e)}
 }
 result.remaining=(await caches.keys()).filter(n=>n.startsWith(prefix))
 if(result.online&&result.reachable)await write(receipt,{id:result.id,at:result.at,revision,online:result.online,removals:result.removals,remaining:result.remaining})
 check(result.remaining.length===1&&result.remaining[0]===prefix+revision,'Cache cleanup incomplete')
 if(result.online||result.reachable){text.textContent='Update ready. Turn on airplane mode, disable Wi-Fi, close and reopen this app.';return}
 result.status=result.workerStart>0&&result.priorCleanup?.online&&result.priorCleanup.revision===revision&&result.priorCleanup.remaining.length===1&&result.priorCleanup.remaining[0]===prefix+revision&&!result.removals.length?'OFFLINE_UPDATE_OBSERVED':'REVIEW'
 text.textContent='Offline update checked. Save the report.'
 await save(result)
}
let timer
Promise.race([run(),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Check timed out')),45000))]).catch(e=>{result.status='HOLD';result.error=String(e);text.textContent=String(e);return save(result)}).finally(()=>clearTimeout(timer))
