import factory from './ck_worker_bootstrap.mjs';
import {revision,protocol} from './profile.mjs';
import {sizes,modes,jobs,validId,validBuffer,sameScope} from './bulk_channel.mjs';
let scope=null,seq=1,phase='new',size=0,mode='',instance=null,grant=null,resident=false,detached=null,limit=jobs,trace=false,resultPostMs=0;
const send=(kind,fields={},transfer=[])=>self.postMessage({kind,...scope,sequence:seq,...fields},transfer);
function gate(reason){phase='gated';try{send('fault',{reason})}catch{}}
self.onmessage=async ({data:d})=>{
if(phase==='gated'||phase==='closed')return;
if(phase==='new'){
if(d?.kind!=='boot'||d.sequence!==1||![d.composition,d.incarnation,d.attempt].every(validId))return;
scope={composition:d.composition,incarnation:d.incarnation,attempt:d.attempt};phase='starting';
try{
if(d.revision!==revision||d.protocol!==protocol||protocol!==4||!sizes.includes(d.size)||!modes.includes(d.mode)||
!(self instanceof DedicatedWorkerGlobalScope))throw Error('BOOT');
if(d.jobLimit!==undefined&&d.jobLimit!==32)throw Error('JOB_LIMIT');
limit=d.jobLimit===undefined?jobs:d.jobLimit;
if(d.traceVersion!==undefined&&d.traceVersion!==1)throw Error('TRACE_VERSION');
trace=d.traceVersion===1;
instance=await factory();
if(phase!=='starting')return;
if(instance.UTF8ToString(instance._ck_bulk_revision(),41)!==revision||instance._ck_bulk_language()!==202302||instance._ck_bulk_protocol()!==4||instance._ck_bulk_profile_abi()!==2||instance._ck_bulk_job_limit()!==limit)throw Error('NATIVE_ID');
if(instance._ck_bulk_admit(scope.composition,scope.incarnation,scope.attempt,d.size,modes.indexOf(d.mode))!==1)throw Error('NATIVE_SCOPE');
size=d.size;mode=d.mode;phase='ready';
send('ready',{revision,protocol,language:202302,context:'DedicatedWorker',size,mode,...(limit===jobs?{}:{jobLimit:limit}),...(trace?{traceVersion:1}:{})});
}catch(e){gate(String(e))}
return;
}
if(!sameScope(d,scope)||d.sequence<seq)return;
if(d.sequence!==seq){gate('SEQUENCE');return}
if(phase==='starting'){gate('STARTING_MESSAGE');return}
try{
if(instance._ck_bulk_matches(scope.composition,scope.incarnation,scope.attempt)!==1)throw Error('NATIVE_SCOPE');
if(phase==='granted'&&d.kind==='probe'){
const t=trace?performance.now():0;
if(instance._ck_bulk_probe(seq)!==1)throw Error('NATIVE_PROBE');
const nativeProbeCallMs=trace?performance.now()-t:0;
send('control',{phase,slots:1,inputBytes:grant.inputBytes,outputBytes:grant.outputBytes,available:0,...(trace?{trace:{nativeProbeCallMs}}:{})});phase='observed';return;
}
if(phase==='ready'&&d.kind==='close'){
const t=trace?performance.now():0;
if(instance._ck_bulk_close(seq)!==1)throw Error('NATIVE_CLOSE');
const nativeCloseCallMs=trace?performance.now()-t:0;
resident=false;phase='closed';send('closed',{residentBytes:0,slots:0,nativeClear:true,...(trace?{trace:{nativeCloseCallMs}}:{})});return;
}
if(phase==='ready'&&d.kind==='prepare'){
const install=d.op==='install',inputBytes=install||mode!=='resident'?size:0,outputBytes=install?0:size;
if((install&&(mode!=='resident'||seq!==1||resident))||(!install&&(d.op!=='transform'||(mode==='resident'&&!resident)))||
seq>limit+(mode==='resident'?1:0)||d.inputBytes!==inputBytes||d.outputBytes!==outputBytes||
!Number.isInteger(d.salt)||d.salt<0||d.salt>255)throw Error('PREPARE');
const t=trace?performance.now():0;
if(instance._ck_bulk_prepare(seq,install?0:1,inputBytes,outputBytes,d.salt)!==1)throw Error('NATIVE_PREPARE');
const nativePrepareCallMs=trace?performance.now()-t:0;
grant={op:d.op,inputBytes,outputBytes,salt:d.salt};phase='granted';
send('grant',{inputBytes,outputBytes,slots:1,...(trace?{trace:{nativePrepareCallMs}}:{})});return;
}
if(phase==='observed'&&d.kind==='payload'){
const payloadStart=trace?performance.now():0;
const {op,inputBytes,outputBytes,salt}=grant;
if(d.op!==op||d.salt!==salt||(inputBytes?!validBuffer(d.buffer,inputBytes):d.buffer!==null))throw Error('PAYLOAD');
phase='executing';const begin=performance.now();
if(inputBytes){const heap=instance.HEAPU8,offset=instance._ck_bulk_input();
if(!Number.isInteger(offset)||offset<0||inputBytes>heap.length-offset)throw Error('INPUT_RANGE');
heap.set(new Uint8Array(d.buffer),offset);}
d.buffer=null;const inputCopyMs=performance.now()-begin;
let nativeWallMs=0,outputCopyMs=0,buffer=null;
if(op==='install'){
if(instance._ck_bulk_execute(seq)!==1)throw Error('NATIVE_INSTALL');
resident=true;
}
else{
const t=performance.now();if(instance._ck_bulk_execute(seq)!==1)throw Error('NATIVE');
nativeWallMs=performance.now()-t;
const u=performance.now(),offset=instance._ck_bulk_output();
if(!Number.isInteger(offset)||offset<0||size>instance.HEAPU8.length-offset)throw Error('OUTPUT_RANGE');
buffer=instance.HEAPU8.slice(offset,offset+size).buffer;outputCopyMs=performance.now()-u;
}
phase='result';const moving=buffer!==null&&mode!=='copy';
const workerPayloadMs=trace?performance.now()-payloadStart:0;
const postStart=trace?performance.now():0;
send('result',{op,inputBytes,outputBytes,inputCopyMs,nativeWallMs,outputCopyMs,buffer,...(trace?{trace:{workerPayloadMs}}:{})},moving?[buffer]:[]);
if(trace)resultPostMs=performance.now()-postStart;
detached=buffer===null?null:buffer.byteLength===0;
if(buffer!==null&&detached!==moving)throw Error('OUTPUT_DETACH');
return;
}
if(phase==='result'&&d.kind==='ack'){
if(d.op!==grant.op||d.inputBytes!==grant.inputBytes||d.outputBytes!==grant.outputBytes)throw Error('ACK');
const t=trace?performance.now():0;
if(instance._ck_bulk_settle(seq)!==1)throw Error('NATIVE_SETTLE');
const nativeSettleCallMs=trace?performance.now()-t:0;
send('settled',{op:grant.op,inputBytes:grant.inputBytes,outputBytes:grant.outputBytes,slots:0,
residentBytes:resident?size:0,outputDetached:detached,...(trace?{trace:{nativeSettleCallMs,workerResultPostMs:resultPostMs}}:{})});
grant=null;detached=null;seq++;phase='ready';return;
}
throw Error('PHASE');
}catch(e){gate(String(e))}
};
