// Experimental OLI only. No GPU/native/provider authority. No physical extinction claim.
const U32 = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const identityFields = ['device','queue','operation','request'];
const exactOwner = x => x && identityFields.every(k => U32(x[k]));
const ownerCopy = x => Object.freeze(Object.fromEntries(identityFields.map(k=>[k,x[k]])));
const equalOwner = (a,b) => !!a && !!b && identityFields.every(k=>a[k]===b[k]);
const CLASSES = new Set(['TAIL','V','O','I','Q','EXIT']);
const clone = x => JSON.parse(JSON.stringify(x));
const fresh = () => ({ incarnation:0, state:'FREE', owner:null, demand:null, revision:0, consumed:0, attempt:false, used:false, qualifiedReturn:false, qualifiedLast:false, reason:null, postedAt:null });
export class OLI {
  #root; #epoch; #slots=[fresh(),fresh()]; #current=null; #protected=0; #gated=false; #closed=false; #channel; #dispatch; #eligible; #lab; #fault; #metrics={posts:0,deliveries:0,claims:0,releases:0,rejected:0,refunds:0,peakHeld:0,latencyMs:[]}; #events=[];
  constructor({root,epoch=1,dispatch=()=>{},eligible=()=>true,lab=false,fault=null}={}) {
    if(!U32(root)||!U32(epoch)||typeof dispatch!=='function'||typeof eligible!=='function') throw Error('bad constructor');
    this.#root=root; this.#epoch=epoch; this.#dispatch=dispatch; this.#eligible=eligible; this.#lab=lab; this.#fault=lab?fault:null;
    this.#channel=new MessageChannel();
    this.#channel.port2.onmessage=e=>this.#receive(e.data);
    this.#channel.port2.onmessageerror=()=>this.#gate('MESSAGEERROR');
    this.#channel.port2.start();
  }
  #note(code,slot=null) { if(this.#events.length<256) this.#events.push({code,slot}); return code; }
  #reject(code,slot=null) {this.#metrics.rejected++;return this.#note(code,slot);}
  #gate(code) {this.#gated=true;return this.#note(code);}
  #token(i) { return Object.freeze([this.#root,this.#epoch,i,this.#slots[i].incarnation]); }
  #match(t) { // Stable metadata only, before reading owner or obligation.
    if(!Array.isArray(t)||t.length!==4||!t.every(U32)||t[0]!==this.#root||t[1]!==this.#epoch||t[2]>1||t[3]===0) return null;
    const i=t[2],s=this.#slots[i]; return s.state!=='FREE'&&s.incarnation===t[3]?i:null;
  }
  #held() {return this.#slots.filter(s=>s.state!=='FREE').length;}
  enterProtected(){if(this.#closed)throw Error('closed');this.#protected++;}
  leaveProtected(){if(!this.#protected)throw Error('unbalanced protected guard');this.#protected--;}
  // One sticky obligation/class per slot; distinct class/identity refuses rather than overwrites.
  publish(kind,owner,cls='TAIL') {
    const i=kind==='ordinary'?0:kind==='essential'?1:-1;
    if(i<0||!exactOwner(owner)||!CLASSES.has(cls)) return this.#reject('BAD_PUBLICATION');
    if(this.#gated||this.#closed) return this.#reject('GATED');
    const s=this.#slots[i];
    if(s.state!=='FREE') {
      if(!equalOwner(owner,s.owner)||s.demand!==cls) return this.#reject('IDENTITY_OR_CLASS_CONFLICT',i);
      if(!['SCHEDULED','RUNNING','RELEASED'].includes(s.state)) return this.#reject('RETAINED_NO_REPOST',i);
      if(s.revision===3) { this.#gate('REVISION_EXHAUSTED'); return 'REVISION_EXHAUSTED'; }
      s.revision++; return this.#note('STICKY_UPDATED',i);
    }
    if(this.#current!==null) return this.#reject('CLAIM_BUSY',i);
    if(i===0&&this.#slots[1].state!=='FREE') return this.#reject('ESSENTIAL_RESERVE_HELD',i);
    if(s.incarnation===3) {this.#gate('INCARNATION_EXHAUSTED');return 'INCARNATION_EXHAUSTED';}
    Object.assign(s,{...fresh(),incarnation:s.incarnation+1,state:'SCHEDULED',owner:ownerCopy(owner),demand:cls,revision:1,attempt:true,postedAt:performance.now()});
    this.#current=i; this.#metrics.peakHeld=Math.max(this.#metrics.peakHeld,this.#held());
    // Conservatively retain the sticky demand and slot even on synthetic definite nonentry.
    if(this.#fault==='PRE_ENTRY') {this.#current=null;s.attempt=false;s.state='PRE_ENTRY_FAILED';s.reason='SYNTHETIC_PRE_ENTRY_FAILURE';this.#gate('SYNTHETIC_PRE_ENTRY_FAILURE');return 'SYNTHETIC_PRE_ENTRY_FAILURE';}
    this.#metrics.posts++;
    try {
      if(this.#fault==='AMBIGUOUS') throw Error('synthetic unknown post');
      if(this.#fault==='WITHHELD') {this.#note('SYNTHETIC_WITHHELD',i);return 'POST_RETURN_UNCONFIRMED';}
      this.#channel.port1.postMessage(this.#token(i));
      return this.#note('POST_RETURN_UNCONFIRMED',i);
    } catch {s.state='UNKNOWN';s.reason='POST_UNKNOWN';this.#current=null;this.#gate('POST_UNKNOWN');return 'POST_UNKNOWN';}
  }
  #receive(t) {
    this.#metrics.deliveries++;
    const i=this.#match(t); if(i===null)return this.#reject('STALE_OR_MALFORMED');
    const s=this.#slots[i];
    if(s.state!=='SCHEDULED'||s.used||this.#current!==i)return this.#reject('NO_UNUSED_CLAIM',i);
    let eligible=false;
    try {eligible=this.#eligible(s.owner,s.demand)===true;}catch{eligible=false;}
    if(this.#protected||this.#gated||this.#closed||!eligible) {
      s.state='DENIED';s.reason='ENTRY_DENIED';this.#current=null;return this.#gate('ENTRY_DENIED');
    }
    s.state='RUNNING';s.used=true;this.#metrics.claims++;
    if(this.#metrics.latencyMs.length<64)this.#metrics.latencyMs.push(performance.now()-s.postedAt);
    const rev=s.revision;
    // Value copies only. Dispatch is a trusted synchronous lab callback, never a provider or public plugin.
    try {const r=this.#dispatch(Object.freeze({token:this.#token(i),owner:ownerCopy(s.owner),cls:s.demand,revision:rev}));
      if(r && typeof r.then==='function')throw Error('async dispatch prohibited');
      s.consumed=rev;
    } catch {s.reason='DISPATCH_UNKNOWN';this.#gate('DISPATCH_UNKNOWN');}
    finally {s.state='RELEASED';this.#current=null;this.#metrics.releases++;this.#note(s.revision>s.consumed?'RELEASE_PENDING':'RELEASED',i);}
  }
  // Test-only injections. They exercise branches, not physical proof or real provider evidence.
  labDeliver(t){if(!this.#lab)throw Error('lab only');return this.#receive(t);}
  labMessageError(){if(!this.#lab)throw Error('lab only');return this.#gate('SYNTHETIC_MESSAGEERROR');}
  labToken(i){if(!this.#lab||![0,1].includes(i))throw Error('lab only');return this.#token(i);}
  labQualify(t,{normalReturn=false,lastAccess=false}={}){
    if(!this.#lab)throw Error('lab only');const i=this.#match(t);if(i===null)return this.#reject('NO_EXACT_RECORD');const s=this.#slots[i];
    if(s.state!=='RELEASED')return this.#reject('NO_RELEASE',i);
    s.qualifiedReturn ||= normalReturn===true;s.qualifiedLast ||= lastAccess===true;return this.#note('SYNTHETIC_EVIDENCE',i);
  }
  labRetire(t,owner){
    if(!this.#lab)throw Error('lab only');const i=this.#match(t);if(i===null)return this.#reject('NO_EXACT_RECORD');const s=this.#slots[i];
    if(this.#closed||this.#gated||this.#protected||this.#current!==null||!equalOwner(owner,s.owner)||s.state!=='RELEASED'||!s.qualifiedReturn||!s.qualifiedLast||s.reason||s.revision!==s.consumed)return this.#reject('RETIRE_DENIED',i);
    const inc=s.incarnation;this.#slots[i]={...fresh(),incarnation:inc};this.#metrics.refunds++;return this.#note('SYNTHETIC_LOGICAL_REFUND',i);
  }
  snapshot(){return clone({root:this.#root,epoch:this.#epoch,protectedDepth:this.#protected,gated:this.#gated,closed:this.#closed,current:this.#current,held:this.#held(),slots:this.#slots,metrics:this.#metrics,events:this.#events});}
  close(){this.#closed=true;this.#gated=true;this.#channel.port1.close();this.#channel.port2.close();return this.#note('CLOSED_RETAIN_CUSTODY');}
}
