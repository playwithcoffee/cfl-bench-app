import {run} from './checks.js'
import {pilot} from './pilot.js'
const $=id=>document.getElementById(id),sw=navigator.serviceWorker
let reason='',active=false,worker
function stage(label,n){$('stage').textContent=label;document.querySelector('progress').value=n}
function rpc(cmd,raw){
 return new Promise((resolve,reject)=>{
  const ch=new MessageChannel(),timeout=setTimeout(()=>reject(Error('Worker timeout')),10000)
  ch.port1.onmessage=({data})=>{clearTimeout(timeout);ch.port1.close();data.error?reject(Error(data.error)):resolve(data)}
  worker.postMessage({cmd,raw},[ch.port2,...(raw?[raw]:[])])
 })
}
function interrupt(msg){if(active&&!reason)reason=msg}
document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupt('Tab hidden')})
for(const k of ['error','unhandledrejection','securitypolicyviolation'])addEventListener(k,()=>interrupt(k))
$('stop').onclick=()=>interrupt('Stopped by owner')
addEventListener('pagehide',()=>{if(active)rpc('clear').catch(()=>{})})
async function init(){
 if(!isSecureContext||!sw)throw Error('Secure service worker required')
 const changed=new Promise(resolve=>sw.addEventListener('controllerchange',resolve,{once:true}))
 const reg=await sw.register('./sw.js',{type:'module',scope:'./',updateViaCache:'none'})
 if(sw.controller?.scriptURL!==new URL('sw.js',reg.scope).href)await changed
 worker=sw.controller
 if(worker?.scriptURL!==new URL('sw.js',reg.scope).href)throw Error('Reload for local worker')
 sw.addEventListener('controllerchange',()=>interrupt('Controller changed'))
 stage('Ready · choose your ZIP',0);$('start').disabled=false
}
init().catch(e=>stage(e.message,0))
$('start').onclick=async()=>{
 const f=$('file').files[0]
 if(!f||f.size!==64491)return stage('Choose the corrected 64,491-byte ZIP',0)
 if(!$('model').value.trim()||!$('conditions').value.trim())return stage('Enter device and test conditions',0)
 $('start').hidden=true;$('stop').hidden=false;active=true
 for(const i of document.querySelectorAll('input'))i.disabled=true
 const start=performance.now(),report={build:'R07-P2-R1',status:'HOLD',date:new Date().toISOString(),model:$('model').value,conditions:$('conditions').value,ua:navigator.userAgent,cores:navigator.hardwareConcurrency,reportedGiB:navigator.deviceMemory??null,display:[screen.width,screen.height,devicePixelRatio],secure:isSecureContext,delivery:'tab-bound memory worker',energy:'NOT_MEASURED',physicalRam:'NOT_MEASURED',units:'ms',package:'bb4dbfd6d435796bd1d4bc3487bf8aeaf53cc85254fb69b871a30dd48208f4b7'}
 function guard(){if(reason||document.hidden||performance.now()-start>120000)throw Error(reason||'Interrupted or time limit')}
 try{
  guard();stage('Checking private package',3)
  report.mount=await rpc('mount',await f.arrayBuffer())
  $('file').value=''
  stage('Checking all five routes',10)
  report.rows=await run('./local/s0/')
  guard()
  const receipt=await rpc('inspect')
  if(report.mount.count!==22||!receipt.complete||report.rows.length!==5||!report.rows.every((r,i)=>r.route===['X','H','XH','F','Cache'][i]&&r.status==='PASS'&&r.checks.length===[11,33,43,43,8][i]))throw Error('Correctness gate failed')
  report.correctness='PASS_138'
  await pilot('./local/',report,guard,stage)
  report.status='PASS'
 }catch(e){report.failure=String(e.message).slice(0,160)}
 finally{
  $('file').value=''
  try{report.deliveryReceipt=await rpc('clear');report.cleared=true}catch{report.cleared=false;report.status='HOLD'}
  if(reason){report.status='HOLD';report.failure=reason}
  active=false;$('stop').hidden=true
  report.elapsedMs=performance.now()-start
  stage(report.status+' · save the report',100)
  $('summary').textContent=[report.failure,...(report.rows||[]).map(r=>r.route+' '+r.status+' · '+r.checks.length),report.cleared?'Private routes cleared':'Cleanup unconfirmed'].filter(Boolean).join('\n')
  const a=$('save');a.download='PWASOME_R07_P2_R1_RETURN.json';a.href=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}));a.hidden=false
  a.click()
 }
}
