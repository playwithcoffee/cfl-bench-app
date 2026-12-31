const HASHES={"arena.mjs":"0286aba9aa2f086e402407029757e6e042d15b4c674cd232eea3c1168ace3b20","audio/native_context.mjs":"2873582527c5b066ee232b50c7fa942a540efe8083c3428ff0e28d6b830f5dd1","campaign.mjs":"3a6addf28e4c588a7e450324c08bbc45006e78d5d28d0485598357e67a611b7f","ck_engine_browser.mjs":"0ce1dfb79a124a4a12f28e1cfb146eebb31a11f9af4841a5948f5a3a55f0d832","ck_engine_browser.wasm":"25e7e737ff8076ffc4e55dce5b35fc2f402f2d58500b26d4665b9979634fc81f","fallback.mjs":"d223bbe1f472666378efbf93302dc94358d9b47e9679af0a7f2bc52fd2938bfb","host/direct.mjs":"92c7b21e7830829029ea0240dc77448280c127e1561d9b1ef145a96a1f31412b","host/display.mjs":"d9b8f31438b0b86073592de8a4a29549ed71475f7424f485bfaf3aa0b118cca8","host/geometry.mjs":"496b97a4d2ff179db8cc4a4aecc083d9089d56cf312f0d719987e22c50187cf6","host/input.mjs":"31d395cf5ce5fbfb7fa3e070f56db3b851a289c4f552c4bcde235f76e0b4217c","host/pointer.mjs":"b4ea6488cbbf485fc959a8960875db663f73a60eeea36196dfe0dc167df26d19","host/session.mjs":"b1c646c60caa91ca0fd0c25d6ce1713dd32de36b6e16316940bd72462cd56079","icon-192.png":"16e374da19a8f7e95584cf56d933a9a673fd00e86f58bcf89c5fe1785200cf2f","icon-512.png":"1e47c2c34688a15f1e41e98ead419ebd323caf8d62c1e6b0f588aaa47f9b5aea","icon.svg":"601c382596a8f2576bda68d577edbe4700c1ab3f6147c02586528854b7be2abe","index.html":"cb4c5a9bb81bdec1b16afc2fa65c6d8a0dfed876179c5ebbeaf4fc3bd418cd61","manifest.webmanifest":"6f08b9454918381b324e6fe8d300f7adf5840ce19384c03eb2b348f227b15901","renderer.mjs":"e94b147ab3b2dd1118c65bc7db10bd90cd9cf2510cdd2c50a9dfc4ba2ea2ff91","storage/opfs_entry.mjs":"1748744df44eb82a09fb25fb231d1e1b186cfc5a5971be95fa99014689c41184","worker/bulk_channel.mjs":"c8b2d79f5943831fe53ee274a72df98774c2355c62212d6de0b71b58f765cdc0","worker/bulk_worker.mjs":"5d299086fc882c21db38ce4e9ed0d82eca42f5e6503ed896892c9ee2c343dd67","worker/ck_worker_bootstrap.mjs":"0b8fedc02d163a461251ced065a12f32cfdfbf79868381b93a799102a063e6f8","worker/ck_worker_bootstrap.wasm":"b1b4a733457e08005449a7c7b6ab0241b6c76b7db7535ca75502d0707e9219b3","worker/profile.mjs":"dc7d1aa098e5ffd68a75d90e5a70aca2b82acc496f903bfb8dc115b79c732535"}, VERSION="85eed2a85d26040dfffb107524c5b36eaab9dadc8a009159e9ea50377ca79524";
// The stage builder supplies HASHES and VERSION. The lab has a dedicated origin.
const prefix='ck-final:'+encodeURIComponent(self.registration.scope)+':', cacheName=prefix+VERSION;
const url=path=>new URL(path,self.registration.scope).href;
async function verified(response,expected){
  if(!response?.ok)return false;
  const bytes=await response.clone().arrayBuffer();
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')===expected;
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  try{
    for(const [path,hash] of Object.entries(HASHES)){
      const response=await fetch(url(path),{cache:'no-store',redirect:'error'});
      if(!await verified(response,hash))throw Error('integrity '+path);
      await cache.put(url(path),response);
    }
  }catch(error){await caches.delete(cacheName);throw error;}
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const u=event.request.url,scope=self.registration.scope;
  if(event.request.method!=='GET'||!u.startsWith(scope))return;
  let path=u.slice(scope.length);
  if(!path||path.startsWith('index.html?'))path='index.html';
  if(!Object.hasOwn(HASHES,path))return;
  event.respondWith((async()=>{
    const response=await (await caches.open(cacheName)).match(url(path));
    if(await verified(response,HASHES[path])){
      const headers=new Headers(response.headers);headers.set('X-CK-Version',VERSION);
      headers.delete('Content-Encoding');headers.delete('Content-Length');
      return new Response(response.body,{headers});
    }
    return new Response('Missing or corrupt release asset',{status:503});
  })());
});
