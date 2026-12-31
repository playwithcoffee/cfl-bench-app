import * as C from './cal_abi_constants.js';

const bytes = 4160, limit = 1024;
const fields = ['opcode','sampleOffset','targetId','valueU32','tweenMs','curveType','flags','auxU32'];
const maxima = [255,127,65535,4294967295,65535,255,255,4294967295];
const codes = new Set(Object.entries(C).filter(([k])=>k.startsWith('CMD_')).map(([,v])=>v));
function snapshot(c) {
  const values = fields.map(k=>c?.[k] ?? 0);
  if (!Number.isInteger(c?.opcode) || !codes.has(values[0]) ||
      values.some((v,i)=>!Number.isInteger(v)||v<0||v>maxima[i])) throw Error('invalid command');
  return values;
}
function disconnect(n) {
  if (!n) return;
  n.onprocessorerror = n.port.onmessage = n.port.onmessageerror = null;
  try { n.disconnect(); } finally { n.port.close(); }
}
export class ChaplinHostBridge {
  constructor(adapter, options={}) {
    this.adapter=adapter;
    this.options=options;
    this.timeout=options.timeoutMs??5000;
    this.state='idle';
    this.epoch=0;
    this.next=1;
    this.queue=[];
    this.live=new Map();
    this.retiring=new Set();
  }
  async compileModule() {
    if (this.module) return this.module;
    if(!this.abort)this.abort=new AbortController();
    const r=await fetch(this.options.wasmUrl,{cache:'no-store',signal:this.abort.signal});
    if (!r.ok) throw Error('WASM HTTP '+r.status);
    return WebAssembly.compile(await r.arrayBuffer());
  }
  start() {
    if (this.state==='closing') return Promise.reject(Error('closing'));
    if (this.started) return this.started;
    this.state='starting';
    const epoch=++this.epoch;
    this.seq=0;
    this.buffer=new ArrayBuffer(bytes);
    this.abort=new AbortController();
    const started=this.started=new Promise((resolve,reject)=>{this.ready=resolve;this.reject=reject;});
    this.watch('startup');
    this.open(epoch).catch(e=>{if(epoch===this.epoch)this.fail(e);});
    return started;
  }
  async open(epoch) {
    const [ctx,mod]=await Promise.all([this.adapter.activate(),this.compileModule()]);
    if (epoch!==this.epoch) return;
    if (!ctx.audioWorklet) throw Error('AudioWorklet unavailable');
    this.module=mod;
    const n=await this.adapter.attachWorklet(this.options.workletUrl,'chaplin-audio-processor',{
      numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],
      processorOptions:{epoch,wasmModule:mod,useSab:false,initFlags:this.options.initFlags??0,seed:42}
    });
    if (epoch!==this.epoch) return disconnect(n);
    this.node=n;
    n.onprocessorerror=n.port.onmessageerror=()=>{if(epoch===this.epoch)this.fail(Error('processor fault'));};
    n.port.onmessage=({data})=>{
      if(epoch!==this.epoch)return;
      try { this.receive(data,ctx); } catch(e) { this.fail(e); }
    };
  }
  watch(reason) {
    clearTimeout(this.timer);
    this.timer=setTimeout(()=>this.fail(Error(reason+' timeout')),this.timeout);
  }
  receive(m,ctx) {
    if(m?.type==='error')throw Error(m.code);
    if(m?.epoch!==this.epoch)throw Error('wrong epoch');
    if(m.type==='ready' && this.state==='starting' && m.abiHash===C.CAL_ABI_HASH && m.sabActive===false){
      clearTimeout(this.timer);
      this.state='ready';
      this.ready({...m,mode:'worklet-nonsab',renderSize:ctx.renderSize??128,
        baseLatency:ctx.baseLatency??0,outputLatency:ctx.outputLatency??0,
        crossOriginIsolated:!!globalThis.crossOriginIsolated});
      return;
    }
    if(m.type==='telemetry'){
      try { this.options.onTelemetry?.(m); } catch(e){ this.callbackError=e; }
      return;
    }
    const f=this.flight;
    if(!f || m.type!=='processed' || m.seq!==this.seq || m.count!==f.length ||
       !(m.buffer instanceof ArrayBuffer) || m.buffer.resizable || m.buffer.byteLength!==bytes ||
       m.shutdown!==(f[0][0]===C.CMD_SHUTDOWN))throw Error('invalid processing receipt');
    clearTimeout(this.timer);
    for(const row of f)if(row[0]===C.CMD_NOTE_OFF)this.retiring.delete(row[7]);
    this.flight=null;
    this.buffer=m.buffer;
    if(m.shutdown)this.finish();
    else this.pump();
  }
  finish(error) {
    const result={epoch:this.epoch,status:error?'fault':'shutdown_ack',reason:error?.message,
      unsettled:[...this.retiring],active:[...this.live.keys()],pending:this.queue.length+(this.flight?.length??0)};
    ++this.epoch;
    clearTimeout(this.timer); clearTimeout(this.deadline);
    this.abort.abort();
    try { disconnect(this.node); } catch(e){result.cleanupError=String(e);}
    this.node=this.started=this.flight=null;
    this.queue.length=0; this.live.clear(); this.retiring.clear();
    this.state=error?'fault':'idle';
    this.lastSettlement=result;
    this.closed?.(result);
    this.closed=null;
    if(error){
      this.module=null;
      this.reject(error);
      try { this.options.onFault?.(result); } catch(e){ this.callbackError=e; }
    }
  }
  fail(e){this.finish(e instanceof Error?e:Error(String(e)));}
  room(n){return this.state==='ready' && this.queue.length+(this.flight?.length??0)+this.live.size+n<=limit;}
  sendCommands(list) {
    if(!Array.isArray(list)||!list.length||!this.room(list.length))return false;
    let rows;
    try { rows=Array.from(list,snapshot); } catch {return false;}
    if(rows.some(([op])=>[C.CMD_NOTE_ON,C.CMD_NOTE_OFF,C.CMD_SEEK_PANIC,C.CMD_SHUTDOWN].includes(op)))return false;
    if(!this.room(rows.length))return false;
    this.queue.push(...rows);
    return this.pump();
  }
  id(){
    while(true){
      const id=this.next;
      this.next=(id+1)>>>0 || 1;
      if(id && !this.live.has(id)&&!this.retiring.has(id))return id;
    }
  }
  noteOn(targetId,valueU32=52000){
    if(!this.room(2)||!Number.isInteger(targetId)||targetId<0||targetId>895||(targetId&255)>127||
       !Number.isInteger(valueU32)||valueU32<1||valueU32>65535)return 0;
    const id=this.id();
    this.live.set(id,targetId);
    this.queue.push(snapshot({opcode:C.CMD_NOTE_ON,targetId,valueU32,auxU32:id}));
    return this.pump()?id:0;
  }
  noteOff(id){
    if(this.state!=='ready'||!this.live.has(id))return false;
    this.queue.push(snapshot({opcode:C.CMD_NOTE_OFF,auxU32:id,targetId:this.live.get(id)&127}));
    this.live.delete(id); this.retiring.add(id);
    return this.pump();
  }
  panic(){
    if(this.state!=='ready')return false;
    for(const id of this.live.keys())if(!this.noteOff(id))return false;
    // One extra panic slot. Coalesce only consecutive panics.
    if(this.queue.at(-1)?.[0]===C.CMD_SEEK_PANIC)return true;
    if(this.queue.length+(this.flight?.length??0)>=limit+1){
      this.fail(Error("panic capacity exhausted")); return false;
    }
    this.queue.push(snapshot({opcode:C.CMD_SEEK_PANIC}));
    return this.pump();
  }
  pump(){
    if(this.flight||!this.queue.length)return true;
    try {
      if(!Number.isSafeInteger(++this.seq))throw Error('sequence exhausted');
      const buffer=this.buffer, dv=new DataView(buffer);
      // Shutdown is always a dedicated native quantum after the release drain.
      const drain=this.state==='closing' && this.queue.length>1;
      const rows=this.flight=this.queue.splice(0,Math.min(256,this.queue.length-Number(drain)));
      rows.forEach(([op,t,target,v,ms,curve,flags,id],i)=>{
        const p=64+16*i;
        dv.setUint8(p,op);dv.setUint8(p+1,t);dv.setUint16(p+2,target,true);
        dv.setUint32(p+4,v,true);dv.setUint16(p+8,ms,true);
        dv.setUint8(p+10,curve);dv.setUint8(p+11,flags);dv.setUint32(p+12,id,true);
      });
      this.watch('processing');
      this.node.port.postMessage({type:'cmdBatch',epoch:this.epoch,seq:this.seq,
        buffer,count:rows.length,byteLength:64+16*rows.length},[buffer]);
      return true;
    } catch(e){this.fail(e);return false;}
  }
  shutdown(){
    if(this.state==='closing')return this.closing;
    if(this.state==='starting')this.fail(Error('startup cancelled'));
    if(this.state!=='ready')return Promise.resolve(this.lastSettlement??{status:'idle'});
    for(const id of this.live.keys())if(!this.noteOff(id))return Promise.resolve(this.lastSettlement);
    this.state='closing';
    this.closing=new Promise(resolve=>{this.closed=resolve;});
    this.deadline=setTimeout(()=>this.fail(Error('shutdown timeout')),this.timeout);
    this.queue.push(snapshot({opcode:C.CMD_SHUTDOWN}));
    this.pump();
    return this.closing;
  }
  playLittleDj(){return this.sendCommands([{opcode:C.CMD_LAUNCH_CLIP,targetId:1},{opcode:C.CMD_TRANSPORT_STATE,flags:1}]);}
  stopLittleDj(){return this.sendCommands([{opcode:C.CMD_TRANSPORT_STATE}]);}
  triggerModalHit(){return this.sendCommands([{opcode:C.CMD_MODAL_CONTACT,valueU32:58000,auxU32:this.id()}]);}
  triggerNote(n=60){return this.noteOn(n);}
  setParam(name,v){
    if(this.state!=='ready'||!Number.isFinite(v))return false;
    const p=this.node.parameters.get(name);
    if(!p)return false;
    p.setValueAtTime(Math.max(0,Math.min(1,v)),this.adapter.currentTime());
    return true;
  }
}
