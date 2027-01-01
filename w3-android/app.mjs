import {snapshotClient} from './client.mjs'
const button=document.querySelector('button'),link=document.querySelector('a'),status=document.querySelector('#status')
const root=new URL('./',location.href).href,sw=navigator.serviceWorker
const token=crypto.randomUUID(),start=Date.now(),standalone=matchMedia('(display-mode: standalone)').matches||!!navigator.standalone
const controlled=()=>sw?.controller?.scriptURL===root+'sw.js'
const initial=controlled()
const predecessor='5397efbde32bf91acdafedca2d0e82dde491f955dc8e9e30fb8f2e083194aa4b'
function bound(p,ms){
 let timer
 return Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('DEADLINE')),ms))]).finally(()=>clearTimeout(timer))
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function prepare(){
 if(!sw)throw Error('SERVICE_WORKER_UNAVAILABLE')
 if(!controlled())await sw.register('./sw.js',{scope:'./',updateViaCache:'none'})
 for(let i=0;i<240&&!controlled();i++)await wait(100)
 if(!controlled())throw Error('NO_CONTROLLER')
 return true
}
const ready=bound(prepare(),25000).catch(e=>String(e))
function open(){
 return new Promise((ok,fail)=>{
  const req=indexedDB.open('pwasome-w3-android-v1',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('receipts')
  req.onerror=()=>fail(req.error)
  req.onblocked=()=>fail(Error('BLOCKED'))
  req.onsuccess=()=>ok(req.result)
 })
}
async function record(write){
 const db=await open()
 try{
  return await new Promise((ok,fail)=>{
   const tx=db.transaction('receipts',write?'readwrite':'readonly',write?{durability:'strict'}:undefined)
   const store=tx.objectStore('receipts'),legacy=store.get('last'),read=store.get('last-02')
   let previous
   read.onsuccess=()=>{
    previous=read.result??null
    if(write)store.put({token,start,standalone,build:2},'last-02')
   }
   tx.onabort=()=>fail(tx.error||Error('ABORT'))
   tx.oncomplete=()=>ok({legacy:legacy.result??null,previous,durability:tx.durability??'unknown'})
  })
 }finally{db.close()}
}
async function run(){
 button.disabled=true
 status.textContent='Checking storage and offline files…'
 const result={schema:'pwasome-w3-2',build:2,token,start,standalone,initial,online:navigator.onLine,ua:navigator.userAgent,scope:root,hidden:document.hidden,tests:{}}
 document.addEventListener('visibilitychange',()=>{if(document.hidden)result.hidden=true})
 const test=async(name,fn,ms=12000)=>{
  const t=performance.now(),item=result.tests[name]={}
  try{item.value=await bound(fn(),ms);item.ok=true}
  catch(e){item.ok=false;item.error=String(e)}
  item.ms=Math.round(performance.now()-t)
 }
 const require=(v,msg)=>{if(!v)throw Error(msg)}
 let calls=0
 const fake=snapshotClient({getRegistration:async()=>({update(){calls++;return new Promise(()=>{})}})})
 const stall=test('syntheticStall',async()=>{
  const a=fake.check()
  require(a===fake.check(),'NOT_SHARED')
  const t=performance.now()
  try{await a;throw Error('UNEXPECTED_COMPLETION')}catch(e){
   require(e.message==='UPDATE_TIMEOUT'&&calls===1&&performance.now()-t>=7900,'TIMEOUT_CONTRACT')
   return {calls,outcome:e.message}
  }
 })
 const client=snapshotClient(sw)
 let gen
 const native=test('nativeUpdate',async()=>{
  require(await ready===true,'NO_CONTROL')
  return client.check()
 },35000)
 await Promise.all([
 test('indexedDB',async()=>{
   const prior=await record(true),again=await record(false)
   require(again.previous?.token===token,'REOPEN_MISMATCH')
   return {...prior,strict:prior.durability==='strict',reopened:true}
 }),
 test('localStorage',async()=>{
   const legacy=localStorage.getItem('pwasome:w3-android:last'),key='pwasome:w3-android:last-02',previous=localStorage.getItem(key)
   localStorage.setItem(key,token)
   require(localStorage.getItem(key)===token,'READBACK')
   return {legacy,previous}
 }),
 test('networkControl',async()=>{
   try{const r=await fetch('./sw.js?probe='+token,{cache:'no-store',signal:AbortSignal.timeout(4000)})
    return {reachable:r.ok,status:r.status}}
   catch(e){return {reachable:null,error:String(e)}}
 }),
 test('snapshot',async()=>{
   const state=await ready
   require(state===true,String(state))
   gen=await client.observe()
   require(gen.scope===root&&gen.precacheUrls.length===7,'WRONG_GENERATION')
   const keys=await caches.keys()
   require(keys.includes(gen.cacheName),'MISSING_CACHE')
   const records=[]
   for(const name of keys.filter(n=>n.startsWith(gen.cachePrefix))){
    const seal=await caches.match('./.pw-snapshot',{cacheName:name})
    const m=seal?await seal.json():null
    records.push({name,format:m?.format??null,id:m?.id,revision:m?.revision})
    if(name===gen.cacheName)result.lineage=m?.old
   }
   result.records=records
   require(records.every(x=>x.format===1),'UNSEALED')
   for(const url of gen.precacheUrls){
    const res=await fetch(url,{cache:'no-store'})
    require(res.ok&&res.headers.get('X-PWAsome-SW-Cache')===gen.cacheName,'BAD_ASSET '+url)
    if(url.endsWith('.wasm')){
     const w=(await WebAssembly.instantiate(await res.arrayBuffer(),{})).instance.exports
     const v=new DataView(w.memory.buffer);v.setUint32(w.in_ptr(),8,true)
     result.vector=[w.batch(1,0,1),v.getUint32(w.out_ptr(),true),v.getUint32(w.out_ptr()+4,true)]
     require(result.vector.join()==='1,25,1','WASM')
    }else await res.arrayBuffer()
   }
   require(result.vector,'NO_WASM')
   return gen
 },40000)])
 result.coreFinishedWhileStalled=!('ok' in result.tests.syntheticStall)
 status.textContent='Finishing the update checks…'
 await Promise.all([stall,native])
 await test('migration',async()=>{
  const {indexedDB,localStorage:local,snapshot}=result.tests
  require(snapshot.ok&&indexedDB.ok&&indexedDB.value.strict&&local.ok,'HEALTH')
  const {legacy,previous}=indexedDB.value
  const oldName=gen.cachePrefix+predecessor
  const old=result.records.find(x=>x.name===oldName)
  const current=result.records.find(x=>x.name===gen.cacheName)
  require(current?.id===gen.id&&current.revision===gen.revision&&gen.revision!==predecessor,'IDENTITY')
  require(legacy?.token&&legacy.token===local.value.legacy&&legacy.start<start,'LEGACY_DATA')
  require((previous?.token??null)===local.value.previous,'NEW_STORE_MISMATCH')
  require(result.lineage?.length===1&&result.lineage[0][0]===oldName&&gen.copied===5,'LINEAGE')
  require(result.records.length===(old?2:1),'EXTRA_GENERATION')
  if(old)require(old.id===result.lineage[0][1]&&old.revision===predecessor,'OLD_ID')
  else require(previous?.build===2,'MISSING_PREDECESSOR')
  return {oldName,oldPresent:!!old,previousId:result.lineage[0][1]}
 })
 if(result.tests.migration.ok&&!result.hidden&&result.coreFinishedWhileStalled){
  await test('maintenance',async()=>{
   const outcome=await client.confirmReady(gen,{ready:true,dirty:false})
   result.maintenanceOutcome=outcome
   const names=(await caches.keys()).filter(n=>n.startsWith(gen.cachePrefix))
   result.after=names
   const m=result.tests.migration.value
   require(outcome.kind==='confirmed'&&JSON.stringify(outcome.removed)===JSON.stringify(m.oldPresent?[m.oldName]:[]),'RETIREMENT')
   require(names.length===1&&names[0]===gen.cacheName,'CACHE_SET')
   return outcome
  })
 }
 fake.dispose();client.dispose()
 result.finished=Date.now()
 result.status=Object.values(result.tests).every(t=>t.ok)&&result.tests.indexedDB.value.strict&&result.coreFinishedWhileStalled&&!result.hidden&&result.tests.maintenance?.value.kind==='confirmed'?'COLLECTED':'REVIEW'
 link.href=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}))
 link.download='PWAsome_W3_'+token+'.json'
 button.hidden=true;link.hidden=false
 status.textContent='Build 02 complete. Keep the JSON file. Reopen for the next run.'
 link.click()
}
button.onclick=()=>run().catch(e=>{status.textContent=String(e);button.disabled=false})
button.disabled=false
