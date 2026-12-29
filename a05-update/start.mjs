import {base,check,initial,prefix,read,write,hash,sentinel,verify,save} from '../a05-install/audit.mjs'
import {revision} from '../a05-install/generation2.mjs'
const text=document.querySelector('p'),button=document.querySelector('button'),out=document.querySelector('output')
const report={schema:'A05-updater',id:crypto.randomUUID(),at:Date.now()}
async function waitFor(test,ms){
 for(let t=Date.now();Date.now()-t<ms;){if(await test())return;await new Promise(r=>setTimeout(r,300))}
 throw Error('Timed out. Close other PWAsome windows and reload this tab.')
}
const sw=navigator.serviceWorker
const target=base+'sw2.js'
async function finish(before){
 const after=await verify(before)
 await write('upgrade-ready',{id:before.id,at:Date.now(),waiting:true,original:after.marker.page})
 text.textContent='Update 2 ready'
 out.textContent='Turn on airplane mode and turn Wi-Fi off. Open the existing PW Offline icon, then save the JSON.'
}
async function run(){
 const r=await sw.getRegistration(base)
 check(r?.scope===base,'Use the same Chrome profile as your installed app.')
 const previous=await read('upgrade-start')
 if(r.active?.scriptURL===target&&r.active.state==='activated'){
  check(previous?.waiting,'Missing waiting evidence')
  return finish(previous)
 }
 const marker=await read('marker')
 check(marker?.app&&marker.revision===initial,'Original Home Screen data unavailable. Keep the installation and save this report.')
 check(r.active?.scriptURL===base+'sw.js'&&(await caches.keys()).includes(prefix+initial),'Original worker or cache missing')
 text.textContent='Original installation found'
 out.textContent='Close PW Offline and its other browser tabs. Keep this tab open.'
 button.textContent='Apply update';button.hidden=false
 button.onclick=async()=>{
  button.hidden=true
  let frame
  try{
   const before={initial,next:revision,id:report.id,at:Date.now(),markerPage:marker.page,digest:await hash(marker)}
   await write('upgrade-start',before)
   await (await caches.open(sentinel)).put(base+'audit-marker',new Response(before.id))
   text.textContent='Testing update while a page is open…'
   frame=document.createElement('iframe');frame.hidden=true;frame.src=base+'client.html';document.body.append(frame)
   await waitFor(()=>frame.contentWindow?.location.href===frame.src&&frame.contentWindow.navigator.serviceWorker.controller?.scriptURL===base+'sw.js',20000)
   const next=await sw.register(target,{scope:base,type:'module',updateViaCache:'none'})
   await waitFor(()=>next.waiting?.scriptURL===target&&next.waiting.state==='installed',90000)
   check(next.active?.scriptURL===base+'sw.js'&&(await caches.keys()).includes(prefix+initial),'Premature activation')
   before.waiting=true;before.waitedAt=Date.now()
   await write('upgrade-start',before)
   frame.remove()
   text.textContent='Waiting for activation…'
   out.textContent='If needed, close the installed app and its old tabs. Leave this page open.'
   await waitFor(()=>next.active?.scriptURL===target&&next.active.state==='activated',90000)
   await finish(before)
  }catch(e){await fail(e)}finally{frame?.remove()}
 }
}
async function fail(e){text.textContent=report.error=String(e);out.textContent='Keep the installation. Share this diagnostic JSON.';report.status='HOLD';await save(report)}
run().catch(fail)
