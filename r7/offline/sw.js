// This scope is isolated from the delivery suite. Never fall back to the network.
const cacheName='first-move-'+self.registration.scope;
const assets=['index.html','app.webmanifest','icon.svg','single.js','bridge.js','compact.wasm','255.bin'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await cache.addAll(assets);
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  if(event.request.url.startsWith(self.registration.scope)){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName);
      const hit=await cache.match(event.request);
      return hit || new Response('Cache miss',{status:504});
    })());
  }
});
