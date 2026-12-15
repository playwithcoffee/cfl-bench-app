importScripts('assets.js');
const key='firstmove83-one-shell-'+ASSETS.release;
const files=['./','assets.js',...Object.keys(ASSETS.files)];
self.oninstall=e=>e.waitUntil((async()=>{
  const cache=await caches.open(key);
  await cache.addAll(files.map(p=>new Request(new URL(p,self.location),{cache:'reload'})));
  await self.skipWaiting();
})());
self.onactivate=e=>e.waitUntil(self.clients.claim());
self.onfetch=e=>{
  if(!files.some(p=>new URL(p,self.location).href===e.request.url)||e.request.cache==='no-store')return;
  e.respondWith(caches.open(key).then(async c=>(await c.match(e.request))||fetch(e.request)));
};
