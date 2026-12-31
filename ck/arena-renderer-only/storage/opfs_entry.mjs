
export const classify = error => ({
NotFoundError: "missing", TypeMismatchError: "wrong_kind",
NotAllowedError: "denied", SecurityError: "denied",
NotSupportedError: "unavailable", NoModificationAllowedError: "conflict", QuotaExceededError: "quota_refused"
})[error?.name] ?? "unknown";
export class DisposableEntry {
#wasm;
#run;
#name;
#root = null;
#directory = null;
#file = null;
#dirRef = null;
#fileRef = null;
#busy = false;
#authorized = false;
#attempted = false;
#closed = false;
#uncertain = false;
#writer = null;
#probeWriter = null;
#lease = null;
#writerPhase = "idle";
#probeUsed = false;
#openingIssued = false;
#openingCanceled = false;
#issueWaiter = null;
#rangeProfile = false;
#stageSize = 0;
#fixturePublished = false;
#publicationAttempted = false;
#publishedSize = 0;
#publishedRevision = 0;
#lastPublication = null;
#publicationAttempt = null;
#pendingWrite = null;
#recoveryCount = 0;
constructor(wasm, run, profile = "lease") {
if (!["lease","range"].includes(profile)) throw Error("invalid profile");
this.#rangeProfile = profile === "range";
if (!/^[0-9a-f]{32}$/.test(run)) throw Error("invalid run");
this.#wasm = wasm;
this.#run = run;
this.#name = (this.#rangeProfile ? "ck-d04-bs3-" : "ck-d04-bs2-") + run;
}
get namespace() { return this.#name; }
get uncertain() { return this.#uncertain; }
get lastPublication() { return this.#lastPublication; }
get publicationAttempt() { return this.#publicationAttempt; }
get budget() {
const published=this.#publishedSize;
const staged=this.#pendingWrite?.target ?? (this.#writerPhase==="idle"?0:this.#stageSize);
const snapshot=this.#pendingWrite?.bytes.byteLength??0;
return Object.freeze({published,staged,snapshot,total:published+staged+snapshot,
limit:80,writerPhase:this.#writerPhase,uncertain:this.#uncertain,
physicalReclaim:"not_established"});
}
async observeQuota() {
return this.#exclusive(async () => {
if (!this.#root) return {status:"not_ready"};
const started=Date.now();
try {
if (typeof navigator.storage.estimate!=="function" ||
typeof navigator.storage.persisted!=="function")
return {status:"unavailable",grant:false};
const estimate=await navigator.storage.estimate();
const persisted=await navigator.storage.persisted();
if (!Number.isSafeInteger(estimate.usage) || !Number.isSafeInteger(estimate.quota) ||
estimate.usage<0 || estimate.quota<0 || typeof persisted!=="boolean")
return {status:"unqualified_estimate",grant:false};
return {status:"observed",origin:location.origin,usage:estimate.usage,quota:estimate.quota,
estimatedHeadroom:Math.max(0,estimate.quota-estimate.usage),persisted,
startedMs:started,observedMs:Date.now(),provenance:"browser_estimate",
grant:false,persistenceRequested:false,durability:"not_established"};
} catch(error) { return {status:classify(error),native:error?.name??"unknown",grant:false}; }
});
}
get writerPhase() { return this.#writerPhase; }
get currentLease() { return this.leaseCurrent(this.#lease) ? this.#lease : null; }
async #exclusive(fn) {
if (this.#busy || this.#closed || this.#uncertain) return {status:"gated"};
this.#busy = true;
try { return await fn(); }
finally { this.#busy = false; }
}
async inspect() {
return this.#exclusive(async () => {
if (this.#root) return {status:"already_inspected"};
if (!isSecureContext || !(globalThis instanceof Window) ||
(location.protocol !== "https:" && (location.protocol !== "http:" || location.hostname !== "127.0.0.1" || !location.port)) || typeof navigator.storage?.getDirectory !== "function")
return {status:"unavailable"};
try {
const root = await navigator.storage.getDirectory();
if (root.kind !== "directory" || this.#wasm._ck_storage_open() !== 1)
return {status:"invalid_root"};
this.#root = root;
return {status:"ready", origin:location.origin, kind:root.kind, backend:"OPFS",
context:"Window", namespace:this.#name};
} catch (error) { return {status:classify(error), native:error?.name ?? "unknown"}; }
});
}
async #lookup(parent, kind, name) {
try {
const handle = kind === 1 ? await parent.getDirectoryHandle(name,{create:false}) :
await parent.getFileHandle(name,{create:false});
return {status:"found",handle};
} catch (error) { return {status:classify(error), native:error?.name ?? "unknown"}; }
}
async observeNamespace(name) {
return this.#exclusive(async () => {
if (!this.#root || name !== this.#name) return {status:"invalid_locator"};
const {status,native} = await this.#lookup(this.#root,1,name);
return {status,native};
});
}
authorize(event) {
if (!this.#root || this.#authorized || this.#attempted || this.#closed ||
this.#uncertain || this.#busy || event?.isTrusted !== true ||
event.type !== "click") return false;
this.#authorized = true;
return true;
}
async createDirectory() {
return this.#exclusive(async () => {
if (!this.#root || !this.#authorized || this.#attempted) return {status:"not_authorized"};
this.#attempted = true;
const absent = await this.#lookup(this.#root,1,this.#name);
if (absent.status !== "missing") return {status:"namespace_not_fresh", observed:absent.status};
try {
const handle = await this.#root.getDirectoryHandle(this.#name,{create:true});
const found = await this.#lookup(this.#root,1,this.#name);
if (handle.kind !== "directory" || found.status !== "found" ||
!await handle.isSameEntry(found.handle)) throw Error("directory identity");
this.#directory = handle;
const token = this.#wasm._ck_storage_admit(1);
if (token !== 1) throw Error("directory admission");
this.#dirRef = Object.freeze({run:this.#run,kind:1,token});
return {status:"created",ref:this.#dirRef,sameEntry:true};
} catch (error) {
this.#uncertain = true;
return {status:"create_indeterminate",native:error?.name ?? "unknown"};
}
});
}
current(ref) {
return !this.#closed && !this.#uncertain &&
(ref === this.#dirRef || ref === this.#fileRef) && !!ref &&
this.#wasm._ck_storage_current(ref.kind,ref.token) === 1;
}
async observeFile(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#dirRef) return {status:"stale_reference"};
const {status,native} = await this.#lookup(this.#directory,2,"entry.bin");
return {status,native};
});
}
async createFile(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#dirRef || this.#fileRef)
return {status:"invalid_scope"};
const absent = await this.#lookup(this.#directory,2,"entry.bin");
if (absent.status !== "missing") return {status:"entry_not_fresh",observed:absent.status};
try {
const handle = await this.#directory.getFileHandle("entry.bin",{create:true});
const found = await this.#lookup(this.#directory,2,"entry.bin");
if (handle.kind !== "file" || found.status !== "found" ||
!await handle.isSameEntry(found.handle)) throw Error("file identity");
const snapshot = await handle.getFile();
if (snapshot.size !== 0) throw Error("nonempty entry");
this.#file = handle;
const token = this.#wasm._ck_storage_admit(2);
if (token !== 2) throw Error("file admission");
this.#fileRef = Object.freeze({run:this.#run,kind:2,token});
return {status:"created",ref:this.#fileRef,sameEntry:true,size:snapshot.size,
writableExposed:typeof handle.createWritable === "function"};
} catch (error) {
this.#uncertain = true;
return {status:"create_indeterminate",native:error?.name ?? "unknown"};
}
});
}
async wrongKind(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#dirRef) return {status:"stale_reference"};
const {status,native} = await this.#lookup(this.#directory,1,"entry.bin");
return {status,native};
});
}
leaseCurrent(lease) {
return !this.#uncertain && !this.#closed && !!lease &&
lease === this.#lease && this.#writerPhase === "open" &&
this.#wasm._ck_storage_writer_current(lease.token) === 1;
}
waitForWriterIssue() {
if (this.#writerPhase !== "opening" || this.#uncertain) return Promise.resolve(false);
if (this.#openingIssued) return Promise.resolve(true);
if (this.#issueWaiter) return Promise.resolve(false);
return new Promise(resolve => { this.#issueWaiter = resolve; });
}
cancelOpening() {
if (this.#writerPhase !== "opening" || this.#uncertain || this.#openingCanceled)
return false;
this.#openingCanceled = true;
return true;
}
async #abortNative(token) {
if (this.#wasm._ck_storage_writer_begin_abort(token)!==1)
throw Error("abort gate failed");
this.#writerPhase = "aborting";
await this.#writer.abort("explicit discard");
this.#writer = null;
if (this.#wasm._ck_storage_writer_aborted(token)!==1)
throw Error("retire lease failed");
this.#writerPhase = "idle";
this.#lease = null;
}
async openWriter(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#fileRef) return {status:"stale_reference"};
if (this.#writerPhase !== "idle") return {status:"lease_conflict"};
const token = this.#wasm._ck_storage_begin_writer(ref.token);
if (!token) return {status:"attempt_exhausted"};
this.#writerPhase = "opening";
this.#openingIssued = this.#openingCanceled = false;
this.#stageSize = 0;
this.#publicationAttempted = false;
try {
const found = await this.#lookup(this.#directory,2,"entry.bin");
if (found.status !== "found" || !await this.#file.isSameEntry(found.handle))
throw Error("entry identity unqualified");
if (this.#openingCanceled) {
if (this.#wasm._ck_storage_writer_refused(token)!==1) throw Error("opening gate");
this.#writerPhase = "idle";
return {status:"canceled_before_open",token};
}
const opening = this.#file.createWritable({keepExistingData:false,mode:"exclusive"});
this.#openingIssued = true;
this.#issueWaiter?.(true);
this.#issueWaiter = null;
this.#writer = await opening;
if (typeof this.#writer?.abort !== "function" ||
this.#wasm._ck_storage_writer_opened(token) !== 1) throw Error("writer admission");
if (this.#openingCanceled) {
await this.#abortNative(token);
return {status:"canceled_open_aborted",token,nativeAcquired:true,
nativeFulfilled:true,publicationAttempted:false};
}
this.#lease = Object.freeze({run:this.#run,entry:ref.token,token});
this.#writerPhase = "open";
return {status:"opened",lease:this.#lease,modeRequested:"exclusive",
keepExistingData:false,nativeAcquired:true};
} catch (error) {
const status = classify(error);
if (this.#writerPhase==="opening" && this.#openingIssued && !this.#writer &&
["conflict","denied","unavailable"].includes(status) &&
this.#wasm._ck_storage_writer_refused(token)===1) {
this.#writerPhase = "idle";
return {status,token,native:error?.name??"unknown"};
}
this.#uncertain = true;
return {status:"opening_indeterminate",token,native:error?.name??"unknown"};
} finally {
this.#issueWaiter?.(false);
this.#issueWaiter = null;
}
});
}
async probeNativeConflict(lease) {
return this.#exclusive(async () => {
if (!this.leaseCurrent(lease) || this.#probeUsed) return {status:"probe_refused"};
this.#probeUsed = true;
try {
const found = await this.#lookup(this.#directory,2,"entry.bin");
if (found.status !== "found" || !await this.#file.isSameEntry(found.handle))
throw Error("entry identity unqualified");
try {
this.#probeWriter = await found.handle.createWritable({keepExistingData:false,mode:"exclusive"});
} catch (error) {
const native = error?.name??"unknown";
return {status:native==="NoModificationAllowedError"?"native_conflict":"probe_unqualified",native};
}
await this.#probeWriter.abort("unexpected duplicate opening");
this.#probeWriter = null;
return {status:"exclusive_not_qualified",extraAborted:true};
} catch (error) {
this.#uncertain = true;
return {status:"probe_indeterminate",native:error?.name??"unknown"};
}
});
}
async abortWriter(lease) {
return this.#exclusive(async () => {
if (!this.leaseCurrent(lease)) return {status:"stale_lease"};
try {
await this.#abortNative(lease.token);
return {status:"aborted",token:lease.token,nativeFulfilled:true,publicationAttempted:false};
} catch (error) {
this.#uncertain = true;
return {status:"abort_indeterminate",token:lease.token,native:error?.name??"unknown"};
}
});
}
#rangeValid(offset,count) {
return Number.isSafeInteger(offset) && Number.isSafeInteger(count) &&
offset >= 0 && count >= 0 && offset <= 64 && count <= 64 &&
this.#wasm._ck_storage_range_valid(offset,count)===1;
}
async writeRange(lease,offset,input) {
return this.#exclusive(async () => {
if (!this.#rangeProfile || this.#publicationAttempted || !this.leaseCurrent(lease))
return {status:"stale_or_invalid_lease",nativeIssued:false};
if (!(input instanceof Uint8Array) || !(input.buffer instanceof ArrayBuffer) ||
input.buffer.resizable || input.buffer.detached || input.byteOffset!==0 ||
input.byteLength!==input.buffer.byteLength)
return {status:"invalid_source",nativeIssued:false};
const count=input.byteLength;
if (!this.#rangeValid(offset,count)) return {status:"invalid_range",nativeIssued:false};
if (offset>this.#stageSize) return {status:"sparse_refused",nativeIssued:false};
if (!count) return {status:"no_data",nativeIssued:false,stagedSize:this.#stageSize};
const target=Math.max(this.#stageSize,offset+count);
const charge={published:this.#publishedSize,staged:target,snapshot:count,
total:this.#publishedSize+target+count,limit:80};
if (this.#wasm._ck_storage_budget_valid(charge.published,target,count)!==1)
return {status:"local_budget_refused",nativeIssued:false,charge};
let snapshot;
try { snapshot=new Uint8Array(input); }
catch { return {status:"invalid_source",nativeIssued:false}; }
try {
this.#pendingWrite={target,bytes:snapshot};
await this.#writer.write({type:"write",position:offset,data:snapshot});
this.#stageSize=target;
this.#pendingWrite=null;
return {status:"staged",nativeIssued:true,nativeFulfilled:true,
requested:count,stagedCoverage:[offset,offset+count],
stagedSize:this.#stageSize,publicationAttempted:false,charge};
} catch (error) {
this.#uncertain=true;
return {status:"write_indeterminate",nativeIssued:true,requested:count,
affectedRange:[offset,offset+count],native:error?.name??"unknown",
nativeClass:classify(error),charge};
}
});
}
async #publish(lease,expectedRevision,fixture) {
return this.#exclusive(async () => {
const refusal=fixture?"fixture_publish_refused":"replacement_publish_refused";
if (!this.#rangeProfile || this.#publicationAttempted ||
!this.leaseCurrent(lease) || this.#stageSize===0 ||
expectedRevision!==this.#publishedRevision ||
this.#wasm._ck_storage_publication_revision()!==expectedRevision ||
(fixture ? this.#fixturePublished : !this.#fixturePublished) ||
this.#publishedRevision>=2)
return {status:refusal,nativeIssued:false};
if (this.#wasm._ck_storage_writer_begin_publish(lease.token)!==1) {
this.#uncertain=true;
return {status:"publication_gate_failed",nativeIssued:false};
}
this.#writerPhase="publishing";
this.#publicationAttempted=true;
const basis={run:this.#run,entry:lease.entry,token:lease.token,
previousRevision:expectedRevision,stagedSize:this.#stageSize};
this.#publicationAttempt=Object.freeze({...basis,status:"attempted",nativeFulfilled:false});
let nativeFulfilled=false;
try {
await this.#writer.close();
nativeFulfilled=true;
this.#writer=null;
if (this.#wasm._ck_storage_writer_published(lease.token)!==1 ||
this.#wasm._ck_storage_publication_revision()!==expectedRevision+1)
throw Error("publication retirement");
this.#writerPhase="idle";
this.#lease=null;
this.#fixturePublished=true;
this.#publishedRevision=expectedRevision+1;
this.#publishedSize=this.#stageSize;
this.#lastPublication=Object.freeze({...basis,status:"published",
revision:this.#publishedRevision,size:this.#publishedSize,nativeFulfilled:true,
durability:"not_established"});
this.#publicationAttempt=this.#lastPublication;
return {status:fixture?"fixture_published":"replacement_published",nativeFulfilled:true,
token:lease.token,stagedSize:this.#stageSize,revision:this.#publishedRevision,
previousRevision:expectedRevision,durability:"not_established"};
} catch (error) {
this.#uncertain=true;
this.#publicationAttempt=Object.freeze({...basis,status:"indeterminate",
nativeFulfilled,native:error?.name??"unknown"});
return {status:"publication_indeterminate",nativeIssued:true,
nativeFulfilled,token:lease.token,previousRevision:expectedRevision,
native:error?.name??"unknown"};
}
});
}
publishFixture(lease) { return this.#publish(lease,0,true); }
publishReplacement(lease,expectedRevision) { return this.#publish(lease,expectedRevision,false); }
async readRange(ref,offset,count,mode,expectedRevision=undefined) {
return this.#exclusive(async () => {
if (!this.#rangeProfile || !this.current(ref) || ref!==this.#fileRef)
return {status:"stale_or_invalid_reference",nativeIssued:false};
if (this.#writerPhase!=="idle") return {status:"lease_conflict",nativeIssued:false};
if (!this.#rangeValid(offset,count)) return {status:"invalid_range",nativeIssued:false};
if (!["exact","at_most"].includes(mode)) return {status:"invalid_mode",nativeIssued:false};
if (!this.#fixturePublished) return {status:"fixture_not_published",nativeIssued:false};
if (expectedRevision!==undefined && expectedRevision!==this.#publishedRevision)
return {status:"stale_revision",nativeIssued:false};
try {
const found=await this.#lookup(this.#directory,2,"entry.bin");
if (found.status!=="found" || !await this.#file.isSameEntry(found.handle))
throw Error("entry identity");
const snapshot=await found.handle.getFile();
const size=snapshot.size;
if (!Number.isSafeInteger(size) || size<0 || size>64 || size!==this.#publishedSize)
throw Error("snapshot size unqualified");
const expected=Math.min(count,Math.max(0,size-offset));
const data=expected ? new Uint8Array(await snapshot.slice(offset,offset+expected).arrayBuffer()) :
new Uint8Array(0);
const actual=data.byteLength;
if (actual>expected) throw Error("unexpected native extent");
const eof=this.#wasm._ck_storage_eof(offset,count,actual,size)===1;
return {status:mode==="exact" && actual!==count?"incomplete":"read",
mode,requested:count,actual,size,eof,exact:actual===count,revision:this.#publishedRevision,
coverage:actual?[offset,offset+actual]:null,bytes:data};
} catch (error) {
this.#uncertain=true;
return {status:"read_indeterminate",native:error?.name??"unknown"};
}
});
}
async reconcile(ref,expected,previous) {
return this.#exclusive(async () => {
if (!this.#rangeProfile || !this.current(ref) || ref!==this.#dirRef ||
!this.#authorized || !this.#lastPublication)
return {status:"recovery_refused"};
if (this.#writerPhase!=="idle" || this.#wasm._ck_storage_writer_quiescent()!==1)
return {status:"lease_conflict"};
const valid=bytes=>bytes instanceof Uint8Array && bytes.buffer instanceof ArrayBuffer &&
!bytes.buffer.resizable && !bytes.buffer.detached && bytes.byteOffset===0 &&
bytes.byteLength===bytes.buffer.byteLength && bytes.byteLength<=64;
if (!valid(expected)||!valid(previous)) return {status:"invalid_expectation"};
if (this.#recoveryCount>=4) return {status:"observation_exhausted"};
const want=new Uint8Array(expected), prior=new Uint8Array(previous);
const equal=(a,b)=>a.length===b.length && a.every((value,i)=>value===b[i]);
if (equal(want,prior)) return {status:"ambiguous_expectation"};
++this.#recoveryCount;
const basis={origin:location.origin,namespace:this.#name,observedRevision:this.#publishedRevision,
mutationAuthorized:false,replayAuthorized:false,disposition:"observation_only"};
try {
const root=await navigator.storage.getDirectory();
if (!await this.#root.isSameEntry(root)) throw Error("root identity");
const dir=await this.#lookup(root,1,this.#name);
if (dir.status!=="found" || !await this.#directory.isSameEntry(dir.handle))
throw Error("directory identity");
const entry=await this.#lookup(dir.handle,2,"entry.bin");
if (entry.status==="missing")
return {...basis,status:"missing",native:entry.native};
if (entry.status!=="found") return {...basis,status:"unknown",native:entry.native};
if (!this.#file || !await this.#file.isSameEntry(entry.handle))
return {...basis,status:"identity_mismatch"};
const file=await entry.handle.getFile();
if (!Number.isSafeInteger(file.size)||file.size<0||file.size>64)
return {...basis,status:"extent_unqualified"};
const bytes=new Uint8Array(await file.arrayBuffer());
if (bytes.length!==file.size) return {...basis,status:"partial_unknown",actual:bytes.length,size:file.size};
return {...basis,status:equal(bytes,want)?"expected_content":equal(bytes,prior)?"previous_content":"mismatch",
sameEntry:true,size:file.size,actual:bytes.length,bytes};
} catch(error) {
return {...basis,status:"unknown",native:error?.name??"unknown"};
}
});
}
async observeEmpty(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#fileRef) return {status:"stale_reference"};
if (this.#writerPhase!=="idle") return {status:"lease_conflict"};
try {
const found = await this.#lookup(this.#directory,2,"entry.bin");
if (found.status!=="found" || !await this.#file.isSameEntry(found.handle))
throw Error("entry identity");
const snapshot = await found.handle.getFile();
return {status:"observed",size:snapshot.size,sameEntry:true};
} catch (error) {
this.#uncertain = true;
return {status:"observation_unknown",native:error?.name??"unknown"};
}
});
}
async removeFile(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#fileRef) return {status:"stale_reference"};
if (this.#writerPhase!=="idle" || this.#wasm._ck_storage_writer_quiescent()!==1)
return {status:"lease_conflict"};
try {
const found = await this.#lookup(this.#directory,2,"entry.bin");
if (found.status !== "found" || !await this.#file.isSameEntry(found.handle))
throw Error("entry not current");
await this.#directory.removeEntry("entry.bin",{recursive:false});
const absent = await this.#lookup(this.#directory,2,"entry.bin");
if (absent.status !== "missing" || this.#wasm._ck_storage_retire(2,ref.token) !== 1)
throw Error("file retirement");
this.#file = null;
this.#publishedSize = 0;
return {status:"removed",observed:absent.status};
} catch (error) {
this.#uncertain = true;
return {status:"removal_indeterminate",native:error?.name ?? "unknown"};
}
});
}
async removeDirectory(ref) {
return this.#exclusive(async () => {
if (!this.current(ref) || ref !== this.#dirRef || this.#file !== null)
return {status:"not_quiescent"};
try {
const found = await this.#lookup(this.#root,1,this.#name);
if (found.status !== "found" || !await this.#directory.isSameEntry(found.handle))
throw Error("namespace not current");
await this.#root.removeEntry(this.#name,{recursive:false});
const absent = await this.#lookup(this.#root,1,this.#name);
if (absent.status !== "missing" || this.#wasm._ck_storage_retire(1,ref.token) !== 1)
throw Error("directory retirement");
this.#directory = null;
return {status:"removed",observed:absent.status};
} catch (error) {
this.#uncertain = true;
return {status:"removal_indeterminate",native:error?.name ?? "unknown"};
}
});
}
close() {
if (this.#busy || this.#closed || this.#uncertain ||
this.#wasm._ck_storage_close() !== 1) return false;
this.#closed = true;
this.#root = null;
return true;
}
}
