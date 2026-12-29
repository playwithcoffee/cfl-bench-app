import {journal} from './journal.mjs'
import {revision,assets,integrity} from './assets.mjs'
const base=new URL('./',location.href).href, page=crypto.randomUUID(), at=Date.now()
const app=navigator.standalone===true||matchMedia('(display-mode: standalone)').matches
const el=document.querySelector('#instructions'),button=document.querySelector('#run'),out=document.querySelector('output')
const key='pwa-a05-install-1-'+(app?'home':'tab'), nav=performance.getEntriesByType('navigation')[0]
const result={schema:'A05-install-1',revision,base,page,at,app,online:navigator.onLine,ua:navigator.userAgent,workerStart:nav?.workerStart,navigation:nav?.type}
const digest=async bytes=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
const hash=async s=>Array.from(await digest(new TextEncoder().encode(s)),b=>b.toString(16).padStart(2,'0')).join('')
async function finish(status,message){
 result.status=status
 el.textContent=message
 const json=JSON.stringify({sha256:await hash(JSON.stringify(result)),payload:result})
 const file=new File([json],'PWAsome_install_'+page+'.json',{type:'application/json'})
 const href=URL.createObjectURL(file)
 const download=()=>{const a=document.createElement('a');a.download=file.name;a.href=href;document.body.append(a);a.click();a.remove()}
 button.hidden=false
 button.onclick=async()=>{
  if(navigator.canShare?.({files:[file]})){
   try{await navigator.share({files:[file]});return}catch{}
  }
  download()
 }
 out.textContent='Save the file before closing this app.'
}
async function run(){
 const registration=await navigator.serviceWorker.getRegistration(base)
 if(!registration||navigator.onLine)await navigator.serviceWorker.register('./sw.js',{type:'module',updateViaCache:'none'}).catch(e=>{if(!registration)throw e})
 const reg=await navigator.serviceWorker.ready
 if(!navigator.serviceWorker.controller)await new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}))
 result.controlled=reg.scope===base&&navigator.serviceWorker.controller?.scriptURL===base+'sw.js'
 if(!result.controlled)throw Error('Unexpected service worker scope')
 const name='cbl-sdk-'+encodeURIComponent(base)+'-'+revision
 if(!(await caches.keys()).includes(name))throw Error('Close all copies and reopen online to activate the latest version.')
 const c=await caches.open(name)
 for(const path of [...assets,'sw.js','assets.mjs']){
  const r=await c.match(base+path)
  if(!r?.ok||integrity[path]&&'sha256-'+btoa(String.fromCharCode(...await digest(await r.arrayBuffer())))!==integrity[path])throw Error('Cache check failed for '+path)
 }
 result.cached=assets.length+2
 const bytes=await (await fetch('./compute/cfl/bridge.wasm')).arrayBuffer()
 const w=(await WebAssembly.instantiate(bytes,{})).instance.exports,v=new DataView(w.memory.buffer)
 v.setUint32(w.in_ptr(),8,true)
 result.vector=[w.batch(1,0,1),v.getUint32(w.out_ptr(),true),v.getUint32(w.out_ptr()+4,true)]
 if(result.vector.join()!=='1,25,1')throw Error('WASM check failed')
 const db=await journal(key)
 let prior
 try{prior=await db.get('marker')}finally{await db.close()}
 const events=JSON.parse(localStorage.getItem(key)||'{}')
 result.prior=prior;result.events=events
 const signal=AbortSignal.timeout(4500)
 try{await fetch('./manifest.webmanifest?live='+page,{cache:'no-store',signal});result.reachable=true}
 catch{result.reachable=false}
 if(!result.reachable){
  const valid=!!(prior&&prior.page!==page&&prior.revision===revision&&prior.page===events.page&&result.workerStart>0&&!result.online&&events.duration>=60000)
  return finish(valid?'OFFLINE_OBSERVED':'REVIEW',valid?'Offline launch and saved data verified.':'Offline checks need review. Please save the report.')
 }
 const marker={page,revision,at,app}
 const writer=await journal(key)
 try{await writer.put('marker',marker)}finally{await writer.close()}
 const check=await journal(key)
 try{if((await check.get('marker'))?.page!==page)throw Error('Storage reopen failed')}finally{await check.close()}
 const state={page,duration:0,resize:0}
 function save(){localStorage.setItem(key,JSON.stringify(state))}
 function render(){
  el.textContent=state.duration>=60000?'Turn on airplane mode and turn Wi-Fi off. Swipe this app away, then reopen it from the Home Screen.':'Switch to another app for 65 seconds, then return here.'
  out.textContent=app?'Installed · Ready':'Use the browser menu to add this page to your Home Screen. Open the new icon while online.'
  if(!app)el.textContent='Ready to install'
 }
 addEventListener('resize',()=>{state.resize++;save()})
 document.addEventListener('visibilitychange',()=>{
  if(document.hidden)state.hidden=Date.now()
  else if(state.hidden){state.duration=Math.max(state.duration,Date.now()-state.hidden);render()}
  save()
 })
 save();render()
}
let timer
Promise.race([run(),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Preparation timed out')),45000))]).catch(e=>finish('HOLD',String(e))).finally(()=>clearTimeout(timer))
