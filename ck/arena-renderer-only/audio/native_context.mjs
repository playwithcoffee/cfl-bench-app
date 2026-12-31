
const nativeCode=state=>({suspended:1,running:2,interrupted:3,closed:4})[state]??0;
export function inspectAudio() {
const eligible=isSecureContext && globalThis instanceof Window &&
(location.protocol==="https:" || ((location.origin === "https://playwithcoffee.github.io" && location.pathname.startsWith("/cfl-bench-app/ck/arena-renderer-only/"))));
return {status:eligible && typeof globalThis.AudioContext==="function"?"exposed":"unavailable",
context:"Window",origin:location.origin,secure:isSecureContext,constructed:false};
}
export class NativeContext {
#wasm;
#run;
#generation;
#native=null;
#reference=null;
#phase="offered";
#uncertain=false;
#resumeAttempt=null;
#lateResume=null;
#resumeBinding=null;
#resumeDispatch=null;
#sample=null;
#sampleRef=null;
#sampleAttempted=false;
#voice=null;
#voiceCount=0;
#lateVoice=null;
constructor(wasm,run,generation) {
if (!/^[0-9a-f]{32}$/.test(run) || ![1,2].includes(generation)) throw Error("invalid scope");
this.#wasm=wasm; this.#run=run; this.#generation=generation;
}
get phase() {return this.#phase;}
get uncertain() {return this.#uncertain;}
get reference() {return this.#reference;}
get resumeAttempt() {return this.#resumeAttempt;}
get lateResume() {return this.#lateResume;}
get sampleReference() {return this.#sampleRef;}
get voiceReference() {return this.#voice?.reference??null;}
get lateVoice() {return this.#lateVoice;}
#facts() {
const n=this.#native;
const latency=x=>Number.isFinite(x)&&x>=0?x:null;
const state=n.state, rate=n.sampleRate, time=n.currentTime;
return Object.freeze({generation:this.#generation,run:this.#run,state,sampleRate:rate,
currentTime:time,baseLatency:latency(n.baseLatency),outputLatency:latency(n.outputLatency),
maxChannelCount:n.destination.maxChannelCount,
clockEpoch:this.#generation,clockSource:"AudioContext.currentTime",
audible:"not_established",outputAuthorized:false});
}
#observe() {
const facts=this.#facts();
if (this.#wasm._ck_audio_observe(this.#generation,nativeCode(facts.state))!==1)
throw Error("state observation rejected");
return facts;
}
construct(event) {
if (this.#phase!=="offered") return {status:"already_attempted"};
if (event?.isTrusted!==true || event.type!=="click") return {status:"not_authorized"};
if (inspectAudio().status!=="exposed") return {status:"unavailable"};
const activation=navigator.userActivation?.isActive??null;
if (this.#wasm._ck_audio_reserve(this.#generation)!==1) return {status:"reservation_refused"};
this.#phase="constructing";
try {
this.#native=new AudioContext();
this.#phase="candidate";
if (this.#wasm._ck_audio_constructed(this.#generation)!==1) throw Error("construction gate");
return {status:"constructed",trustedClick:true,activationObserved:activation,
resumeIssued:false,facts:this.#observe()};
} catch(error) {
if (!this.#native) this.#phase="construction_refused";
return {status:"construction_unqualified",native:error?.name??"unknown",
handleRetained:!!this.#native};
}
}
admit() {
if (this.#phase!=="candidate" || this.#uncertain) return {status:"admission_refused"};
try {
const facts=this.#observe();
if (!Number.isFinite(facts.sampleRate)||facts.sampleRate<=0 ||
!Number.isFinite(facts.currentTime)||facts.currentTime<0 ||
!Number.isSafeInteger(facts.maxChannelCount)||facts.maxChannelCount<1 ||
this.#wasm._ck_audio_admit(this.#generation)!==1) return {status:"admission_refused",facts};
this.#phase="admitted";
this.#reference=Object.freeze({run:this.#run,generation:this.#generation});
return {status:"admitted",reference:this.#reference,facts,playbackAuthorized:false};
} catch(error) {return {status:"admission_refused",native:error?.name??"unknown"};}
}
current(ref) {
if (this.#phase!=="admitted" || this.#uncertain || !ref || ref!==this.#reference) return false;
try {
const facts=this.#observe();
if (!["suspended","running"].includes(facts.state)) this.#phase="gated";
return this.#wasm._ck_audio_current(this.#generation)===1;
}
catch {return false;}
}
observe(ref) {
if (!this.current(ref)) return {status:"stale_or_gated"};
return {status:"observed",facts:this.#facts()};
}
bindResumeButton(button,ref,onIssued) {
if (!(button instanceof HTMLButtonElement) || typeof onIssued!=="function" ||
this.#resumeBinding || this.#resumeAttempt || !this.current(ref) ||
this.#facts().state!=="suspended") return false;
const listener=event=>{
if (event.isTrusted!==true || event.type!=="click" || event.currentTarget!==button ||
this.#resumeBinding?.listener!==listener) return;
this.#unbindResume();
let pending;
this.#resumeDispatch=event;
try { pending=this.resume(ref,event); }
finally { this.#resumeDispatch=null; }
onIssued(pending);
};
this.#resumeBinding={button,listener};
button.addEventListener("click",listener);
return true;
}
#unbindResume() {
const binding=this.#resumeBinding;
if (!binding) return;
this.#resumeBinding=null;
binding.button.removeEventListener("click",binding.listener);
}
async resume(ref,event) {
if (!this.current(ref) || this.#resumeAttempt)
return {status:"resume_refused",nativeIssued:false};
if (this.#resumeDispatch===null || event!==this.#resumeDispatch ||
!(event instanceof Event) || event.isTrusted!==true || event.type!=="click" ||
event.eventPhase===0 || !(event.currentTarget instanceof HTMLButtonElement) ||
navigator.userActivation?.isActive!==true)
return {status:"activation_ineligible",nativeIssued:false};
const before=this.#observe();
if (before.state!=="suspended" ||
this.#wasm._ck_audio_begin_resume(this.#generation,1)!==1)
return {status:"resume_refused",nativeIssued:false};
this.#phase="starting";
const basis={run:this.#run,generation:this.#generation,attempt:1,
trustedClick:true,activationObserved:true,selectedSynchronousDispatch:true,beforeState:before.state,
playbackAuthorized:false,audible:"not_established"};
this.#resumeAttempt=Object.freeze({...basis,status:"attempted",nativeIssued:false});
const deadline=performance.now()+10000;
let timer;
return new Promise(resolve=>{
const expire=()=>{
if (this.#phase!=="starting") return;
if (this.#wasm._ck_audio_expire_resume(this.#generation,1)!==1) {
this.#uncertain=true;
this.#phase="resume_indeterminate";
this.#resumeAttempt=Object.freeze({...basis,status:"resume_indeterminate",nativeIssued:true});
} else {
this.#phase="resume_expired";
this.#uncertain=true;
this.#resumeAttempt=Object.freeze({...basis,status:"resume_expired",nativeIssued:true,
nativeSettled:false});
}
resolve(this.#resumeAttempt);
};
const settle=(fulfilled,error)=>{
clearTimeout(timer);
if (this.#phase==="starting" && performance.now()>=deadline) expire();
const late=this.#phase==="resume_expired";
if (!late && this.#phase!=="starting") return;
try {
const facts=this.#observe();
if (this.#wasm._ck_audio_settle_resume(this.#generation,1,fulfilled?1:0)!==1)
throw Error("resume settlement");
const running=!late && fulfilled && facts.state==="running" &&
this.#wasm._ck_audio_current(this.#generation)===1;
this.#phase=running?"admitted":"gated";
this.#uncertain=false;
const outcome=Object.freeze({...basis,status:late?"late_resume_observed":
running?"running":fulfilled?"resume_not_running":"resume_rejected",
nativeIssued:true,nativeSettled:true,nativeFulfilled:fulfilled,
native:error?.name??null,facts,admissionRestored:running});
if (late) this.#lateResume=outcome;
else {this.#resumeAttempt=outcome;resolve(outcome);}
} catch (failure) {
this.#uncertain=true;
this.#phase="resume_indeterminate";
const outcome=Object.freeze({...basis,status:"resume_indeterminate",
nativeIssued:true,nativeSettled:true,nativeFulfilled:fulfilled,
native:failure?.name??"unknown"});
if (late) this.#lateResume=outcome;
else {this.#resumeAttempt=outcome;resolve(outcome);}
}
};
try {
const nativePromise=this.#native.resume();
this.#resumeAttempt=Object.freeze({...basis,status:"attempted",nativeIssued:true});
timer=setTimeout(expire,10000);
Promise.resolve(nativePromise).then(()=>settle(true),error=>settle(false,error));
} catch(error) {settle(false,error);}
});
}
prepareSample(ref,rate,channels) {
if (!this.current(ref)) return {status:"context_refused",nativeIssued:false};
if (this.#sampleAttempted) return {status:"sample_capacity_refused",nativeIssued:false};
if (!Number.isSafeInteger(rate) || rate!==this.#native.sampleRate)
return {status:"rate_refused",nativeIssued:false};
if (!Array.isArray(channels) || channels.length<1 || channels.length>2)
return {status:"shape_refused",nativeIssued:false};
const frames=channels[0]?.length;
if (!Number.isSafeInteger(frames)||frames<1||frames>64||
this.#wasm._ck_audio_sample_shape(channels.length,frames)!==1)
return {status:"shape_refused",nativeIssued:false};
const seen=new Set();
for (const plane of channels) {
if (!(plane instanceof Float32Array) || !(plane.buffer instanceof ArrayBuffer) ||
plane.buffer.resizable || plane.buffer.detached || plane.byteOffset!==0 ||
plane.byteLength!==plane.buffer.byteLength || plane.length!==frames || seen.has(plane.buffer))
return {status:"backing_refused",nativeIssued:false};
seen.add(plane.buffer);
for (const x of plane) if (!Number.isFinite(x)||x<-1||x>1)
return {status:"value_refused",nativeIssued:false};
}
const pcmBytes=channels.length*frames*4;
if (this.#wasm._ck_audio_reserve_sample(this.#generation,channels.length,frames)!==1)
return {status:"sample_capacity_refused",nativeIssued:false};
this.#sampleAttempted=true;
let nativeIssued=false;
try {
const copies=channels.map(plane=>new Float32Array(plane));
nativeIssued=true;
const candidate=this.#native.createBuffer(copies.length,frames,rate);
this.#sample=candidate;
if (candidate.numberOfChannels!==copies.length || candidate.length!==frames ||
candidate.sampleRate!==rate) throw Error("native format mismatch");
for(let channel=0;channel<copies.length;channel++) {
candidate.copyToChannel(copies[channel],channel,0);
const actual=new Float32Array(frames);
candidate.copyFromChannel(actual,channel,0);
if (!actual.every((value,index)=>Object.is(value,copies[channel][index])))
throw Error("native copy mismatch");
}
if (!this.current(ref) || this.#wasm._ck_audio_admit_sample(this.#generation,1)!==1)
throw Error("sample admission");
this.#sampleRef=Object.freeze({run:this.#run,generation:this.#generation,token:1,
format:"planar_f32",channels:copies.length,frames,sampleRate:rate});
return {status:"prepared",nativeIssued:true,verified:true,reference:this.#sampleRef,
nativeFormat:{channels:candidate.numberOfChannels,frames:candidate.length,
sampleRate:candidate.sampleRate},coverage:[0,frames],
pcmBytes,snapshotBytes:pcmBytes,verificationBudget:pcmBytes,
logicalPeakBudget:3*pcmBytes,limit:1536,playbackAuthorized:false};
} catch(error) {
const retired=this.#wasm._ck_audio_retire_sample(this.#generation,1)===1;
if(retired){this.#sample=null;this.#sampleRef=null;}else this.#uncertain=true;
return {status:"preparation_unqualified",nativeIssued,logicalRetired:retired,
native:error?.name??"unknown",physicalReclaim:"not_established"};
}
}
sampleCurrent(ref) {
return !!ref && ref===this.#sampleRef && !!this.#sample &&
this.current(this.#reference) && this.#wasm._ck_audio_current_sample(this.#generation,1)===1;
}
readSample(ref,channel,offset,count) {
if (!this.sampleCurrent(ref)) return {status:"sample_refused"};
if (![channel,offset,count].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=64) ||
this.#wasm._ck_audio_sample_range(this.#generation,1,channel,offset,count)!==1)
return {status:"range_refused"};
try {
const samples=new Float32Array(count);
this.#sample.copyFromChannel(samples,channel,offset);
return {status:"read",channel,coverage:[offset,offset+count],actual:count,
samples,owned:true};
} catch(error) {return {status:"read_unqualified",native:error?.name??"unknown"};}
}
retireSample(ref) {
if (!ref || ref!==this.#sampleRef || this.#uncertain ||
this.#wasm._ck_audio_retire_sample(this.#generation,1)!==1)
return {status:"retire_refused"};
const pcmBytes=ref.channels*ref.frames*4;
this.#sampleRef=null;
this.#sample=null;
return {status:"retired",pcmBytes,logicalRetired:true,physicalReclaim:"not_established"};
}
scheduleVoice(sample,epoch,when,authorized) {
const refused=status=>({status,nativeIssued:false,graphIssued:false});
if (authorized!==true) return refused("playback_not_authorized");
if (!this.sampleCurrent(sample)) return refused("sample_refused");
if (this.#voice || this.#voiceCount>=2) return refused("voice_capacity_refused");
const before=this.#observe();
if (before.state!=="running") return refused("clock_not_running");
if (epoch!==before.clockEpoch) return refused("clock_epoch_refused");
if (!Number.isFinite(when) || when<=before.currentTime)
return refused("late_or_invalid_target");
if (this.#wasm._ck_audio_voice_time(before.currentTime,when)!==1)
return refused("schedule_horizon_refused");
const id=this.#voiceCount+1;
if (this.#wasm._ck_audio_reserve_voice(this.#generation,sample.token,id)!==1)
return refused("voice_capacity_refused");
this.#voiceCount=id;
const reference=Object.freeze({run:this.#run,generation:this.#generation,
voice:id,sample:sample.token,clockEpoch:epoch});
const voice={reference,when,source:null,gain:null,listener:null,phase:"reserved",
timer:null,terminal:null,stopWhen:null,deadline:null,resolve:null,promise:null};
this.#voice=voice;
voice.promise=new Promise(resolve=>{voice.resolve=resolve;});
let graphIssued=false,nativeIssued=false;
try {
graphIssued=true;
voice.source=this.#native.createBufferSource();
voice.gain=this.#native.createGain();
voice.source.buffer=this.#sample;
voice.source.loop=false;
voice.gain.gain.value=1/64;
if (voice.source.buffer!==this.#sample || voice.source.loop ||
voice.source.playbackRate.value!==1 || voice.source.detune.value!==0 ||
voice.gain.gain.value!==1/64) throw Error("graph format");
voice.listener=event=>this.#observeVoiceEnd(voice,event);
voice.source.addEventListener("ended",voice.listener);
voice.source.connect(voice.gain);
voice.gain.connect(this.#native.destination);
const issue=this.#observe();
if (!this.sampleCurrent(sample) || issue.state!=="running" ||
issue.clockEpoch!==epoch || this.#wasm._ck_audio_voice_time(issue.currentTime,when)!==1)
throw Error("schedule basis changed");
if (this.#wasm._ck_audio_issue_voice(this.#generation,id)!==1)
throw Error("voice issue gate");
voice.phase="issued";
voice.deadline=performance.now()+10000;
nativeIssued=true;
voice.source.start(when);
voice.timer=setTimeout(()=>this.#unknownVoice(voice,"ended_deadline"),10000);
return Object.freeze({status:"scheduled",reference,nativeIssued,graphIssued,
contextState:issue.state,clockSource:"AudioContext.currentTime",clockEpoch:epoch,
issueTime:issue.currentTime,targetTime:when,latestPolicy:"refuse_late",
sampleRate:sample.sampleRate,frames:sample.frames,gain:voice.gain.gain.value,
sourceLoop:false,playbackRate:1,detune:0,playbackAuthorized:true,
automation:"none",audible:"not_established",rendered:"not_established"});
} catch(error) {
if (!nativeIssued && voice.phase==="reserved") {
try {
if(voice.source && voice.listener) voice.source.removeEventListener("ended",voice.listener);
if(voice.source)voice.source.disconnect();
if(voice.gain)voice.gain.disconnect();
if(this.#wasm._ck_audio_discard_voice(this.#generation,id)!==1)throw Error("discard gate");
this.#voice=null;
return {status:"graph_unqualified",nativeIssued,graphIssued,logicalRetired:true,
native:error?.name??"unknown",physicalReclaim:"not_established"};
} catch { }
}
this.#unknownVoice(voice,"issue_or_cleanup_unknown");
return {status:"voice_indeterminate",reference,nativeIssued,graphIssued,
native:error?.name??"unknown"};
}
}
#unknownVoice(voice,reason) {
if(this.#voice!==voice || voice.terminal)return;
clearTimeout(voice.timer);
this.#wasm._ck_audio_expire_voice(this.#generation,voice.reference.voice);
this.#uncertain=true;
voice.phase="unknown";
voice.terminal=Object.freeze({status:"voice_end_unknown",reference:voice.reference,
reason,retained:true,audible:"not_established",rendered:"not_established"});
voice.resolve(voice.terminal);
}
#observeVoiceEnd(voice,event) {
if(this.#voice!==voice || event.isTrusted!==true || event.type!=="ended" ||
event.currentTarget!==voice.source)return;
if(!voice.terminal && performance.now()>=voice.deadline)this.#unknownVoice(voice,"ended_deadline");
if(voice.phase==="unknown") {
this.#lateVoice=Object.freeze({status:"late_ended_observed",reference:voice.reference,
terminalPreserved:true,authorityRestored:false,contextTime:this.#native.currentTime});
return;
}
if(voice.terminal || !["issued","stopping"].includes(voice.phase))return;
clearTimeout(voice.timer);
try {
const facts=this.#observe();
if(this.#wasm._ck_audio_end_voice(this.#generation,voice.reference.voice)!==1)
throw Error("ended gate");
voice.phase="ended";
voice.terminal=Object.freeze({status:"ended",reference:voice.reference,
nativeEvent:true,contextTime:facts.currentTime,contextState:facts.state,
targetTime:voice.when,stopTime:voice.stopWhen,
disposition:voice.stopWhen===null?"natural_end_observed":"end_after_stop_issue",
audible:"not_established",rendered:"not_established"});
voice.resolve(voice.terminal);
} catch {this.#unknownVoice(voice,"ended_observation_unknown");}
}
stopVoice(ref,when) {
const voice=this.#voice;
if(!voice || ref!==voice.reference || voice.phase!=="issued" ||
!this.sampleCurrent(this.#sampleRef))
return {status:"stop_refused",nativeIssued:false};
const now=this.#observe();
if(now.state!=="running" || !Number.isFinite(when) ||
when-now.currentTime<0.025 || when>=voice.when)
return {status:"stop_time_refused",nativeIssued:false};
if(this.#wasm._ck_audio_stop_voice(this.#generation,ref.voice)!==1)
return {status:"stop_refused",nativeIssued:false};
voice.phase="stopping";
voice.stopWhen=when;
try {
voice.source.stop(when);
return Object.freeze({status:"stop_issued",reference:ref,nativeIssued:true,
issueTime:now.currentTime,stopTime:when,targetTime:voice.when,
policy:"before_scheduled_start",automation:"none",audible:"not_established"});
} catch(error) {
this.#unknownVoice(voice,"stop_issue_unknown");
return {status:"stop_indeterminate",nativeIssued:true,native:error?.name??"unknown"};
}
}
async waitVoice(ref) {
const voice=this.#voice;
if(!voice || ref!==voice.reference)return {status:"voice_refused"};
return voice.promise;
}
retireVoice(ref) {
const voice=this.#voice;
if(!voice || ref!==voice.reference || voice.phase!=="ended" || this.#uncertain)
return {status:"voice_retire_refused"};
try {
voice.source.removeEventListener("ended",voice.listener);
voice.source.disconnect();
voice.gain.disconnect();
if(this.#wasm._ck_audio_retire_voice(this.#generation,ref.voice)!==1)
throw Error("voice retire gate");
this.#voice=null;
return {status:"voice_retired",reference:ref,disconnected:true,logicalRetired:true,
sampleRetained:this.sampleCurrent(this.#sampleRef),physicalReclaim:"not_established"};
} catch(error) {
this.#uncertain=true;
return {status:"voice_retire_indeterminate",native:error?.name??"unknown"};
}
}
async #bounded(promise) {
let timer;
try {
await Promise.race([promise,new Promise((_,reject)=>{
timer=setTimeout(()=>reject(Error("native deadline; disposition unknown")),10000);
})]);
} finally {clearTimeout(timer);}
}
async suspend(ref) {
if (!this.current(ref)||this.#wasm._ck_audio_begin_suspend(this.#generation)!==1)
return {status:"suspend_refused"};
this.#phase="suspending";
try {
await this.#bounded(this.#native.suspend());
const facts=this.#observe();
if (facts.state!=="suspended"||this.#wasm._ck_audio_suspended(this.#generation)!==1)
throw Error("suspend disposition");
this.#phase="admitted";
return {status:"suspended",nativeFulfilled:true,facts};
} catch(error) {
this.#uncertain=true;
return {status:"suspend_indeterminate",native:error?.name??"unknown"};
}
}
async close() {
if (this.#uncertain || !["candidate","admitted","gated"].includes(this.#phase) ||
this.#wasm._ck_audio_begin_close(this.#generation)!==1) return {status:"close_refused"};
const admitted=this.#reference!==null;
this.#phase="closing";
this.#unbindResume();
try {
await this.#bounded(this.#native.close());
const facts=this.#observe();
if (facts.state!=="closed"||this.#wasm._ck_audio_closed(this.#generation)!==1)
throw Error("close disposition");
this.#native=null;
this.#reference=null;
this.#phase="closed";
return {status:"closed",nativeFulfilled:true,wasAdmitted:admitted,facts,
physicalReclaim:"not_established"};
} catch(error) {
this.#uncertain=true;
return {status:"close_indeterminate",native:error?.name??"unknown"};
}
}
}

// Independent opt-in audio owner. Never borrows NativeContext's scoped sample graph.
const registrations=new WeakMap(), resumes=new WeakMap();
export class WorkletContext {
  constructor({context=null,latencyHint="interactive",renderSizeHint="hardware"}={}){
    this.context=context;
    this.owned=!context;
    this.options={latencyHint,renderSizeHint};
    this.disposed=false;
  }
  async activate(){
    if(this.disposed)throw Error("disposed");
    if(!this.context){
      const C=globalThis.AudioContext||globalThis.webkitAudioContext;
      try {this.context=new C(this.options);}
      catch {this.context=new C({latencyHint:this.options.latencyHint});}
    }
    const ctx=this.context;
    if(ctx.state!=="running"){
      if(!resumes.has(ctx)){
        const pending=Promise.resolve(ctx.resume()).finally(()=>resumes.delete(ctx));
        resumes.set(ctx,pending);
      }
      await resumes.get(ctx);
    }
    if(this.disposed||ctx.state!=="running")throw Error("audio inactive");
    return ctx;
  }
  async attachWorklet(moduleUrl,processorName,options){
    const ctx=await this.activate();
    if(!registrations.has(ctx))registrations.set(ctx,new Map());
    const modules=registrations.get(ctx);
    const url=new URL(moduleUrl,globalThis.location?.href).href;
    if(!modules.has(url)){
      const pending=ctx.audioWorklet.addModule(url).catch(e=>{modules.delete(url);throw e;});
      modules.set(url,pending);
    }
    await modules.get(url);
    if(this.disposed||ctx.state!=="running")throw Error("audio inactive");
    const node=new AudioWorkletNode(ctx,processorName,options);
    try {node.connect(ctx.destination);return node;}
    catch(e){node.disconnect();node.port.close();throw e;}
  }
  currentTime(){return this.context?.currentTime??0;}
  async dispose(){
    if(this.disposed)return;
    this.disposed=true;
    if(this.owned&&this.context&&this.context.state!=="closed")await this.context.close();
  }
}
