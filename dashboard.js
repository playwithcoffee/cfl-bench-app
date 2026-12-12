const byId=id=>document.getElementById(id);
const player=document.querySelector('iframe');
const progress=document.querySelector('progress');
const status=byId('status');
import * as mobile from './mobile.js';
import {validReport} from './validate.js';
import {runLab} from './lab.js';
import {profiles,plan,builds,laneFor} from './plan.js';
let report,hidden=false;
document.addEventListener('visibilitychange',()=>{ if(document.hidden) hidden=true; });
function median(values){
  const a=values.slice().sort((x,y)=>x-y);
  const mid=Math.floor(a.length/2);
  return (a[mid]+a[a.length-1-mid])/2;
}
function launch(url){
  return new Promise((resolve,reject)=>{
    function finish(error,result){
      clearTimeout(timer);
      window.removeEventListener('message',receive);
      if(error) reject(Error(error));
      else resolve(result);
    }
    function receive(e){
      if(e.source===player.contentWindow && e.origin===location.origin) finish(e.data.error,e.data.result);
    }
    const timer=setTimeout(()=>finish('Trial timed out'),45000);
    window.addEventListener('message',receive);
    player.removeAttribute('srcdoc');
    player.src=url;
  });
}
function record(r,step){
  const {n,build}=step;
  const lane=laneFor(build);
  if(hidden) throw Error('Tab hidden. Repeat with the page visible.');
  if(r.lane!==lane || r.n!==n || r.checked!==50 ||
     (lane==='hybrid' && r.checkedAfterSwitch!==50)) throw Error('Trial mismatch');
  const common=['board.html','player.js',n+'.bin'];
  const wasm=['bridge.js','compact.wasm'];
  const initial=lane==='wasm'?[...common,...wasm]:[...common,'single.js'];
  const total=lane==='hybrid'?[...initial,...wasm]:initial;
  for(const [list,expected] of [[r.initial,initial],[r.loaded,total]]){
    if(expected.some(name=>!list.some(x=>x.file===name)) || list.length!==expected.length)
      throw Error('Unexpected resources: '+list.map(x=>x.file).join(','));
  }
  const gzip=names=>names.reduce((sum,name)=>sum+report.manifest.assets['trial/'+lane+'/'+name].gzip,0);
  r.initialGzip=gzip(initial);
  r.totalGzip=gzip(total);
  for(const probe of Object.values(r.probes)){
    if(probe.us.some(x=>!Number.isFinite(x)||x<0)) throw Error('Invalid timer');
    probe.medianUs=median(probe.us);
  }
  if(lane==='hybrid'){
    const saved=r.probes.js.medianUs-r.probes.full.medianUs;
    r.estimatedFurtherReplays=saved>0?Math.ceil(r.switchMs*1000/saved):null;
  }
  report.trials.push({...r,...step});
}
function render(profile){
  const body=document.querySelector('tbody');
  body.replaceChildren();
  for(const n of [32,255]) for(const lane of builds){
    const rows=report.trials.filter(r=>r.profile===profile&&r.build===lane&&r.n===n&&r.mode==='fresh');
    if(!rows.length) continue;
    const row=body.insertRow();
    const values=[lane,n,median(rows.map(r=>r.readyProxyMs)).toFixed(1),rows[0].initialGzip,
      median(rows.map(r=>r.probes.full.medianUs)).toFixed(2)];
    for(const v of values) row.insertCell().textContent=v;
  }
}
async function offline(){
  if(!isSecureContext) return {skipped:'insecure'};
  if(!navigator.serviceWorker || !globalThis.caches) return {skipped:'unsupported'};
  const reg=await navigator.serviceWorker.register('./offline/sw.js',{scope:'./offline/'});
  for(let i=0;i<150 && reg.active?.state!=='activated';i++) await new Promise(r=>setTimeout(r,100));
  if(reg.active?.state!=='activated') throw Error('Cache worker did not activate');
  const result=await launch('./offline/index.html');
  byId('offline').hidden=false;
  return result;
}
byId('run').onclick=async()=>{
  hidden=document.hidden;
  byId('run').disabled=byId('save').disabled=true;
  const rounds=Number(byId('rounds').value);
  report={schema:6,transport:'github-pages',profiles,completed:[],status:'INCOMPLETE',started:new Date().toISOString(),agent:navigator.userAgent,
    label:byId('label').value,cores:navigator.hardwareConcurrency,viewport:[innerWidth,innerHeight],
    rounds,trials:[]};
  progress.value=0;
  progress.max=rounds*80+2;
  document.querySelector('tbody').replaceChildren();
  let lock;
  try{
    byId('coverage').textContent='';
    mobile.prepare(report);
    try{lock=await navigator.wakeLock?.request('screen');}catch{}
    report.wakeLockGranted=Boolean(lock);
    if(!isSecureContext || !navigator.serviceWorker) throw Error('Open in a browser with HTTPS and service workers enabled.');
    const reg=await navigator.serviceWorker.register('./trial/delay.js',{scope:'./trial/'});
    for(let i=0;i<200 && reg.active?.state!=='activated';i++) await new Promise(r=>setTimeout(r,100));
    if(reg.active?.state!=='activated') throw Error('Delivery worker unavailable');
    report.simulation='First URL request per worker lifetime, 150 ms plus gzip transfer model at 1.5 Mbps';
    report.manifest=await (await fetch('./manifest.json')).json();
    let current=-1,reserve=null,url;
    function finishProfile(){
      if(current<0) return;
      if(reserve && !reserve.every(x=>x===165)) throw Error('Reserved buffer changed');
      reserve=null;
      report.completed.push(current);
    }
    for(const step of plan(rounds)){
      const {profile,n,build,mode}=step;
      const {network,reservedBytes}=profiles[profile];
      report.active=step;
      if(profile!==current){
        finishProfile();
        current=profile;
        if(reservedBytes) reserve=new Uint8Array(reservedBytes).fill(165);
        byId('profile').textContent=(network==='wifi'?'Direct':'Slow')+' · '+(reservedBytes?'8 MiB':'No buffer');
        render(profile);
      }
      if(mode==='fresh'){
        const id=crypto.getRandomValues(new Uint32Array(3)).join('-');
        url='trial/'+laneFor(build)+'/board.html?'+new URLSearchParams({n,id,build,profile:network});
      }
      status.textContent=[(progress.value+1)+' / '+(progress.max-2),network==='wifi'?'direct':'slow',reservedBytes?'8 MiB':'0 MiB',build,n,mode].join(' · ');
      record(await launch(url),step);
      progress.value++;
      render(profile);
    }
    finishProfile();
    const visible=()=>{if(hidden) throw Error('Tab hidden. Repeat with the page visible.');};
    report.active='lab';
    await runLab(report,status,visible);
    progress.value++;
    report.active='offline';
    status.textContent='Checking cache-only replay…';
    report.offline=await offline();
    visible();
    progress.value++;
    delete report.active;
    report.status='PASS';
    if(!validReport(report,report.manifest)) throw Error('Suite validation failed');
  }catch(e){
    report.status='HOLD';
    report.error=String(e);
    status.textContent=String(e);
  }finally{
    lock?.release().catch(()=>{});
    report.finished=new Date().toISOString();
    byId('save').disabled=false;
    try{
      await mobile.complete(report);
      if(report.status==='PASS') byId('coverage').textContent=report.offline.skipped?
        'Core complete · Offline skipped ('+report.offline.skipped+')':'Core and cache-only replay complete';
    }finally{
      byId('run').disabled=false;
    }
  }
};
byId('save').onclick=()=>{
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  link.download='FirstMove-R'+report.schema+'-'+report.status+'-'+Date.now()+'.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};

byId('run').disabled=false;
status.textContent='Ready · HTTPS delivery';
byId('rounds').onchange=()=>{byId('run').textContent=byId('rounds').value==='1'?'Run Quick Test':'Run Complete Suite';};
