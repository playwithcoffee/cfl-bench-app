const HASHES={"cal-kernel-adapter/cal_webgpu_telemetry.js":"d818a68a7cc68f040589b0a4162160b4dc4a05edb7b8485f8194395fb04e7de4","cal-kernel-adapter/chaplin_input_guard.js":"95fed38b535e8850b7d7596300d78d8d0c43debd12d95dfd078c4f62ede37920","cal-kernel-adapter/chaplin_kernel_audio_adapter.js":"0f728cb463a7f449923b2c33389e29565ec2ef1ff5001f575bb1fcb156725ff2","cal-midi-synth/cal_worklet.wasm":"6fdf9086061583ac8e15bfd503eddd2cab21a06170bbab6634e0df1d9c470796","cal-midi-synth/index.html":"798f3abef0f4602f1ace2ca17b8ec1ed713aeb32b38cec3045d128717e5e746f","cal-midi-synth/midi_synth_app.js":"a9e0e151cf765d6fda1b8c6a00a622bf5c4693cdb8926069eb283778f7a0519a","cal-midi-synth/pwasome_dev.neutral.json":"cff254b80f124cf97436ee10e40d97cf82b524ff7999669cba7436f81fb0f56a","cal-worklet/cal_abi_constants.js":"b8e08cb6d7b917c49b8fe414a4ecdfc9bd4a4d56170e4d374c37c2d281e1d66d","cal-worklet/chaplin_host_bridge.js":"6d2acdccb3fc06b7f7c736d23c90f53c2c74ec28850ab98d3e67e080f7edf73b","cal-worklet/chaplin_worklet_processor.js":"52ac07af22a3ee170b0851376716238b0d65f770e64ab898bbaacc5515bc3967","icon-192.png":"16e374da19a8f7e95584cf56d933a9a673fd00e86f58bcf89c5fe1785200cf2f","icon-512.png":"1e47c2c34688a15f1e41e98ead419ebd323caf8d62c1e6b0f588aaa47f9b5aea","index.html":"086a67d50bca4767f00bc376a100a71ef55b50e5c5806ec82559c4978b8cc39b","manifest.webmanifest":"5b323ca80628f45a4db289f522c2c14419c06f380332218c4ed910568e84e37e"}, VERSION="4eca2f706efc608dc3f06d6a5c454de7038918671883fe15a1be0d59e12b600a";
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
