import factory from './ck_engine_browser.mjs';
import {establishDirectHost} from './host/direct.mjs';
import {DisposableEntry} from './storage/opfs_entry.mjs';
import {NativeContext} from './audio/native_context.mjs';
import {createRenderer} from './renderer.mjs';
import {token,revision,kernelRevision,netEnabled} from './campaign.mjs';
const $=id=>document.getElementById(id),need=(ok,n)=>{if(!ok)throw Error(n)},eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const plain=x=>JSON.parse(JSON.stringify(x,(_,v)=>ArrayBuffer.isView(v)?Array.from(v):v));
const status=s=>{$('status').textContent=s};
const bounded=async(p,ms=15000)=>{let t;try{return await Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(Error('DEADLINE')),ms)})])}finally{clearTimeout(t)}};
let m,host,renderer,store,audio,ar,busy=false,live=false,closing=false,frameWait=null,report=null,fault=null;
let count=0;
const cmd=(op,a=0,b=0,c=0)=>m._ck_arena_command(op,a,b,c)>>>0;
const state=()=>{const packed=cmd(12);return {phase:cmd(10),revision:cmd(11),epoch:cmd(13),packed,x:packed&7,y:packed>>3&7,coins:packed>>6&31,turn:packed>>11&127,bonus:packed>>18&1,score:cmd(14)}};
const current=()=>{const f=host.host.read();need(cmd(2,f.visibility,f.focus)===0,'HOST_OBSERVE');return state()};
const eligible=()=>{const s=current();need(s.phase===1&&!document.hidden&&document.hasFocus()&&!fault,'ELIGIBILITY');return s};
const plainStatus=()=>{const s=state();$('stats').textContent='Score '+s.score+' · Turn '+s.turn+(s.coins===31?' · All collected!':'');return s};
function controls(){const s=m&&live?state():null;for(const b of document.querySelectorAll('[data-dir]'))b.disabled=busy||!s||s.phase!==1||s.coins===31||s.turn>=64||report.commands.length>=90;$('pause').disabled=busy||!s||(s.phase===1&&report.commands.length>=90);$('finish').disabled=busy||!s||s.phase!==1||count===0||closing;}
function fail(e){fault=String(e);if(report){report.status='HOLD';report.error=fault;report.residual={automaticReplay:false,automaticRollback:false,storageUncertain:store?.uncertain??null,audioUncertain:audio?.uncertain??null};$('export').hidden=false}status('HOLD: '+fault);live=false;controls();}
function observe(){if(live&&!closing)try{current();controls()}catch(e){fail(e)}}
document.addEventListener('visibilitychange',observe);window.addEventListener('focus',observe);window.addEventListener('blur',observe);
async function present(witness=false){
 const s=eligible();need(!frameWait,'DISPLAY_PENDING');
 let resolve,reject;const wait=new Promise((a,b)=>{resolve=a;reject=b});frameWait={resolve,reject};
 const begin=performance.now();const q=host.display.request();need(q.status===0,'DISPLAY_REQUEST');const d=await bounded(wait);
 need(d.status===0&&d.snapshot.outcome===2&&eq(d.request,q.request),'DISPLAY_CALLBACK');
 need(eq(s,eligible()),'DISPLAY_STALE');
 const draw=await bounded(renderer.draw(s,witness));
 report.frames.push({elapsedMs:performance.now()-begin,request:q.request,callback:d.request,draw,state:s});plainStatus();return draw;
}
function issue(op,arg,ticket=eligible()){
 const before=state(),result=cmd(op,ticket.revision,arg,ticket.epoch),after=state();
 const row={op,arg,ticket,before,result,after};report.commands.push(row);
 if(result!==0)need(eq(before,after),'REFUSAL_MUTATED');return row;
}
async function move(dir,event,kind){
 if(!event.isTrusted||busy||!live||closing||report.commands.length>=90)return;
 if(kind==='keyboard'&&event.repeat)return;
 busy=true;controls();
 try{
  const s=current();if(s.phase!==1)return;
  const r=issue(5,dir,s);report.inputs.push({kind,dir,trusted:true,pointerType:kind==='button'?(event.pointerType??'unknown'):null,command:report.commands.length-1});
  if(r.result===0){++count;await present(false)}
  else need(r.result===103,'MOVE_REFUSED');
  status(r.result===0?'Keep collecting. Finish & verify when ready.':'Blocked by wall, boundary or turn limit.');
 }catch(e){fail(e)}finally{busy=false;controls()}
}
const saveBytes=s=>{const b=new Uint8Array(16),d=new DataView(b.buffer);[0x31415243,s.packed,s.revision,s.epoch].forEach((x,i)=>d.setUint32(i*4,x,true));return b};
async function effects(){
 const f=report.effects={};const note=(k,v)=>{f[k]=plain(v);return v};
 const start=eligible(),data=saveBytes(start);
 const dir=note('dir',await bounded(store.createDirectory())),file=note('file',await bounded(store.createFile(dir.ref))),writer=note('writer',await bounded(store.openWriter(file.ref)));
 need(dir.status==='created'&&dir.sameEntry&&file.status==='created'&&file.sameEntry&&writer.status==='opened','SAVE_OPEN');
 const w=note('write',await bounded(store.writeRange(writer.lease,0,data)));need(w.status==='staged'&&w.charge.total===32,'SAVE_WRITE');
 const pub=note('published',await bounded(store.publishFixture(writer.lease)));need(pub.status==='fixture_published','SAVE_PUBLISH');
 const re=note('readback',await bounded(store.reconcile(dir.ref,data,new Uint8Array(0))));need(re.status==='expected_content'&&re.sameEntry&&eq(Array.from(re.bytes),Array.from(data)),'SAVE_READ');
 // Restore is a new local command; it never rewinds lifecycle or revision. The exact
 // checkpoint is applied after a real intervening change, using the same rule gate.
 const t=eligible();let moved=false;
 for(let d=0;d<4;d++){const r=issue(5,d,t);if(r.result===0){moved=true;break}need(r.result===103,'RESTORE_MOVE')}
 // A won or capped game can still restore its exact state as a new admitted command.
 const restored=issue(7,new DataView(re.bytes.buffer,re.bytes.byteOffset,16).getUint32(4,true));
 need(restored.result===0&&restored.after.packed===start.packed&&restored.after.revision===restored.before.revision+1,'RESTORE');
 note('checkpoint',{start,bytes:Array.from(data),interveningMove:moved,restored});
 need((note('removeFile',await bounded(store.removeFile(file.ref)))).status==='removed'&&(note('removeDir',await bounded(store.removeDirectory(dir.ref)))).status==='removed'&&store.close(),'SAVE_CLOSE');f.storageClosed=true;
 await present(false);
 const ready=audio.observe(ar);report.audioFinal=plain(ready);if(ready.status==='observed'&&ready.facts.state==='running'){
 const sample=note('sample',audio.prepareSample(ar,ready.facts.sampleRate,[new Float32Array(8)]));need(sample.status==='prepared'&&sample.verified,'AUDIO_SAMPLE');
 const clock=audio.observe(ar).facts,voice=note('voice',audio.scheduleVoice(sample.reference,clock.clockEpoch,clock.currentTime+.25,true));need(voice.status==='scheduled','AUDIO_SCHEDULE');
 const ended=note('ended',await bounded(audio.waitVoice(voice.reference)));need(ended.status==='ended'&&ended.nativeEvent,'AUDIO_END');
 need(note('voiceRetire',audio.retireVoice(voice.reference)).status==='voice_retired'&&note('sampleRetire',audio.retireSample(sample.reference)).status==='retired'&&note('audioClose',await bounded(audio.close())).status==='closed','AUDIO_CLOSE');}else{note('audioDisposition','unqualified');note('audioClose',await bounded(audio.close()));}
 const ticket=eligible();let projection=null;
 const {BulkChannel}=await bounded(import('./worker/bulk_channel.mjs'));
 const ch=new BulkChannel(new Worker(new URL('./worker/bulk_worker.mjs',import.meta.url),{type:'module'}),{composition:1,incarnation:1,attempt:1},kernelRevision,65536,'transfer',(v,s)=>{const ok=s===0&&v.length===65536&&v.every((x,i)=>x===i%17);if(ok)projection=Array.from(v.subarray(0,4));return ok});
 try{note('workerReady',await bounded(ch.start()));await bounded(ch.operation('transform',new ArrayBuffer(65536),0,()=>performance.now()));need(eq(projection,[0,1,2,3]),'WORKER');note('workerFacts',ch.facts);note('workerClose',await bounded(ch.close()))}catch(e){ch.abandon();throw e}
 if(renderer?.gpuStatus!=='webgpu'){
  if(report.gpu?.requireGpu)throw Error('WEBGPU_REQUIRED_UNAVAILABLE');
  note('computeDisposition',{status:'skipped_gpu_unavailable',reason:renderer?.gpuReason??'webgpu_unavailable'});
 }else{
  const {computeControl}=await bounded(import('./gpu/compute_control.mjs'));
  const gpu=await bounded(computeControl(x=>{f.gpu=x}),30000);
  need(gpu.cases.length===32&&gpu.cases.every(x=>x.pass),'GPU_COMPUTE');
  const owned=gpu.observations.find(x=>x.phase==='compute_owned');need(eq(owned.resultBytes.slice(0,4),[7,0,0,0]),'GPU_PROJECTION');
  const bonus=issue(8,7,ticket);need(bonus.result===0&&bonus.after.bonus===1,'BONUS');note('bonus',bonus);
 }
 if(netEnabled){
  const api=await import('./net/native_connection.mjs'),offer=api.inspectNet(token),n=new api.NativeConnection(m,token,1),intent={authorized:true,endpoint:offer.endpoint,protocol:offer.protocol,profile:offer.profile,requireNativeReceiveBackpressure:false};
  const ready=note('netReady',await bounded(n.establish(intent)));need(ready.status==='ready','NET_READY');
  const chn=note('netChannel',n.admitChannel(ready.reference,'bidirectional'));need(chn.status==='channel_admitted','NET_CHANNEL');
  const payload=saveBytes(eligible()),src=new Uint8Array(24);src.set(payload,4);note('netPayload',Array.from(payload));
  const sent=note('netSent',n.sendMessage(chn.reference,1,src,4,16,true));need(sent.status==='send_issued'&&sent.logicalPeakBytes===48,'NET_SEND');src.fill(0);
  const rec=note('netReceived',await bounded(n.waitMessage(sent.reference)));need(rec.status==='received','NET_RECEIVE');
  const r=n.readMessage(sent.reference);note('netRead',r);need(r.owned&&eq(Array.from(r.payload),Array.from(payload)),'NET_BYTES');r.payload.fill(0);
  const second=note('netSecond',n.readMessage(sent.reference));need(eq(Array.from(second.payload),Array.from(payload)),'NET_OWNERSHIP');
  need(note('netAccepted',n.acceptMessage(sent.reference)).status==='accepted'&&note('netSettled',n.settleMessage(sent.reference)).status==='settled','NET_SETTLE');
  const cl=note('netClose',await bounded(n.close(ready.reference)));need(cl.status==='closed'&&cl.wasClean&&cl.code===1000,'NET_CLOSE');
  const {reconnect}=await import('./recovery.mjs');const recovery=note('replacement',await bounded(reconnect(n,cl,()=>factory(),intent),30000));need(recovery.status==='reconnected'&&recovery.generation===2,'NET_REPLACEMENT');
 }else f.netDisposition='unavailable_static_host';
}
async function registerPwa(){
 const reg=await bounded(navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}));
 await bounded(navigator.serviceWorker.ready,60000);
 if(!navigator.serviceWorker.controller)await bounded(new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true})),60000);
 need(navigator.serviceWorker.controller&&reg.active,'PWA_CONTROL');
 return {scope:reg.scope,script:navigator.serviceWorker.controller.scriptURL};
}
$('export').onclick=e=>{if(!e.isTrusted||!report)return;const u=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='CK_E04E_BROWSER_'+token+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
try{
 m=await bounded(factory());need(cmd(15)===255,'MODEL_SELFTEST');
 if(location.search==='?offline='+token){
  report=JSON.parse(sessionStorage.getItem('ck-arena-'+token)||'null');need(report?.token===token&&report.status==='OFFLINE_PENDING','OFFLINE_RECORD');
  const probe=await fetch('./ck_engine_browser.wasm');need(probe.ok&&probe.headers.get('X-CK-Version')===report.build&&navigator.serviceWorker.controller,'CACHE_PROOF');
  report.offline={verifiedCache:true,controlled:true,modelMask:cmd(15),freshPhase:cmd(10),freshPacked:cmd(12)};
  need(report.offline.freshPhase===0&&report.offline.freshPacked===0,'OFFLINE_FRESH_INSTANCE');
  report.status=report.effects?.audioDisposition==='unqualified'?'HOLD':'CK_RC_CACHE_RELOAD_PASS';report.error=report.status==='HOLD'?'AUDIO_UNQUALIFIED':null;sessionStorage.removeItem('ck-arena-'+token);status(report.status+' — cache-controlled page and WASM reloaded. Save report.');$('export').hidden=false;
 }else{
  report={schema:'CK_E04E_R1',token,revision,kernelRevision,origin:location.origin,status:'HOLD',error:null,netEnabled,modelMask:cmd(15),commands:[],inputs:[],frames:[]};
  report.pwa=await registerPwa();
  report.build=(await fetch('./campaign.mjs')).headers.get('X-CK-Version');need(report.build,'CACHE_VERSION');
  report.platform={ua:navigator.userAgent,standalone:matchMedia('(display-mode: standalone)').matches||navigator.standalone===true,touch:navigator.maxTouchPoints,online:navigator.onLine};
  const requireGpu=new URLSearchParams(location.search).get('gpu')==='required';
  renderer=await bounded(createRenderer($('surface'),{requireGpu}),30000);
  report.gpu={backend:renderer.backend,gpuStatus:renderer.gpuStatus,gpuReason:renderer.gpuReason,requireGpu,canvasReplaced:Boolean(renderer.canvasReplaced)};
  store=new DisposableEntry(m,token,'range');const inspection=await bounded(store.inspect());need(inspection.status==='ready','STORAGE_INSPECT');report.inspection=plain(inspection);
  audio=new NativeContext(m,token,1);$('start').disabled=false;status('Ready — start game, move at least once, then finish when ready.');
  $('start').onclick=async e=>{
   if(!e.isTrusted||busy||live||closing)return;busy=true;$('start').disabled=true;
   try{
    need(store.authorize(e),'STORAGE_AUTH');
    const created=audio.construct(e);report.audioCreated=plain(created);
    const admitted=audio.admit();report.audioAdmission=plain(admitted);ar=admitted.reference;
    if(admitted.status==='admitted'&&admitted.facts.state==='suspended'){
      const b=document.createElement('button');b.textContent='Enable audio';$('start').after(b);
      const bound=audio.bindResumeButton(b,ar,async pending=>{b.disabled=true;try{report.audioResume=plain(await pending);report.afterResume=plain(audio.observe(ar));b.textContent=report.afterResume.facts?.state==='running'?'Audio enabled':'Audio unavailable — qualification HOLD';}catch(e){report.audioResume={status:'error',error:String(e)};b.textContent='Audio unavailable';}finally{b.disabled=true;$('surface').focus({preventScroll:true});}});
      if(!bound){b.disabled=true;b.textContent='Audio resume unavailable';}
    }
    $('surface').focus({preventScroll:true});host=establishDirectHost(m,$('surface'),()=>{while(host?.input.take()){}},d=>{const w=frameWait;frameWait=null;w?.resolve(d)},err=>{fault=String(err);frameWait?.reject(err);frameWait=null});
    const f=host.host.read();need(cmd(1,f.visibility,f.focus)===0,'START');live=true;report.start=state();need(report.start.phase===1,'START_ELIGIBLE');
    report.geometry=plain(host.geo.read());await present(true);status('Move with a button or arrow key. Enable audio if prompted, then finish.');
   }catch(e){fail(e)}finally{busy=false;controls()}
  };
  for(const b of document.querySelectorAll('[data-dir]'))b.onclick=e=>move(Number(b.dataset.dir),e,'button');
  window.addEventListener('keydown',e=>{const d=['ArrowUp','ArrowRight','ArrowDown','ArrowLeft'].indexOf(e.code);if(d>=0&&live){e.preventDefault();move(d,e,'keyboard')}});
  $('pause').onclick=async e=>{if(!e.isTrusted||busy||!live||(state().phase===1&&report.commands.length>=90))return;busy=true;try{const s=current(),op=s.phase===1?3:4;need(cmd(op)===0,'PAUSE_RESUME');report.commands.push({op,before:s,result:0,after:state()});if(op===4)await present(false);status(op===3?'Paused — explicit resume required.':'Resumed.')}catch(e){fail(e)}finally{busy=false;controls()}};
  $('finish').onclick=async e=>{
   if(!e.isTrusted||busy||!live||!count||closing)return;busy=true;controls();
   try{
    status('Verifying checkpoint, audio, worker and GPU…');const t0=performance.now();await effects();report.effectsMs=performance.now()-t0;
    const final=eligible(),stale=issue(5,1,{...final,revision:final.revision-1});need(stale.result===4,'STALE_GATE');
    await present(true);report.final=state();
    closing=true;need(cmd(6)===0,'ENGINE_CLOSE');report.closed=state();live=false;
    report.hostClose=host.close();need(report.hostClose.closed&&report.hostClose.terminal.errors.length===0,'HOST_CLOSE');
    report.rendererClose=await bounded(renderer.close());need(!report.rendererClose.fault,'RENDER_CLOSE');
    report.status='OFFLINE_PENDING';sessionStorage.setItem('ck-arena-'+token,JSON.stringify(report));
    
    location.replace('./index.html?offline='+token);
   }catch(e){fail(e)}finally{busy=false;controls()}
  };
 }
}catch(e){if(!report)report={schema:'CK_E04E_R1',token,revision,kernelRevision,origin:location.origin,status:'HOLD',error:null};fail(e)}
