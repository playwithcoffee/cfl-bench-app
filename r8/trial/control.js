// Injected at release time. Only the measured files in this scope are eligible.
const assets={"hybrid/255.bin":{"bytes":5237,"gzip":2347,"sha256":"c7f732ba89647e1ce4e90fb441d766f4aac9dbf8141c88c8bbb1c2fa9270f9dd"},"hybrid/32.bin":{"bytes":648,"gzip":354,"sha256":"0033641a4d0cd55a14f9194c7a4c0e8aba0844cec1f12a2091e948ac63fccac3"},"hybrid/board.html":{"bytes":700,"gzip":467,"sha256":"3a341d9d4d7d9a2956b4242ab9c0aad8871ae605e0d921a0fd2a8d284e15f6a5"},"hybrid/bridge.js":{"bytes":1003,"gzip":504,"sha256":"3f393a920d4508c35c276b6c5b64cf8d9bb0f31ebfc751555895ae01f1797a5a"},"hybrid/compact.wasm":{"bytes":1380,"gzip":908,"sha256":"902dc2b568fb18a51dd03e74d1b8188ca82f81a786a5ce27050ac20721975781"},"hybrid/player.js":{"bytes":5714,"gzip":2285,"sha256":"44138cc2637bbedc21b4d88af131e8443b51f07433be8c1aa141f5e6b71b393d"},"hybrid/single.js":{"bytes":3234,"gzip":1346,"sha256":"28280074177f9463899cd534a63b78a06da21a3a5c8da38085eda38819938921"},"js/255.bin":{"bytes":5237,"gzip":2347,"sha256":"c7f732ba89647e1ce4e90fb441d766f4aac9dbf8141c88c8bbb1c2fa9270f9dd"},"js/32.bin":{"bytes":648,"gzip":354,"sha256":"0033641a4d0cd55a14f9194c7a4c0e8aba0844cec1f12a2091e948ac63fccac3"},"js/board.html":{"bytes":700,"gzip":467,"sha256":"3a341d9d4d7d9a2956b4242ab9c0aad8871ae605e0d921a0fd2a8d284e15f6a5"},"js/player.js":{"bytes":5710,"gzip":2285,"sha256":"fd2a7dcd1df12a3ac1406026fba10215c52c65317771b2799c6e68ed1b1fd228"},"js/single.js":{"bytes":3234,"gzip":1346,"sha256":"28280074177f9463899cd534a63b78a06da21a3a5c8da38085eda38819938921"},"wasm/255.bin":{"bytes":5237,"gzip":2347,"sha256":"c7f732ba89647e1ce4e90fb441d766f4aac9dbf8141c88c8bbb1c2fa9270f9dd"},"wasm/32.bin":{"bytes":648,"gzip":354,"sha256":"0033641a4d0cd55a14f9194c7a4c0e8aba0844cec1f12a2091e948ac63fccac3"},"wasm/board.html":{"bytes":700,"gzip":467,"sha256":"3a341d9d4d7d9a2956b4242ab9c0aad8871ae605e0d921a0fd2a8d284e15f6a5"},"wasm/bridge.js":{"bytes":1003,"gzip":504,"sha256":"3f393a920d4508c35c276b6c5b64cf8d9bb0f31ebfc751555895ae01f1797a5a"},"wasm/compact.wasm":{"bytes":1380,"gzip":908,"sha256":"902dc2b568fb18a51dd03e74d1b8188ca82f81a786a5ce27050ac20721975781"},"wasm/player.js":{"bytes":5712,"gzip":2285,"sha256":"a8f7b0cb553a12e14a0683d3a2002369da840665c84907de8ef91e611c6bbe97"}};
const scope=self.registration.scope;
const prefix='cfl-r8:'+scope;
const pending=new Map();
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
function expire(){
  for(const [key,entry] of pending) if(Date.now()-entry.start>120000) pending.delete(key);
}
const keyFor=(id,mode)=>id+':'+mode;
const valid=id=>/^[a-f0-9]{24}$/.test(id);
self.addEventListener('message',e=>{
  const {action,id,mode}=e.data??{};
  const port=e.ports[0];
  if(!port||!valid(id)) return;
  const key=keyFor(id,mode);
  e.waitUntil((async()=>{
    expire();
    if(action==='clean'){
      pending.delete(keyFor(id,'fresh'));
      pending.delete(keyFor(id,'repeat'));
      await caches.delete(prefix+id);
      port.postMessage({ok:true,release:"R8.1-1"});
    }else if(action==='begin'){
      if(pending.has(key)) throw Error('Duplicate launch');
      pending.set(key,{start:Date.now(),jobs:[],rows:[]});
      port.postMessage({ok:true,release:"R8.1-1"});
    }else if(action==='finish'){
      const entry=pending.get(key);
      if(!entry) throw Error('Worker restarted during trial');
      await Promise.all(entry.jobs);
      pending.delete(key);
      port.postMessage({rows:entry.rows});
    }
  })().catch(error=>port.postMessage({error:String(error)})));
});
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(!url.href.startsWith(scope)) return;
  const asset=url.pathname.slice(new URL(scope).pathname.length);
  if(!Object.hasOwn(assets,asset)) return;
  const id=url.searchParams.get('id'),mode=url.searchParams.get('mode');
  const entry=pending.get(keyFor(id,mode));
  if(!valid(id)||!entry||!['fresh','repeat'].includes(mode)){
    event.respondWith(new Response('Inactive R7 trial',{status:409}));
    return;
  }
  const row={asset,mode,source:'failed',delayMs:0};
  entry.rows.push(row);
  const work=(async()=>{
    const key=scope+asset;
    const cache=await caches.open(prefix+id);
    if(mode==='repeat'){
      const hit=await cache.match(key);
      if(!hit) throw Error('Cache miss: '+asset);
      row.source='cache';
      return {response:hit};
    }
    if(url.searchParams.get('profile')==='delay'){
      row.delayMs=150+Math.ceil(assets[asset].gzip*8/1500);
      await new Promise(resolve=>setTimeout(resolve,row.delayMs));
    }
    const response=await fetch(req,{cache:'no-store',redirect:'error'});
    if(!response.ok) throw Error('HTTP '+response.status+' for '+asset);
    row.source='fetch';
    // Do not buffer the streaming response before the page can consume it.
    return {response,write:cache.put(key,response.clone())};
  })();
  event.respondWith(work.then(x=>x.response).catch(()=>new Response('Trial unavailable',{status:504})));
  const job=work.then(async x=>{
    await x.write;
    const saved=await (await caches.open(prefix+id)).match(scope+asset);
    if(!saved) throw Error('Missing cache entry: '+asset);
    const hash=await crypto.subtle.digest('SHA-256',await saved.arrayBuffer());
    const digest=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==assets[asset].sha256) throw Error('Asset mismatch: '+asset);
    row.verified=true;
  }).catch(error=>{row.error=String(error);});
  entry.jobs.push(job);
  event.waitUntil(job);
});
