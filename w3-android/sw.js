const BASE_PATH = "/cfl-bench-app/w3-android/";
const PRECACHE_URLS = ["./192.png","./512.png","./app.mjs","./bridge.wasm","./client.mjs","./index.html","./manifest.webmanifest"];
(function installSnapshot({owner,revision,assets,reuse}) {
  const scope=self.registration.scope
  const prefix='pw1-'+owner+'-'+encodeURIComponent(scope)+'-'
  const CACHE_NAME=prefix+revision
  const seal=scope+'.pw-snapshot'
  const routes=new Map(assets.map(([rel,...spec])=>[new URL(rel,scope).href,spec]))
  const lookup=(cacheName,url)=>self.caches.match(url,{cacheName})
  const own=n=>n.startsWith(prefix)&&/^[a-f0-9]{64}$/.test(n.slice(prefix.length))
  async function metadata(n,pending=false){
    if(!own(n))return
    const r=await lookup(n,seal)
    if(!r)return
    let m
    try{m=await r.json()}catch{return}
    if(!m||!Array.isArray(m.old)||!m.old.every(x=>Array.isArray(x)&&x.length===2&&own(x[0])&&typeof x[1]==='string'))return
    if((m.format===1||(pending&&m.format===2&&m.state==='writing'))&&m.scope===scope&&m.owner===owner&&n===prefix+m.revision&&typeof m.id==='string')return m
  }
  async function valid(r,[hash,size,mime]){
    if(!r||r.status!==200||r.redirected||r.type==='opaque'||r.headers.has('content-range'))return false
    const h=r.headers, vary=h.get('vary')||''
    if(/private|no-store/i.test(h.get('cache-control')||'')||vary.split(',').some(x=>x.trim()&&!/^accept-encoding$/i.test(x.trim())))return false
    const type=(h.get('content-type')||'').split(';')[0].trim().toLowerCase()
    if(mime&&!mime.includes(type))return false
    const bytes=await r.clone().arrayBuffer()
    if(bytes.byteLength!==size)return false
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
    return btoa(String.fromCharCode(...digest))===hash
  }
  const lock=(fn,missing)=>self.navigator.locks?.request
    ?self.navigator.locks.request(prefix,{mode:'exclusive',ifAvailable:true},l=>l?fn():missing())
    :missing()
  async function install(coordinated){
    const keys=await caches.keys()
    const old=[]
    let priorName
    for(const n of keys)if(own(n)&&n!==CACHE_NAME){
      const m=await metadata(n,true)
      if(m)old.push([n,m.id])
      if(m?.format===1)priorName=n
    }
    const id=crypto.randomUUID()
    const record={id,revision,scope,owner,old}
    if(keys.includes(CACHE_NAME)){
      const m=await metadata(CACHE_NAME,true)
      if(!m||!coordinated)throw Error('UNSAFE_COLLISION')
      if(m.format===1){
        // A -> B -> A: revalidate before binding the predecessor list to this install.
        for(const [url,spec] of routes)if(!await valid(await lookup(CACHE_NAME,url),spec))throw Error('DAMAGED_GENERATION')
        const existing=await caches.open(CACHE_NAME)
        await existing.put(seal,new Response(JSON.stringify({...record,format:1,copied:routes.size})))
        return
      }
    }
    const cache=await caches.open(CACHE_NAME)
    let copied=0
    try{
      // Format 2 is never readable as a committed generation, including by W1.
      await cache.put(seal,new Response(JSON.stringify({...record,format:2,state:'writing'})))
      for(const [url,spec] of routes){
        let response
        if(reuse&&priorName){
          const prior=await lookup(priorName,url)
          if(await valid(prior,spec)){response=prior;copied++}
        }
        if(!response){
          response=await fetch(new Request(url,{cache:'reload',credentials:'omit',redirect:'error',mode:'same-origin',signal:AbortSignal.timeout(30000)}))
          if(!await valid(response,spec))throw Error('INVALID_ASSET '+url)
        }
        await cache.put(url,response)
      }
      await cache.put(seal,new Response(JSON.stringify({...record,format:1,copied})))
    }catch(e){await caches.delete(CACHE_NAME).catch(()=>false);throw e}
  }
  self.addEventListener('install',event=>{
    const first=!self.registration.active
    event.waitUntil((self.navigator.locks?.request?lock(()=>install(true),()=>{throw Error('BUSY')}):install()).then(()=>{
      // First-install claim only. Normal updates wait for predecessor clients.
      if(first)initial=true
    }))
  })
  let initial=false
  self.addEventListener('activate',e=>{if(initial)e.waitUntil(self.clients.claim())})
  async function retire(source,msg){
    const defer=reason=>({kind:'deferred',reason})
    const current=await metadata(CACHE_NAME)
    if(!current||msg.revision!==revision||msg.id!==current.id||msg.scope!==scope||msg.ready!==true||msg.dirty!==false)return defer('identity')
    const safe=async()=>{
      const clients=await self.clients.matchAll({type:"all",includeUncontrolled:true})
      const local=clients.filter(c=>c.url.startsWith(scope))
      const {active,waiting,installing}=self.registration
      if(waiting||installing||active?.state!=='activated'||source.type!=='window')return false
      // Firefox can enumerate the active worker alongside the requesting page.
      // Allow at most one such entry. Any other in-scope client blocks retirement.
      const page=local.find(c=>c.id===source.id&&c.type==='window')
      if(!page||local.length>2)return false
      if(local.length===1)return true
      const other=local.find(c=>c.id!==source.id)
      return other?.type==='serviceworker'&&other.url===active.scriptURL&&other.url===self.location.href
    }
    if(!await safe())return defer('clients')
    if(msg.retainPrevious===true)return defer('pinned')
    const removed=[]
    // Recheck the live closure before retiring a predecessor, including
    // after storage pressure or a previously interrupted attempt.
    {
      for(const [url,spec] of routes)if(!await valid(await lookup(CACHE_NAME,url),spec))return defer('damaged')
    }
    for(const [n,id] of current.old){
      if(n===CACHE_NAME||!own(n)||!(await caches.keys()).includes(n))continue
      if((await metadata(n,true))?.id!==id||(await metadata(CACHE_NAME))?.id!==current.id||!await safe())
        return removed.length?{kind:'pending',reason:'changed',removed}:defer('changed')
      if(removed.length===4)return {kind:'pending',removed}
      try{await caches.delete(n)}catch{return {kind:'pending',reason:'delete',removed}}
      if((await caches.keys()).includes(n))return {kind:'pending',removed}
      removed.push(n)
    }
    return {kind:'confirmed',removed}
  }
  self.addEventListener('message',e=>{
    const port=e.ports[0],m=e.data
    if(!port||!e.source?.url?.startsWith(scope))return
    const handle=async()=>{
      if(m?.type==='PWASOME_GET_GENERATION'){
        const meta=await metadata(CACHE_NAME)
        if(!meta)throw Error('UNSEALED')
        return {cacheName:CACHE_NAME,cachePrefix:prefix,scope,revision,id:meta.id,copied:meta.copied,precacheUrls:assets.map(x=>x[0])}
      }
      if(m?.type==='PWASOME_CONFIRM_V1')return lock(()=>retire(e.source,m),()=>({kind:'deferred',reason:'lock'}))
      return {kind:'unsupported'}
    }
    e.waitUntil(handle().then(value=>port.postMessage(value),e=>port.postMessage({kind:'pending',reason:e.name})))
  })
  self.addEventListener('fetch',event=>{
    const r=event.request
    if(r.method!=='GET'||r.headers.has('range'))return
    const uri=new URL(r.url)
    const home=r.mode==='navigate'&&uri.origin+uri.pathname===scope
    const url=home?scope+'index.html':r.url
    if(!routes.has(url))return
    event.respondWith((async()=>{
      const hit=await metadata(CACHE_NAME)&&await lookup(CACHE_NAME,url)
      if(!await valid(hit,routes.get(url)).catch(()=>false))return new Response('Snapshot unavailable',{status:503})
      const headers=new Headers(hit.headers)
      headers.set('X-PWAsome-SW-Cache',CACHE_NAME)
      if(home)headers.set('X-PWAsome-SW-Fallback','1')
      return new Response(hit.body,{headers})
    })())
  })
})({"owner":"69c5d18ca0a43ae837cda699daf92de4259edfda023d40451576c86dc92eb24b","revision":"5397efbde32bf91acdafedca2d0e82dde491f955dc8e9e30fb8f2e083194aa4b","assets":[["./192.png","GwGHwpX+JSdtPhGWIHgEyLczab6LeyPLOUhzprsqzRU=",3889,null],["./512.png","YgVDAMxQ6kJk+8vVVzIPbhQ3BcNnIkAhsDK4/RM8Jb8=",8902,null],["./app.mjs","0NyODaHjfVMRHfVZwnYIoYUgcugdN4DFTuvXCQmsxGQ=",6100,["text/javascript","application/javascript"]],["./bridge.wasm","seQ3pYsvfeDSTGAMaH5uZiZ89wdewL3M4A4TvINGU1Q=",24015,["application/wasm"]],["./client.mjs","UHIXKr8yRNU2+n2Jurbvz04zDcTPbOjmhvEw3nyjSZA=",2632,["text/javascript","application/javascript"]],["./index.html","mXT8w9icrdmXHuMcYTiGqqo56EeALNf9oR9mmuQRXo4=",1414,["text/html"]],["./manifest.webmanifest","A55hu1NslickDiwZxYwYFxqK2wzf8av41QKjUqW7BUk=",295,["application/manifest+json","application/json"]]],"reuse":true});
