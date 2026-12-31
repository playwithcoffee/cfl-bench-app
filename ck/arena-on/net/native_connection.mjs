
const protocol="chaplin-net-bn1";
export function inspectNet(run) {
const selected=/^[0-9a-f]{32}$/.test(run) &&
location.protocol==="http:" && location.hostname==="127.0.0.1" &&
/^[0-9]+$/.test(location.port) && location.pathname==="/index.html" &&
location.search==="?run="+run && !location.hash;
return Object.freeze({status:selected && isSecureContext && typeof WebSocket==="function" ?
"exposed":"unavailable",context:"Window",secure:isSecureContext,
origin:location.origin,endpoint:selected?"ws://"+location.host+"/net/"+run:null,
protocol,constructed:false,profile:"binary_ordered_message",
nativeReceiveBackpressure:"not_available",applicationReady:false});
}
export class NativeConnection {
#w; #run; #g; #offer; #socket=null; #phase="offered"; #ref=null;
#started=false; #timer=null; #deadline=0; #opened=false; #error=false;
#issue=false; #closeIssued=false; #admission=null; #terminal=null; #lateClose=null;
#readyResolve; #doneResolve; #ready; #done;
#channel=null; #channelIssued=false; #replacementIssued=false;
#closeCode=1000; #closeReason=""; #closeReasonBytes=0;
#exchange=null; #messageUsed=false; #payloadIssued=false; #payloadUnknown=false;
#capacity=false; #settledRef=null; #wake=null; #gap=null;
#unknownOutcome=null;
constructor(w,run,g) {
this.#w=w;this.#run=run;this.#g=g;this.#offer=inspectNet(run);
this.#ready=new Promise(resolve=>this.#readyResolve=resolve);
this.#done=new Promise(resolve=>this.#doneResolve=resolve);
}
get phase(){return this.#phase;}
get reference(){return this.#ref;}
get terminal(){return this.#terminal;}
get channelReference(){return this.#channel;}
get lateClose(){return this.#lateClose;}
get continuityGap(){return this.#gap;}
get unknownOutcome(){return this.#unknownOutcome;}
get uncertain(){return this.#phase==="abandoned"||this.#payloadUnknown;}
#identity(){return {run:this.#run,generation:this.#g,attempt:1};}
#publish(value){if(!this.#admission){this.#admission=Object.freeze({...this.#identity(),...value});this.#readyResolve(this.#admission);}return this.#admission;}
current(ref) {return !!ref && ref===this.#ref && this.#phase==="ready" &&
this.#socket?.readyState===WebSocket.OPEN && this.#w._ck_net_current(this.#g)===1;}
admitChannel(ref,direction) {
if(!this.current(ref))return {status:"connection_refused"};
if(direction!=="bidirectional")return {status:"direction_refused"};
if(this.#channelIssued || this.#w._ck_net_admit_channel(this.#g,1,this.#g,3)!==1)
return {status:"channel_capacity_refused"};
this.#channelIssued=true;
this.#channel=Object.freeze({...this.#identity(),channel:1,epoch:this.#g,
direction:"bidirectional",profile:"binary_ordered_message"});
return {status:"channel_admitted",reference:this.#channel,nativeChannelCreated:false,
payloadAuthorized:false,halfCloseSupported:false};
}
channelCurrent(ref,direction,epoch) {
const bits=direction==="send"?1:direction==="receive"?2:direction==="bidirectional"?3:0;
return !!ref && ref===this.#channel && epoch===ref.epoch && bits!==0 &&
this.current(this.#ref) && this.#w._ck_net_current_channel(this.#g,1,epoch,bits)===1;
}
createReplacement(w,terminal,authorized) {
if(authorized!==true)return {status:"replacement_not_authorized",nativeIssued:false};
if(!terminal || terminal!==this.#terminal || terminal.status!=="closed" ||
this.#phase!=="closed" || this.#gap || this.#replacementIssued || !w || w===this.#w ||
this.#g>=0xffffffff || (this.#channelIssued &&
this.#w._ck_net_channel_retired(this.#g,1,this.#g)!==1))
return {status:"replacement_refused",nativeIssued:false};
this.#replacementIssued=true;
return {status:"replacement_prepared",nativeIssued:false,
generation:this.#g+1,epoch:this.#g+1,owner:new NativeConnection(w,this.#run,this.#g+1)};
}
recoverUnknown(w,terminal,outcome,authorized,retainUnknown) {
const refuse=status=>({status,nativeIssued:false});
if(authorized!==true||retainUnknown!==true)return refuse("recovery_not_authorized");
if(!terminal||terminal!==this.#terminal||terminal.status!=="closed"||
terminal.nativeClosed!==true||!outcome||outcome!==this.#unknownOutcome||
this.#phase!=="closed"||!this.#payloadUnknown||this.#replacementIssued||
this.#gap||!w||w===this.#w||this.#g>=0xffffffff||
this.#w._ck_net_authorize_recovery(this.#g,this.#g,outcome.reference.occurrence)!==1)
return refuse("recovery_refused");
this.#replacementIssued=true;
return {status:"recovery_prepared",nativeIssued:false,generation:this.#g+1,epoch:this.#g+1,
retainedOldCharge:this.#w._ck_net_charged_bytes(),oldOutcomeRetained:true,
replayAuthorized:false,continuityRestored:false,
owner:new NativeConnection(w,this.#run,this.#g+1)};
}
establish(intent) {
const refusal=status=>Promise.resolve({status,nativeIssued:false});
if(this.#started)return refusal("already_attempted");
if(!intent || intent.authorized!==true)return refusal("not_authorized");
if(this.#offer.status!=="exposed" || intent.endpoint!==this.#offer.endpoint ||
intent.protocol!==protocol || intent.profile!=="binary_ordered_message" ||
intent.requireNativeReceiveBackpressure!==false)return refusal("profile_refused");
if(!Number.isSafeInteger(this.#g)||this.#g<1||this.#g>0xffffffff||
this.#w._ck_net_reserve(this.#g)!==1)return refusal("reservation_refused");
this.#started=true;this.#phase="connecting";
this.#deadline=performance.now()+8000;
try {
this.#issue=true;
const ws=new WebSocket(this.#offer.endpoint,protocol);
this.#socket=ws;
ws.addEventListener("open",e=>this.#onOpen(ws,e));
ws.addEventListener("error",e=>this.#onError(ws,e));
ws.addEventListener("close",e=>this.#onClose(ws,e));
ws.addEventListener("message",e=>{
if(this.#event(ws,e,"message") && !this.#terminal)this.#receive(e.data);
});
ws.binaryType="arraybuffer";
if(ws.binaryType!=="arraybuffer")this.#gate("binary_mode_refused");
if(this.#phase==="connecting")this.#timer=setTimeout(()=>this.#gate("attempt_expired"),8000);
} catch {
this.#gate("construction_unqualified");
if(!this.#socket)this.#abandon("construction_effect_unknown");
}
return this.#ready;
}
#event(ws,e,type){return ws===this.#socket && e.currentTarget===ws && e.isTrusted===true && e.type===type;}
#onOpen(ws,e) {
if(!this.#event(ws,e,"open") || this.#terminal)return;
this.#opened=true;
if(this.#phase==="connecting" && performance.now()>=this.#deadline)this.#gate("attempt_expired");
const qualified=ws.readyState===WebSocket.OPEN && ws.url===this.#offer.endpoint &&
ws.protocol===protocol && ws.extensions==="" && ws.binaryType==="arraybuffer";
const disposition=this.#w._ck_net_opened(this.#g,+qualified);
if(this.#phase==="connecting" && disposition===1 && qualified){
clearTimeout(this.#timer);
this.#phase="ready";this.#ref=Object.freeze({...this.#identity()});
this.#publish({status:"ready",nativeIssued:true,nativeOpen:true,reference:this.#ref,
readyState:ws.readyState,endpoint:ws.url,protocol:ws.protocol,extensions:ws.extensions,
binaryType:ws.binaryType,applicationReady:false,payloadAuthorized:false});
} else if(!this.#terminal) {
if(this.#phase==="connecting") {
this.#phase="closing";this.#publish({status:"open_unqualified",nativeIssued:true});
this.#armClose();
}
this.#requestClose();
}
}
#onError(ws,e){
if(!this.#event(ws,e,"error")||this.#terminal)return;
this.#error=true;this.#gate("native_error");
}
#armClose(){
clearTimeout(this.#timer);
this.#timer=setTimeout(()=>this.#abandon("close_deadline"),5000);
}
#requestClose(){
if(!this.#socket||this.#closeIssued)return;
const state=this.#socket.readyState;
if(state===WebSocket.CONNECTING || state===WebSocket.OPEN){
this.#closeIssued=true;
try{this.#socket.close(this.#closeCode,this.#closeReason);}catch{this.#abandon("close_issue_unknown");}
}
}
enableCapacity(ch,epoch,authorized) {
if(authorized!==true||!this.channelCurrent(ch,"bidirectional",epoch)||
this.#capacity||this.#w._ck_net_enable_capacity(this.#g,epoch)!==1)
return {status:"capacity_profile_refused"};
this.#capacity=true;
return {status:"capacity_profile_admitted",slots:1,outcomes:1,maxMessageBytes:32,
logicalLimit:96,maxOccurrences:2,highWatermark:32,lowWatermark:0,
nativeReceiveBackpressure:"not_available"};
}
capacityObservation(ch,epoch) {
if(!this.#capacity||!this.channelCurrent(ch,"bidirectional",epoch))
return {status:"capacity_observation_refused"};
return {status:"capacity_observed",outstanding:this.#w._ck_net_message_outstanding(),
chargedBytes:this.#w._ck_net_charged_bytes(),occurrence:this.#w._ck_net_occurrence(),
localCredit:!this.#messageUsed,bufferedAmount:this.#socket.bufferedAmount,
wakePending:!!this.#wake,peerReceipt:"not_established"};
}
returnCredit(ch,epoch,settled) {
const refuse=()=>Promise.resolve({status:"credit_refused"});
if(!this.#capacity||!this.channelCurrent(ch,"bidirectional",epoch)||
!settled||settled!==this.#settledRef||settled.occurrence!==1||this.#wake||
!this.#messageUsed||this.#exchange)return refuse();
const wake={id:null,start:performance.now(),polls:0,resolve:null};
const result=new Promise(resolve=>wake.resolve=resolve);this.#wake=wake;
const observe=()=>{
if(this.#wake!==wake)return;
if(!this.channelCurrent(ch,"bidirectional",epoch)||performance.now()-wake.start>=2000||wake.polls>=100){
this.#finishWake("credit_unavailable");this.#gate("credit_deadline");return;
}
++wake.polls;
const amount=this.#socket.bufferedAmount;
if(amount===0 && this.#w._ck_net_return_credit(this.#g,epoch,settled.occurrence,0)===1){
this.#messageUsed=false;this.#settledRef=null;
this.#finishWake("credit_returned",amount);return;
}
wake.id=setTimeout(observe,20);
};
wake.id=setTimeout(observe,0);
return result;
}
#finishWake(status,amount=null){
const wake=this.#wake;if(!wake)return;
this.#wake=null;clearTimeout(wake.id);
wake.resolve(Object.freeze({...this.#identity(),status,polls:wake.polls,
bufferedAmount:amount,elapsedMs:performance.now()-wake.start,
peerReceipt:"not_established",wakePending:false}));
}
sendMessage(ch,epoch,source,offset,count,authorized) {
const refused=status=>({status,nativeIssued:false});
if(authorized!==true)return refused("message_not_authorized");
if(!this.channelCurrent(ch,"send",epoch))return refused("channel_refused");
if(this.#messageUsed)return refused("message_capacity_refused");
if(!(source instanceof Uint8Array) || !(source.buffer instanceof ArrayBuffer) ||
source.buffer.resizable || source.buffer.detached || source.buffer.byteLength>128 ||
!Number.isSafeInteger(offset)||offset<0||offset>128 ||
!Number.isSafeInteger(count)||count<1||count>64 ||
this.#w._ck_net_message_shape(source.byteLength,offset,count)!==1)
return refused("payload_shape_refused");
if(this.#capacity&&count>32)return refused("byte_capacity_refused");
if(this.#socket.bufferedAmount!==0)return refused("native_buffer_refused");
let snapshot;
try{snapshot=new Uint8Array(count);snapshot.set(new Uint8Array(source.buffer,source.byteOffset+offset,count));}
catch{return refused("snapshot_refused");}
if(!this.channelCurrent(ch,"send",epoch)||this.#socket.bufferedAmount!==0||
this.#w._ck_net_reserve_message(this.#g,epoch,count)!==1)return refused("message_gate_refused");
this.#messageUsed=true;
const reference=Object.freeze({...this.#identity(),channel:1,epoch,occurrence:this.#w._ck_net_occurrence(),bytes:count});
const m={reference,snapshot,received:null,phase:"issued",deadline:performance.now()+8000,timer:null,resolve:null,promise:null};
m.promise=new Promise(resolve=>m.resolve=resolve);this.#exchange=m;
this.#payloadIssued=true;
try {
this.#socket.send(snapshot);
const expire=()=>{
if(this.#exchange!==m||m.phase!=="issued")return;
const remaining=m.deadline-performance.now();
if(remaining>0){m.timer=setTimeout(expire,Math.ceil(remaining));return;}
this.#gate("message_deadline");
};
m.timer=setTimeout(expire,8000);
return {status:"send_issued",nativeIssued:true,reference,coverage:[offset,offset+count],
snapshotBytes:count,logicalPeakBytes:count*3,logicalLimit:this.#capacity?96:192,
bufferedBefore:0,bufferedAfter:this.#socket.bufferedAmount,
peerReceipt:"not_established",remoteEffect:"not_established"};
}catch{this.#gate("send_unknown");return {status:"send_indeterminate",nativeIssued:true,reference};}
}
#receive(data){
const m=this.#exchange;
if(this.#capacity&&this.channelCurrent(this.#channel,"receive",this.#g)&&
(!(data instanceof ArrayBuffer)||data.resizable||data.detached||data.byteLength>32||
!m||m.phase!=="issued"||data.byteLength!==m.reference.bytes)){
const bytes=data instanceof ArrayBuffer?data.byteLength:null;
if(this.#w._ck_net_note_gap(this.#g,this.#g)===1){
this.#gap=Object.freeze({...this.#identity(),channel:1,epoch:this.#g,
kind:bytes!==null&&bytes>32?"oversized_native_message":"unadmitted_native_message",
observedBytes:bytes,retainedBytes:0,knownRefusedOccurrences:1,
continuity:"failed",laterCoverage:"unknown",nativeReceiveBackpressure:"not_available",
physicalMemoryBound:"not_established"});
this.#closeCode=3002;this.#closeReason="";this.#closeReasonBytes=0;
}
this.#gate("continuity_failure");return;
}
if(!m||m.phase!=="issued"||performance.now()>=m.deadline||
!this.channelCurrent(this.#channel,"receive",m.reference.epoch) ||
!(data instanceof ArrayBuffer)||data.resizable||data.detached||
data.byteLength!==m.reference.bytes){
this.#gate("receive_unqualified");return;
}
try{
const copy=new Uint8Array(new Uint8Array(data));
if((this.#capacity?this.#w._ck_net_receive_occurrence(this.#g,m.reference.epoch,m.reference.occurrence,copy.byteLength):
this.#w._ck_net_receive_message(this.#g,m.reference.epoch,copy.byteLength))!==1)
throw Error("receive gate");
clearTimeout(m.timer);m.received=copy;m.phase="received";
m.resolve(Object.freeze({status:"received",reference:m.reference,nativeReceipt:true,
bytes:copy.byteLength,owned:true,localAccepted:false,remoteEffect:"not_established"}));
}catch{this.#gate("receive_unknown");}
}
waitMessage(ref){
const m=this.#exchange;
return m&&ref===m.reference?m.promise:Promise.resolve({status:"message_refused"});
}
readMessage(ref){
const m=this.#exchange;
if(!m||ref!==m.reference||m.phase!=="received"||
!this.channelCurrent(this.#channel,"receive",ref.epoch))return {status:"message_refused"};
return {status:"read",reference:ref,bytes:m.received.byteLength,owned:true,
payload:new Uint8Array(m.received)};
}
acceptMessage(ref){
const m=this.#exchange;
if(!m||ref!==m.reference||m.phase!=="received"||
!this.channelCurrent(this.#channel,"receive",ref.epoch)||
(this.#capacity?this.#w._ck_net_accept_occurrence(this.#g,ref.epoch,ref.occurrence):
this.#w._ck_net_accept_message(this.#g,ref.epoch))!==1)return {status:"accept_refused"};
m.phase="accepted";
return {status:"accepted",reference:ref,localAccepted:true,remoteEffect:"not_established"};
}
settleMessage(ref){
const m=this.#exchange;
if(!m||ref!==m.reference||m.phase!=="accepted"||
!this.channelCurrent(this.#channel,"bidirectional",ref.epoch)||
(this.#capacity?this.#w._ck_net_settle_occurrence(this.#g,ref.epoch,ref.occurrence):
this.#w._ck_net_settle_message(this.#g,ref.epoch))!==1)return {status:"settle_refused"};
this.#exchange=null;
if(this.#capacity)this.#settledRef=ref;
return {status:"settled",reference:ref,logicalRetired:true,bytes:ref.bytes,
physicalReclaim:"not_established",remoteEffect:"not_established"};
}
#retainUnsettled(reason){
const m=this.#exchange;
if(!m||m.phase==="unknown")return;
clearTimeout(m.timer);m.phase="unknown";this.#payloadUnknown=true;
this.#unknownOutcome=Object.freeze({status:"message_unknown",reference:m.reference,reason,retained:true,
snapshotBytes:m.snapshot.byteLength,receivedBytes:m.received?.byteLength??0,
chargedBytes:this.#w._ck_net_charged_bytes(),deadlineElapsed:performance.now()>=m.deadline,
elapsedMs:performance.now()-(m.deadline-8000),nativeState:this.#socket?.readyState??null,
peerReceipt:"not_established",remoteEffect:"unknown",replayAuthorized:false});
m.resolve(this.#unknownOutcome);
}
abortOutstanding(ref){
if(!this.current(ref)||!this.#exchange)return Promise.resolve({status:"abort_refused"});
this.#gate("explicit_message_abort");return this.#done;
}
#gate(reason){
if(this.#terminal || this.#phase==="closing")return;
if(this.#phase!=="connecting"&&this.#phase!=="ready")return;
this.#finishWake("credit_gated");
this.#retainUnsettled(reason);
if(this.#w._ck_net_gate(this.#g)!==1){this.#abandon("gate_unknown");return;}
this.#phase="closing";
this.#publish({status:reason,nativeIssued:this.#issue,nativeOpen:this.#opened,applicationReady:false});
this.#armClose();this.#requestClose();
}
close(ref,code=1000,reason="") {
if(!this.current(ref))return Promise.resolve({status:"close_refused"});
if(this.#exchange)return Promise.resolve({status:"message_outstanding",nativeIssued:false});
if(!Number.isSafeInteger(code)||code<0||code>4999||typeof reason!=="string"||
reason.length>123)return Promise.resolve({status:"close_intent_refused",nativeIssued:false});
const n=new TextEncoder().encode(reason).byteLength;
if(this.#w._ck_net_close_shape(code,n)!==1)
return Promise.resolve({status:"close_intent_refused",nativeIssued:false});
this.#closeCode=code;this.#closeReason=reason;this.#closeReasonBytes=n;
this.#gate("explicit_close");return this.#done;
}
waitClosed(){return this.#done;}
#onClose(ws,e){
if(!this.#event(ws,e,"close"))return;
const facts={...this.#identity(),nativeClosed:ws.readyState===WebSocket.CLOSED,
code:e.code,wasClean:e.wasClean,reasonBytes:new TextEncoder().encode(e.reason).byteLength,
nativeError:this.#error,nativeOpen:this.#opened,closeIssued:this.#closeIssued,
payloadIssued:this.#payloadIssued,remoteEffect:"not_established",physicalReclaim:"not_established"};
if(this.#terminal){this.#lateClose=Object.freeze({...facts,authorityRestored:false});return;}
if(this.#phase==="connecting"||this.#phase==="ready"){
this.#finishWake("credit_gated");
this.#retainUnsettled("native_close");
if(this.#w._ck_net_gate(this.#g)!==1){this.#abandon("terminal_gate_unknown");return;}
this.#phase="closing";
}
if(!facts.nativeClosed||this.#w._ck_net_closed(this.#g)!==1){this.#abandon("terminal_unqualified");return;}
clearTimeout(this.#timer);this.#phase="closed";this.#ref=null;
const channelRetired=this.#channelIssued &&
this.#w._ck_net_channel_retired(this.#g,1,this.#g)===1;
if(this.#channelIssued&&!channelRetired&&!this.#payloadUnknown){this.#abandon("channel_disposition_unknown");return;}
if(!this.#payloadUnknown)this.#channel=null;
this.#publish({status:"closed_before_admission",nativeIssued:this.#issue,nativeOpen:this.#opened,applicationReady:false});
this.#terminal=Object.freeze({...facts,status:"closed",closureClass:e.wasClean?"clean":"abnormal",
channelRetired,requestedCloseCode:this.#closeIssued?this.#closeCode:null,
requestedReasonBytes:this.#closeIssued?this.#closeReasonBytes:null});
this.#socket=null;this.#doneResolve(this.#terminal);
}
#abandon(reason){
if(this.#terminal)return;
clearTimeout(this.#timer);
this.#finishWake("credit_gated");
this.#retainUnsettled(reason);
this.#w._ck_net_gate(this.#g);
this.#w._ck_net_abandon(this.#g);
this.#phase="abandoned";this.#ref=null;
this.#publish({status:reason,nativeIssued:this.#issue,applicationReady:false});
this.#terminal=Object.freeze({...this.#identity(),status:"abandoned",reason,retained:true,
closureClass:"unknown",nativeClosed:false,payloadIssued:this.#payloadIssued,physicalReclaim:"not_established"});
this.#doneResolve(this.#terminal);
}
}
