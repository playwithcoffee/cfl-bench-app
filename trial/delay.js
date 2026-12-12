const sizes={"js/board.html":467,"js/player.js":2200,"js/single.js":1346,"js/32.bin":354,"js/255.bin":2347,"wasm/board.html":467,"wasm/player.js":2200,"wasm/bridge.js":504,"wasm/compact.wasm":908,"wasm/32.bin":354,"wasm/255.bin":2347,"hybrid/board.html":467,"hybrid/player.js":2201,"hybrid/single.js":1346,"hybrid/bridge.js":504,"hybrid/compact.wasm":908,"hybrid/32.bin":354,"hybrid/255.bin":2347};
const seen=new Set();
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url);
  if(!url.href.startsWith(self.registration.scope)||url.searchParams.get('profile')!=='delay') return;
  const size=sizes[url.pathname.slice(new URL(self.registration.scope).pathname.length)];
  if(!size || seen.has(url.href)) return;
  seen.add(url.href);
  if(seen.size>1024) seen.delete(seen.values().next().value);
  e.respondWith((async()=>{
    await new Promise(resolve=>setTimeout(resolve,150+Math.ceil(size*8/1500)));
    return fetch(e.request);
  })());
});
