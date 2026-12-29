import {installEventDispatch} from './sdk/runtime/standard/serviceworker/event-dispatch.mjs';
import {revision,assets,integrity} from './assets.mjs';
const scope=self.registration.scope;
const prefix='cbl-sdk-'+encodeURIComponent(scope)+'-';
const name=prefix+revision;
const routes=new Map([...assets,'assets.mjs','sw.js'].map(path=>[scope+path,path]));
installEventDispatch({
  install:async()=>{
    const cache=await caches.open(name);
    await cache.addAll([...routes.keys()].map(url=>new Request(url,{cache:'reload',integrity:integrity[routes.get(url)]||''})));
  },
  activate:async()=>{
    for(const key of await caches.keys())
      if(key.startsWith(prefix)&&key!==name)await caches.delete(key);
    await self.clients.claim();
  }
});
self.addEventListener('fetch',event=>{
  const r=event.request;
  if(r.method!=='GET')return;
  const url=r.mode==='navigate'&&r.url.split('?')[0]===scope?scope+'index.html':r.url;
  if(routes.has(url))event.respondWith(caches.open(name).then(async c=>(await c.match(url))||Response.error()));
});
