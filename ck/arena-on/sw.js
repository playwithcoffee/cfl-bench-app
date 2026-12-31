const HASHES={"arena.mjs":"1e2447b2edf1026bc31d363e89a48cefb8a8d7d51b6a7a913b5280a72d7c71ab","audio/native_context.mjs":"3d6744319037267529f141ad643385320c2fb44492c96de01940ddd4372b9b44","campaign.mjs":"3a6addf28e4c588a7e450324c08bbc45006e78d5d28d0485598357e67a611b7f","ck_engine_browser.mjs":"79c0abb281eea4cc0e4aca3e607d520e517b0868c8c30eca47cb31b38aaa9ce3","ck_engine_browser.wasm":"36b262ca61f0560cd4e9ebc212285efd24791632051cf88461aab568c49084d1","gpu/affine4.mjs":"f0b9499a40aa69941133abf744e8052fe5edab596b1487cabcea15d9f88de39a","gpu/compute_control.mjs":"8f2c0944f99c68357946674f6e0b7a7151c1f6340df8bdf112f5eb4b3f12d867","gpu/profile.mjs":"c25508b16aecd3e767c7bf143ad39d3be1ecf96e9cf3e1859d8641461e2f1390","gpu/retained/b01_context.mjs":"6515f29b080fcc71a6d82ac1198b6e808c8c094ff9b50a326f0a15924408e319","gpu/retained/b03_resources.mjs":"caa85e2fed97e5ed3332de5d6887c0cd5b68e8109a9c23946f116ed2d187ae32","gpu/retained/b05_pipelines.mjs":"455e40fddc6206b32752009816596214d5ef3c3ce5cd14b7e24d3f4ecab303fa","gpu/retained/b06_compute_commands.mjs":"b2decc8071c56e239a6d7511a7090f75acd7562ec1b1fa2162aceeb0c8d69412","gpu/retained/common.mjs":"67946127f66c547157ec7e4f23f1d853a97b03af81946528ad2f052cfd86ece5","gpu/retained/oli.mjs":"830c59ee008f345b6a3eaf141380f50c49b1efbc0565b095d7c736469cd82640","gpu/retained/packed_readback.mjs":"a2a485c9d23d82c83540c846875baf7cd4b8780930c6c00d9de1b4077e654a98","host/direct.mjs":"92c7b21e7830829029ea0240dc77448280c127e1561d9b1ef145a96a1f31412b","host/display.mjs":"d9b8f31438b0b86073592de8a4a29549ed71475f7424f485bfaf3aa0b118cca8","host/geometry.mjs":"496b97a4d2ff179db8cc4a4aecc083d9089d56cf312f0d719987e22c50187cf6","host/input.mjs":"31d395cf5ce5fbfb7fa3e070f56db3b851a289c4f552c4bcde235f76e0b4217c","host/pointer.mjs":"b4ea6488cbbf485fc959a8960875db663f73a60eeea36196dfe0dc167df26d19","host/session.mjs":"b1c646c60caa91ca0fd0c25d6ce1713dd32de36b6e16316940bd72462cd56079","icon-192.png":"16e374da19a8f7e95584cf56d933a9a673fd00e86f58bcf89c5fe1785200cf2f","icon-512.png":"1e47c2c34688a15f1e41e98ead419ebd323caf8d62c1e6b0f588aaa47f9b5aea","icon.svg":"601c382596a8f2576bda68d577edbe4700c1ab3f6147c02586528854b7be2abe","index.html":"cb4c5a9bb81bdec1b16afc2fa65c6d8a0dfed876179c5ebbeaf4fc3bd418cd61","manifest.webmanifest":"6f08b9454918381b324e6fe8d300f7adf5840ce19384c03eb2b348f227b15901","net/native_connection.mjs":"8f602b884b0cdd28a5814a21d218c4f71c05f4a8c080a4e61509030214fa39e0","recovery.mjs":"3d8e0a4c418e0a07ef375fe1da3bca1d6bf46be30946a94b97f07c31164dc6b4","renderer.mjs":"fc42e1ae0902671a2714a1320e401f170913778e3cecabd8cc46f0d7c3be1ea7","storage/opfs_entry.mjs":"1478495f008692a0aa1837e38efd0400cd73cfb4d8ce18191180a43e51683d3d","worker/bulk_channel.mjs":"c8b2d79f5943831fe53ee274a72df98774c2355c62212d6de0b71b58f765cdc0","worker/bulk_worker.mjs":"5d299086fc882c21db38ce4e9ed0d82eca42f5e6503ed896892c9ee2c343dd67","worker/ck_worker_bootstrap.mjs":"0b8fedc02d163a461251ced065a12f32cfdfbf79868381b93a799102a063e6f8","worker/ck_worker_bootstrap.wasm":"b1b4a733457e08005449a7c7b6ab0241b6c76b7db7535ca75502d0707e9219b3","worker/profile.mjs":"dc7d1aa098e5ffd68a75d90e5a70aca2b82acc496f903bfb8dc115b79c732535"}, VERSION="dc8eade7a39a12875761e6de30918a97fc7b27d6382b8aeb4c189ef6a113c8d2";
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
