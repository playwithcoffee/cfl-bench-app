import './assets.js';
const $=id=>document.getElementById(id), say=s=>$('status').textContent=s;
const now=()=>performance.now(), frame=()=>new Promise(r=>requestAnimationFrame(r));
const out=document.querySelector('pre'),progress=document.querySelector('progress');
let hidden=false;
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
  const shell=await caches.open('firstmove83-one-shell-'+ASSETS.release);
  for(const name of Object.keys(ASSETS.files)){
    const response=await shell.match(name);
    check(response,'Offline preparation failed');
    await verify(await response.arrayBuffer(),ASSETS.files[name]);
  }
}
function play(board){
  return new Promise(resolve=>{
    const grid=$('board');
    grid.replaceChildren();
    for(let i=0;i<16;i++){
      const cell=(i>>2)*16+i%4,b=document.createElement('button');
      b.textContent=['+','●','◆'][board[cell]];
      b.tabIndex=-1;b.disabled=!!board[cell];
      if(b.disabled)b.className='marked';
      b.setAttribute('aria-label','Cell '+cell);
      b.onclick=async e=>{
        const at=now();
        check(!board[cell]);
        grid.querySelectorAll('button').forEach(v=>v.disabled=true);
        b.className='played';b.textContent='●';
        await frame();await frame();
        resolve({cell,automatic:!e.isTrusted,feedback:now()-at});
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
          response=await (await caches.open('firstmove83-one-shell-'+ASSETS.release)).match(name);
        }
        check(response?.ok,'Missing '+name);
        const bytes=await response.arrayBuffer();
        await verify(bytes,ASSETS.files[name]);
        if(mode==='first')await cache.put(name,new Response(bytes));
        load.assets.push(name);
        return map[name]=name==='32.bin'?new Uint8Array(bytes):object(bytes,name.endsWith('wasm')?'application/wasm':'text/javascript');
      }
      const [owner,runtime,x]=await Promise.all([get('cache.js').then(u=>import(u)),get('engine.js').then(u=>import(u)),get('32.bin')]);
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
        say(lane+' · Playing move 33');
        const move=play(board);
        load.readyMs=now()-t;
        await frame();
        $('board').firstElementChild.click();
        row.move=await move;
        const before=now();
        localStorage.setItem(key,JSON.stringify({cell:row.move.cell,release:ASSETS.release}));
        row.writeMs=now()-before;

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
          say('Pass '+d.order+' · '+lane+' · '+route+' · '+(pooled?'reuse':'allocate'));
          tap.hidden=false;
          tap.onpointerdown=e=>{taps.push(Math.max(0,now()-e.timeStamp));tap.textContent='Input samples · '+taps.length};
          tap.textContent='Optional · Tap to sample input delay';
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
    const backup=await caches.open('firstmove83-one-shell-'+ASSETS.release);
    const copy=await backup.match('32.bin');
    await verify(await copy.clone().arrayBuffer(),ASSETS.files['32.bin']);
    await cache.put('32.bin',copy);
    await verify(await (await cache.match('32.bin')).arrayBuffer(),ASSETS.files['32.bin']);
    row.repaired=true;
    const common=['index.html','app.js',...row.loads[0].assets];
    row.gzip=common.reduce((n,k)=>n+ASSETS.files[k].gzip,0);
    out.textContent+=lane+' · '+row.gzip+' B gzip · '+row.loads.map(l=>l.readyMs.toFixed(1)).join(' / ')+' ms\n';
  }finally{
    worker?.terminate();
    urls.forEach(u=>URL.revokeObjectURL(u));
    localStorage.removeItem(key);
    await caches.delete(key);
  }
}

const grid=$('board');
grid.style.pointerEvents='none';
for(const bit of '0010001000100100'){
  const tile=document.createElement('button');
  tile.disabled=true;tile.textContent=bit==='1'?'●':'+';
  if(bit==='1')tile.className='marked';
  grid.append(tile);
}
$('info').textContent=ASSETS.profile+' · Reports stay on your device.';
$('start').onclick=async()=>{
  $('start').hidden=true;
  $('intro').textContent='No more taps required. Keep this tab visible.';
  progress.hidden=false;
  hidden=document.hidden;
  let lock;
  const report={version:'R8.3-one',release:ASSETS.release,profile:ASSETS.profile,passes:[]};
  try{
    say('Checking offline files…');
    try{lock=await navigator.wakeLock?.request('screen')}catch{}
    await Promise.race([prepare(),new Promise((_,fail)=>setTimeout(()=>fail(Error('Offline setup timed out')),45000))]);
    for(const order of ['A','B']){
      const d={version:report.version,release:report.release,order,id:crypto.randomUUID(),agent:navigator.userAgent,started:new Date(),rows:[]};
      report.passes.push(d);
      const lanes=['js','wasm','hybrid'];
      if(order==='B')lanes.reverse();
      for(const lane of lanes){
        say('Pass '+order+' · Opening '+lane);
        await trial(d,lane);
        check(!hidden,'Page hidden');
      }
      d.status='PASS';
      if(order==='A'){
        say('Brief pause before reverse order…');
        await new Promise(r=>setTimeout(r,4000));
      }
    }
    report.status='PASS';
    say('Complete · Report ready');
  }catch(e){report.status='HOLD';report.error=String(e);say('Incomplete · '+e)}
  lock?.release().catch(()=>{});
  $('tap').hidden=true;
  grid.hidden=true;
  $('intro').textContent='Your report should download automatically. If needed, use the button below.';
  const a=document.createElement('a');
  a.href=url(JSON.stringify(report),'application/json');
  a.download='FirstMove-R83-One-'+report.status+'-'+Date.now()+'.json';
  $('save').hidden=false;
  $('save').onclick=()=>a.click();
  a.click();
};
