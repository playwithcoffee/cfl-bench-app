
export const sizes=[65536,1048576],modes=['copy','transfer','resident'],jobs=8;
export const validId=x=>Number.isInteger(x)&&x>0&&x<=0xffffffff;
export const validBuffer=(b,n)=>b instanceof ArrayBuffer&&!b.resizable&&b.byteLength===n;
export const validScope=s=>s!==null&&typeof s==='object'&&Object.keys(s).length===3&&['composition','incarnation','attempt'].every(k=>Object.hasOwn(s,k)&&validId(s[k]));
export const sameScope=(a,b)=>a!==null&&typeof a==='object'&&a.composition===b.composition&&a.incarnation===b.incarnation&&a.attempt===b.attempt;
const traceShape=(v,keys,on)=>!on?v===undefined:
v!==null&&typeof v==='object'&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&Number.isFinite(v[k])&&v[k]>=0);
export class BulkChannel{
#worker;#scope;#seq=1;#pending=null;#state='new';#size;#mode;#revision;#facts=[];#attempt=null;#verify;#limit;#trace;
constructor(worker,scope,revision,size,mode,verify,limit=jobs,trace=false){
if(typeof trace!=='boolean'||![jobs,32].includes(limit)||!validScope(scope)||typeof verify!=='function'||!sizes.includes(size)||!modes.includes(mode)||!/^[a-f0-9]{40}$/.test(revision))throw Error('PROFILE');
this.#worker=worker;this.#verify=verify;this.#limit=limit;this.#trace=trace;this.#scope=Object.freeze({...scope});this.#revision=revision;this.#size=size;this.#mode=mode;
worker.onmessage=e=>this.#receive(e.data);worker.onerror=()=>this.#gate('worker_error');worker.onmessageerror=()=>this.#gate('message_error');
}
get facts(){return this.#facts.slice()}
#gate(reason){
if(this.#state==='gated'||this.#state==='closed')return;
const p=this.#pending;this.#pending=null;this.#state='gated';
const attempt=this.#attempt?{...this.#attempt}:null;
this.#facts.push({sequence:this.#seq,reason,outcome:attempt?.verified?'verified_result':attempt?.installationObserved?'installation_observed':attempt?.payloadSendAttempted?'indeterminate':'not_issued',settlement:attempt?.phase==='ack'?'indeterminate':'not_confirmed',attempt,terminationRequested:true,remoteCleanup:'unconfirmed',creditReusable:false});
if(p){clearTimeout(p.timer);p.reject(Error(reason))}
this.#worker.onmessage=this.#worker.onerror=this.#worker.onmessageerror=null;this.#worker.terminate();
}
#receive(d){
if(!sameScope(d,this.#scope))return;
if(Number.isInteger(d.sequence)&&d.sequence<this.#seq)return;
const p=this.#pending;
if(!p||d.sequence!==this.#seq||d.kind!==p.kind){this.#gate('unexpected_reply');return}
this.#pending=null;clearTimeout(p.timer);p.resolve(d);
}
#exchange(kind,reply,fields={},transfer=[]){
if(this.#pending||['gated','closed'].includes(this.#state))throw Error('CHANNEL_STATE');
return new Promise((resolve,reject)=>{
this.#pending={kind:reply,resolve,reject,timer:setTimeout(()=>this.#gate('deadline'),15000)};
try{this.#worker.postMessage({kind,...this.#scope,sequence:this.#seq,...fields},transfer)}
catch{this.#gate('send_uncertain')}
});
}
#require(ok,label){if(this.#state==='gated'||this.#state==='closed')throw Error('CHANNEL_GATED');if(!ok){this.#gate(label);throw Error(label)}}
async start(){
if(this.#state!=='new')throw Error('START_STATE');
this.#state='starting';
const r=await this.#exchange('boot','ready',{revision:this.#revision,protocol:4,size:this.#size,mode:this.#mode,...(this.#limit===jobs?{}:{jobLimit:this.#limit}),...(this.#trace?{traceVersion:1}:{})});
this.#require(r.revision===this.#revision&&r.protocol===4&&r.language===202302&&r.context==='DedicatedWorker'&&r.size===this.#size&&r.mode===this.#mode&&(this.#limit===jobs?r.jobLimit===undefined:r.jobLimit===this.#limit)&&(this.#trace?r.traceVersion===1:r.traceVersion===undefined),'READY');
this.#state='ready';return r;
}
async operation(op,buffer,salt,now){
if(this.#state!=='ready')throw Error('OP_STATE');
const install=op==='install',resident=this.#mode==='resident';
const inputBytes=install||!resident?this.#size:0,outputBytes=install?0:this.#size;
if((install&&(!resident||this.#seq!==1))||(!install&&op!=='transform')||(!install&&resident&&this.#seq===1)||
this.#seq>this.#limit+(resident?1:0)||!Number.isInteger(salt)||salt<0||salt>255||
(inputBytes? !validBuffer(buffer,inputBytes):buffer!==null))throw Error('INPUT');
this.#state='busy';this.#attempt={op,inputBytes,outputBytes,salt,phase:'prepare',inputDetached:null,payloadSendAttempted:false,resultReceived:false,verified:false,installationObserved:false};
const t=now(),g=await this.#exchange('prepare','grant',{op,inputBytes,outputBytes,salt});
const prepareRoundTripMs=this.#trace?now()-t:0;
this.#require(traceShape(g.trace,['nativePrepareCallMs'],this.#trace),'TRACE_GRANT');
this.#require(g.inputBytes===inputBytes&&g.outputBytes===outputBytes&&g.slots===1,'GRANT');
const probeStart=this.#trace?now():0;
const control=await this.#exchange('probe','control');
const probeRoundTripMs=this.#trace?now()-probeStart:0;
this.#require(traceShape(control.trace,['nativeProbeCallMs'],this.#trace),'TRACE_CONTROL');
this.#require(control.phase==='granted'&&control.slots===1&&control.inputBytes===inputBytes&&control.outputBytes===outputBytes&&control.available===0,'CONTROL');
const moving=inputBytes>0&&this.#mode!=='copy';
this.#attempt.phase='payload';this.#attempt.payloadSendAttempted=true;
const s=now(),response=this.#exchange('payload','result',{op,buffer,salt},moving?[buffer]:[]);
const sendMs=now()-s,detached=inputBytes?buffer.byteLength===0:null;
this.#attempt.inputDetached=detached;
if(inputBytes&&detached!==moving){this.#gate('DETACH');await response;throw Error('DETACH')}
const r=await response;const payloadRoundTripMs=this.#trace?now()-s:0;this.#require(true,'CURRENT');this.#attempt.phase='result';this.#attempt.resultReceived=true;
this.#require(r.op===op&&r.inputBytes===inputBytes&&r.outputBytes===outputBytes&&
Number.isFinite(r.inputCopyMs)&&r.inputCopyMs>=0&&Number.isFinite(r.nativeWallMs)&&r.nativeWallMs>=0&&
Number.isFinite(r.outputCopyMs)&&r.outputCopyMs>=0&&
(install?r.buffer===null:validBuffer(r.buffer,outputBytes))&&
r.outputDetached==null,'RESULT');
this.#require(traceShape(r.trace,['workerPayloadMs'],this.#trace),'TRACE_RESULT');
const verifyStart=now();
if(!install){let verified=false;try{verified=this.#verify(new Uint8Array(r.buffer),salt)===true}catch{this.#gate('VERIFIER_ERROR');throw Error('VERIFIER_ERROR')}
this.#require(verified,'CONTENT');}
else this.#attempt.installationObserved=true;
r.buffer=null;buffer=null;
this.#attempt.verified=!install;this.#attempt.phase='ack';
const verifyMs=now()-verifyStart,ackStart=now();
const ack=await this.#exchange('ack','settled',{op,inputBytes,outputBytes});
const ackRoundTripMs=this.#trace?now()-ackStart:0;
this.#require(traceShape(ack.trace,['nativeSettleCallMs','workerResultPostMs'],this.#trace),'TRACE_SETTLED');
this.#require(ack.op===op&&ack.inputBytes===inputBytes&&ack.outputBytes===outputBytes&&ack.slots===0&&
ack.residentBytes===(resident?this.#size:0)&&ack.outputDetached===(install?null:this.#mode!=='copy'),'SETTLEMENT');
const row={sequence:this.#seq,op,salt,inputBytes,outputBytes,inputDetached:detached,outputDetached:ack.outputDetached,
inputCopyMs:r.inputCopyMs,nativeWallMs:r.nativeWallMs,outputCopyMs:r.outputCopyMs,sendMs,verifyMs,
settleMs:now()-ackStart,wallMs:now()-t,residentBytes:ack.residentBytes,controlObserved:true,verified:!install,installed:install,settled:true};
if(this.#trace){
const trace={prepareRoundTripMs,probeRoundTripMs,payloadRoundTripMs,ackRoundTripMs,...g.trace,...control.trace,...r.trace,...ack.trace};
this.#require(traceShape(trace,['prepareRoundTripMs','probeRoundTripMs','payloadRoundTripMs','ackRoundTripMs','nativePrepareCallMs','nativeProbeCallMs','workerPayloadMs','nativeSettleCallMs','workerResultPostMs'],true),'TRACE_LOCAL');
row.trace=trace;
}
this.#facts.push(row);this.#attempt=null;++this.#seq;this.#state='ready';return row;
}
async close(now=()=>performance.now()){
if(this.#state!=='ready')throw Error('CLOSE_STATE');
const t=this.#trace?now():0;
const r=await this.#exchange('close','closed');
const closeRoundTripMs=this.#trace?now()-t:0;
this.#require(traceShape(r.trace,['nativeCloseCallMs'],this.#trace),'TRACE_CLOSE');
this.#require(!this.#trace||(Number.isFinite(closeRoundTripMs)&&closeRoundTripMs>=0),'TRACE_CLOSE_LOCAL');
this.#require(r.residentBytes===0&&r.slots===0&&r.nativeClear===true,'CLOSE');
this.#state='closed';this.#worker.onmessage=this.#worker.onerror=this.#worker.onmessageerror=null;
const endStart=this.#trace?now():0;this.#worker.terminate();
return {nativeClear:true,residentBytes:0,terminationRequested:true,remoteCleanup:'unconfirmed',
...(this.#trace?{trace:{closeRoundTripMs,nativeCloseCallMs:r.trace.nativeCloseCallMs,terminationRequestCallMs:now()-endStart}}:{})};
}
abandon(){this.#gate('owner_abandoned')}
}
