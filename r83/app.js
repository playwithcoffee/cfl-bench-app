import './assets.js';
const $=id=>document.getElementById(id), say=s=>$('status').textContent=s;
const now=()=>performance.now(), frame=()=>new Promise(r=>requestAnimationFrame(r));
const out=document.querySelector('pre'),progress=document.querySelector('progress');
let moduleBytes,hidden=false;
document.addEventListener('visibilitychange',()=>{if(document.hidden)hidden=true});
function check(ok,msg='Incorrect result'){if(!ok)throw Error(msg)}
async function verify(bytes,entry){
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  check(Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')===entry.sha,'File mismatch');
}
function url(bytes,type='text/javascript'){return URL.createObjectURL(new Blob([bytes],{type}))}
async function prepare(){
  await navigator.serviceWorker.register('./sw.js');
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));
  say('Select Pwasome.txt to begin. It stays on your device.');
  $('file').onchange=async()=>{
    $('a').disabled=$('b').disabled=true;
    try{
      const f=$('file').files[0];
      check(f&&f.size<32000,'Select Pwasome.txt');
      moduleBytes=new TextEncoder().encode((await f.text()).replaceAll('\r\n','\n'));
      await verify(moduleBytes,ASSETS.module);
      $('a').disabled=$('b').disabled=false;
      say('Module verified · '+ASSETS.release);
    }catch(e){say(String(e))}
  };
}
prepare().catch(e=>say(String(e)));
function play(board){
  return new Promise(resolve=>{
    const grid=$('board');
    grid.replaceChildren();
    for(let i=0;i<16;i++){
      const cell=(i>>2)*16+i%4,b=document.createElement('button');
      b.textContent=['+','●','◆'][board[cell]];
      b.disabled=!!board[cell];
      if(b.disabled)b.className='marked';
      b.setAttribute('aria-label','Cell '+cell);
      b.onclick=async e=>{
        const at=now();
        check(!board[cell]);
        grid.querySelectorAll('button').forEach(v=>v.disabled=true);
        b.className='played';b.textContent='●';
        await frame();await frame();
        resolve({cell,dispatch:Math.max(0,at-e.timeStamp),feedback:now()-at});
      };
      grid.append(b);
    }
  });
}
const expected='0010001000000000000100002000000000002000000000000010000000001000100000010000000000001200000000000000000000100000001000000010000002000020000000000100200000000000000002000000000000100200001000200000020012000000020000000000000000000000020000002000000020000120';
function valid(r){
  check(r?.nextTurn===33n&&r.moves.length===32&&r.board.join('')===expected,'Replay mismatch');
  return r.board;
}
function restore(snapshot,saved){
  const b=valid(snapshot).slice(),{cell,release}=JSON.parse(saved);
  check(release===ASSETS.release&&Number.isInteger(cell)&&cell>=0&&cell<52&&cell%16<4&&!b[cell],'Invalid save');
  b[cell]=1;
  return b.join('');
}
async function trial(d,lane){
  const row={lane,loads:[],stress:[]},key='firstmove83-'+d.id+'-'+lane;
  d.rows.push(row);
  const cache=await caches.open(key);
  let worker;
  const urls=[];
  function object(...args){const u=url(...args);urls.push(u);return u}
  try{
    for(const mode of ['first','repeat']){
      const t=now(),load={mode,assets:[]},map={};
      row.loads.push(load);
      async function get(name){
        let response;
        if(mode==='repeat')response=await cache.match(name);
        else try{response=await fetch(name,{cache:'no-store'})}catch{
          (load.offlineFallback??=[]).push(name);
          response=await (await caches.open('firstmove83-shell-'+ASSETS.release)).match(name);
        }
        check(response?.ok,'Missing '+name);
        const bytes=await response.arrayBuffer();
        await verify(bytes,ASSETS.files[name]);
        if(mode==='first')await cache.put(name,new Response(bytes));
        load.assets.push(name);
        return map[name]=name==='32.bin'?new Uint8Array(bytes):object(bytes,name.endsWith('wasm')?'application/wasm':'text/javascript');
      }
      const [owner,runtime,x]=await Promise.all([import(object(moduleBytes)),get('engine.js').then(u=>import(u)),get('32.bin')]);
      const {cache:session}=owner.createCache({ttlMs:600000,maxEntries:1});
      const api=await runtime.engine(lane,get,load);
      const at=now();
      check(session.put('journal',x).kind==='stored');
      const bytes=session.get('journal').bytes;
      load.cacheMs=now()-at;
      const start=now(),snapshot=api.first(bytes);
      load.replayMs=now()-start;
      const board=valid(snapshot);
      const bad=bytes.slice();bad[15]^=1;
      check(!api.first(bad),'Corrupt replay accepted');
      if(mode==='first'){
        say(lane+' · Play an empty tile in the top-left 4 × 4');
        const move=play(board);
        load.readyMs=now()-t;
        row.move=await move;
        const before=now();
        localStorage.setItem(key,JSON.stringify({cell:row.move.cell,release:ASSETS.release}));
        row.writeMs=now()-before;
        $('board').replaceChildren();
      }else{
        const before=now();
        row.restored=restore(snapshot,localStorage.getItem(key));
        row.restoreMs=now()-before;
        load.readyMs=now()-t;
        let rejected=false;
        try{restore(snapshot,JSON.stringify({release:ASSETS.release,cell:2}))}catch{rejected=true}
        check(rejected);
      }
      const bulkStart=now();
      const bulk=await api.bulk();
      valid(bulk(bytes));check(!bulk(bad));
      load.bulkMs=now()-bulkStart;
      if(mode==='repeat'){
        await get('worker.js');
        const begin=now();
        worker=new Worker(map['worker.js'],{type:'module'});
        function rpc(data){
          return new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('Worker timeout')),10000);
            worker.onmessage=({data:r})=>{clearTimeout(timeout);r.error?reject(Error(r.error)):resolve(r)};
            worker.onerror=()=>{clearTimeout(timeout);reject(Error('Worker failed'))};
            worker.postMessage(data);
          });
        }
        const init=await rpc({init:true,lane,urls:map,source:bytes});
        row.workerMs=now()-begin;
        check(init.board.join('')===expected);
        const reuse=new Uint8Array(bytes.length);
        const routes=['main','worker'],policies=[false,true];
        if(d.order==='B'){routes.reverse();policies.reverse()}
        for(const route of routes)for(const pooled of policies){
          const taps=[],gaps=[],tap=$('tap');
          say(lane+' · '+route+' · '+(pooled?'reuse':'allocate'));
          tap.hidden=false;
          tap.onpointerdown=e=>{taps.push(Math.max(0,now()-e.timeStamp));tap.textContent='Keep tapping · '+taps.length};
          tap.textContent='Tap repeatedly';
          let active=true,last=await frame();
          function tick(t){if(active){gaps.push(t-last);last=t;requestAnimationFrame(tick)}}
          requestAnimationFrame(tick);
          const since=now();
          let jobs=0;
          while(now()-since<2000){
            check(!hidden,'Page hidden');
            if(route==='worker')check((await rpc({count:16,reuse:pooled})).sum===512);
            else{
              for(let j=0;j<16;j++){
                const target=pooled?reuse:new Uint8Array(bytes.length);
                target.set(bytes);
                check(bulk(target)?.nextTurn===33n);
              }
            }
            await new Promise(r=>setTimeout(r,0));
            jobs+=16;
          }
          row.stress.push({route,pooled,jobs,ms:now()-since,taps,gaps});
          active=false;tap.hidden=true;tap.onpointerdown=null;
        }
      }else await get('worker.js');
      session.clear();
      progress.value++;
    }
    await cache.delete('32.bin');
    check(!await cache.match('32.bin'));
    const backup=await caches.open('firstmove83-shell-'+ASSETS.release);
    const copy=await backup.match('32.bin');
    await verify(await copy.clone().arrayBuffer(),ASSETS.files['32.bin']);
    await cache.put('32.bin',copy);
    await verify(await (await cache.match('32.bin')).arrayBuffer(),ASSETS.files['32.bin']);
    row.repaired=true;
    const common=['index.html','app.js',...row.loads[0].assets];
    row.gzip=common.reduce((n,k)=>n+ASSETS.files[k].gzip,ASSETS.module.gzip);
    out.textContent+=lane+' · '+row.gzip+' B gzip · '+row.loads.map(l=>l.readyMs.toFixed(1)).join(' / ')+' ms\n';
  }finally{
    worker?.terminate();
    urls.forEach(u=>URL.revokeObjectURL(u));
    localStorage.removeItem(key);
    await caches.delete(key);
  }
}
async function run(order){
  $('menu').hidden=true;
  hidden=document.hidden;
  const d={version:'R8.3',release:ASSETS.release,order,id:crypto.randomUUID(),agent:navigator.userAgent,started:new Date(),rows:[]};
  try{
    const lanes=['js','wasm','hybrid'];
    if(order==='B')lanes.reverse();
    for(const lane of lanes){say('Opening '+lane);await trial(d,lane)}
    check(!hidden,'Page hidden');
    d.status='PASS';
    say('PASS · First / restore times below include verification. '+d.rows.flatMap(r=>r.stress).filter(s=>!s.taps.length).length+' windows without taps.');
  }catch(e){d.status='HOLD';d.error=String(e);say('HOLD · '+e)}
  $('tap').hidden=true;
  $('save').hidden=$('again').hidden=false;
  $('save').onclick=()=>{
    const a=document.createElement('a');
    a.href=url(JSON.stringify(d),'application/json');a.download='FirstMove-R83-'+order+'-'+d.id+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  };
}
$('a').onclick=()=>run('A');$('b').onclick=()=>run('B');$('again').onclick=()=>location.reload();
