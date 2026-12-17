import {verify} from './verify.js'
// This worker serves only the selecting tab. No archive bytes enter CacheStorage.
const base=new URL('local/',self.registration.scope).href
let owner=null,files=null,expires=0,log=[]
function clear(){files=null;owner=null;log=[];expires=0}
self.oninstall=e=>e.waitUntil(self.skipWaiting())
self.onactivate=e=>e.waitUntil(self.clients.claim())
self.onmessage=e=>e.waitUntil((async()=>{
 const port=e.ports[0],id=e.source.id
 try{
  if(Date.now()>expires)clear()
  const prior=owner; if(prior&&prior!==id&&self.clients&&!await self.clients.get(prior)&&owner===prior)clear()
  if(owner&&owner!==id)throw Error('Close the other pilot tab or wait 3 minutes.')
  if(e.data.cmd==='mount'){
   if(owner)throw Error('Already mounted')
   const raw=e.data.raw
   if(raw.byteLength!==64491||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),x=>x.toString(16).padStart(2,'0')).join('')!=='bb4dbfd6d435796bd1d4bc3487bf8aeaf53cc85254fb69b871a30dd48208f4b7')throw Error('Select the corrected 64,491-byte ZIP.')
   const checked=await verify(raw)
   if(owner||checked.size!==23)throw Error('Mount conflict')
   checked.delete('manifest.json')
   files=checked;owner=id;expires=Date.now()+180000
   setTimeout(()=>{if(Date.now()>=expires)clear()},180010)
   port.postMessage({count:files.size})
  }else{
   if(owner!==id)throw Error('Private session expired')
   const result={log,complete:[...files.keys()].every(k=>log.some(x=>x[0].endsWith('/'+k)))}
   if(e.data.cmd==='clear')clear()
   port.postMessage(result)
  }
 }catch(err){port.postMessage({error:err.message})}
})())
self.onfetch=e=>{
 const u=e.request.url
 if(!u.startsWith(base))return
 const path=u.slice(base.length),k=path.slice(path.indexOf('/')+1)
 if(Date.now()>expires)clear()
 if(!files||owner!==e.clientId||e.request.method!=='GET'||!/^s[0-9]+\//.test(path)||!files.has(k)){
  e.respondWith(new Response('',{status:404}));return
 }
 const b=files.get(k)
 log.push([path,b.length])
 e.respondWith(new Response(b,{headers:{'Cache-Control':'no-store','Content-Type':k.endsWith('.wasm')?'application/wasm':k.endsWith('.mjs')?'text/javascript':'application/json'}}))
}
