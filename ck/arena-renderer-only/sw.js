const HASHES={"arena.mjs":"92151caa3ddb4eabc8efa1a8ec9e9694df1df47a8f41559ddbc0d0e8caaaa021","audio/native_context.mjs":"e1e125f27c728e139826b8f200ace60f9c8268c532fe1673b35777c91912d7cd","campaign.mjs":"b1deb6016b2f3f203179f230862dae0c5affdfbaeba42a016d8352f2b7e670fb","ck_engine_browser.mjs":"0ce1dfb79a124a4a12f28e1cfb146eebb31a11f9af4841a5948f5a3a55f0d832","ck_engine_browser.wasm":"25e7e737ff8076ffc4e55dce5b35fc2f402f2d58500b26d4665b9979634fc81f","fallback.mjs":"11157aaebebd410aec82e742519b9fefcdeaec8adfc6a65e738fd12395bb4d1e","host/direct.mjs":"92c7b21e7830829029ea0240dc77448280c127e1561d9b1ef145a96a1f31412b","host/display.mjs":"d9b8f31438b0b86073592de8a4a29549ed71475f7424f485bfaf3aa0b118cca8","host/geometry.mjs":"496b97a4d2ff179db8cc4a4aecc083d9089d56cf312f0d719987e22c50187cf6","host/input.mjs":"31d395cf5ce5fbfb7fa3e070f56db3b851a289c4f552c4bcde235f76e0b4217c","host/pointer.mjs":"b4ea6488cbbf485fc959a8960875db663f73a60eeea36196dfe0dc167df26d19","host/session.mjs":"b1c646c60caa91ca0fd0c25d6ce1713dd32de36b6e16316940bd72462cd56079","icon-192.png":"16e374da19a8f7e95584cf56d933a9a673fd00e86f58bcf89c5fe1785200cf2f","icon-512.png":"1e47c2c34688a15f1e41e98ead419ebd323caf8d62c1e6b0f588aaa47f9b5aea","icon.svg":"601c382596a8f2576bda68d577edbe4700c1ab3f6147c02586528854b7be2abe","index.html":"e2be3a78a6da2f0078018ff6cc02ca97a0e47443b3bcd16917c0c34ba998d595","manifest.webmanifest":"6f08b9454918381b324e6fe8d300f7adf5840ce19384c03eb2b348f227b15901","renderer.mjs":"e6b3818bc6d1499a36c961cf4468c4e499871d6a618d58532ec093421f03826a","storage/opfs_entry.mjs":"5059a4b42ae78a8b1e42a45919cc8651cebf82a8a0966b596cb5a605b6115377","worker/bulk_channel.mjs":"c8b2d79f5943831fe53ee274a72df98774c2355c62212d6de0b71b58f765cdc0","worker/bulk_worker.mjs":"5d299086fc882c21db38ce4e9ed0d82eca42f5e6503ed896892c9ee2c343dd67","worker/ck_worker_bootstrap.mjs":"0b8fedc02d163a461251ced065a12f32cfdfbf79868381b93a799102a063e6f8","worker/ck_worker_bootstrap.wasm":"b1b4a733457e08005449a7c7b6ab0241b6c76b7db7535ca75502d0707e9219b3","worker/profile.mjs":"dc7d1aa098e5ffd68a75d90e5a70aca2b82acc496f903bfb8dc115b79c732535"}, VERSION="1021afebfe37750c93589c6a3b11b4e09532261a10b81a4cf45e1ac61cf22cc0";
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
