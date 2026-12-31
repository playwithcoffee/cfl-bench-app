import { ChaplinHostBridge } from "../cal-worklet/chaplin_host_bridge.js";
import { ChaplinKernelAudioAdapter } from "../cal-kernel-adapter/chaplin_kernel_audio_adapter.js";
import { CalWebGpuTelemetryRenderer } from "../cal-kernel-adapter/cal_webgpu_telemetry.js";
import { ChaplinInputGuard } from "../cal-kernel-adapter/chaplin_input_guard.js";
// Physical KeyboardEvent.code mapping (immune to Shift / CapsLock / layout mutations)
const CODE_TO_SEMITONE = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14,
  KeyP: 15, Semicolon: 16, Quote: 17,
};

export class CalKernelMidiSynth {
  constructor(els,{Guard=ChaplinInputGuard,nativeContext=null,renderer=null}={}){
    this._els=els;
    this._octave=4;
    this.role=0;
    this.owners=new Map();
    this.counts=new Map();
    this.devices=new Set();
    if(nativeContext && !renderer)throw Error('Kernel consumer must supply an explicit renderer policy');
    this.renderer=renderer??new CalWebGpuTelemetryRenderer(els.canvas);
    this.telemetry={bands:[0,0,0,0],beat:0,bpm:120,quanta:0,faults:0};
    this.adapter=new ChaplinKernelAudioAdapter({nativeContext});
    this.bridge=new ChaplinHostBridge(this.adapter,{
      wasmUrl:new URL('./cal_worklet.wasm',import.meta.url).href,
      workletUrl:new URL('../cal-worklet/chaplin_worklet_processor.js',import.meta.url).href,
      onTelemetry:t=>this.telemetry=t,
      onFault:r=>{
        this.stopUI();
        this._els.status.textContent=JSON.stringify(r);
        this.onFault?.(r);
      }
    });
    this.guard=new Guard({
      onDown:(e,key)=>{
        if(key==='KeyZ'||key==='KeyX'){this.setOctave(this._octave+(key==='KeyZ'?-1:1));return;}
        if(key.startsWith('pointer:')){
          const el=e.target.closest?.('[data-offset]');
          if(!el||!els.piano.contains(el))return;
          e.preventDefault();
          try {el.setPointerCapture(e.pointerId);}catch{return;}
          return this.press(key,Number(el.dataset.midi),0.85);
        }
        if(Object.hasOwn(CODE_TO_SEMITONE,key))return this.press(key,12*(this._octave+1)+CODE_TO_SEMITONE[key],0.85);
      },
      onUp:token=>this.release(token)
    });
    this.listeners=new AbortController();
    const opts={signal:this.listeners.signal};
    for(const name of ['blur','pagehide','contextmenu'])window.addEventListener(name,()=>this.releaseAll(name),opts);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.releaseAll("visibilitychange");},opts);
  }
  boot(){
    if(this.disposed)return Promise.reject(Error('disposed'));
    if(this.starting)return this.starting;
    const pending=this.bridge.start();
    this.starting=pending.then(info=>{
      if(this.disposed)throw Error('disposed');
      this.guard.attach();
      this.info={...info,gpuMode:'pending',midiStatus:'probing'};
      const current=this.info;
      this.gpu??=Promise.resolve().then(()=>this.renderer.init()).catch(()=>'unavailable');
      this.gpu.then(mode=>{if(this.info===current)current.gpuMode=mode;});
      this.probe(current);
      const tick=()=>{
        if(this.info!==current)return;
        if(!['pending','unavailable'].includes(current.gpuMode)){
          try{this.renderer.render(this.telemetry);current.gpuMode=this.renderer.mode??current.gpuMode;}catch{current.gpuMode='unavailable';}
        }
        this._els.status.textContent=JSON.stringify({...current,notes:[...this.counts.keys()],quanta:this.telemetry.quanta},null,2);
        this.frame=requestAnimationFrame(tick);
      };
      tick();
      return current;
    });
    return this.starting;
  }
  press(key,note,velocity){
    if(this.owners.has(key))return null;
    const id=this.bridge.noteOn((this.role<<8)|note,Math.max(1,Math.round(65535*velocity)));
    if(!id)return null;
    const token={key,note,id};
    this.owners.set(key,token);
    this.counts.set(note,(this.counts.get(note)??0)+1);
    this.paint(note);
    return token;
  }
  release(token){
    if(!token||this.owners.get(token.key)!==token)return;
    const {key,note,id}=token;
    this.owners.delete(key);
    const count=this.counts.get(note)-1;
    if(count)this.counts.set(note,count);else this.counts.delete(note);
    this.bridge.noteOff(id);
    this.paint(note);
  }
  paint(note){
    this._els.piano.querySelector('[data-midi="'+note+'"]')?.classList.toggle('active',this.counts.has(note));
  }
  releaseAll(reason="manual"){
    this.guard.releaseAll(reason);
    for(const t of this.owners.values())this.release(t);
  }
  panic(){this.releaseAll();return this.bridge.panic();}
  setRole(role){this.releaseAll();this.role=role&3;}
  setOctave(o){
    this.releaseAll();
    this._octave=Math.min(7,Math.max(1,o|0));
    this._els.octLabel.textContent='C'+this._octave;
    for(const el of this._els.piano.querySelectorAll('[data-offset]')){
      const offset=Number(el.dataset.offset);
      el.dataset.midi=String((this._octave+1)*12+offset);
      if(offset%12===0)el.textContent='C'+(this._octave+offset/12);
    }
  }
  setAudioParam(k,v){return this.bridge.setParam(k,v);}
  releasePrefix(prefix){
    for(const t of this.owners.values())if(t.key.startsWith(prefix))this.release(t);
  }
  midi(device,data){
    if(data?.length!==3||document.hidden)return;
    const [s,n,v]=data, op=s&240;
    const prefix='m:'+encodeURIComponent(device.id)+':'+(s&15)+':', key=prefix+n;
    if(op===144&&v)this.press(key,n,v/127);
    else if(op===128||op===144)this.release(this.owners.get(key));
    else if(op===176){
      if(n===123||n===120)this.releasePrefix(prefix);
      if(n===1||n===74)this.setAudioParam(n===1?'macro0Intensity':'djFilter',v/127);
    }
  }
  async probe(current){
    try{
      const access=await navigator.requestMIDIAccess({sysex:false});
      if(this.info!==current)return;
      this.access=access;
      const sync=()=>{
        if(this.info!==current)return;
        const next=new Set([...access.inputs.values()].filter(d=>d.state!=='disconnected'));
        for(const d of this.devices)if(!next.has(d)){
          d.onmidimessage=null;
          this.releasePrefix('m:'+encodeURIComponent(d.id)+':');
        }
        this.devices=next;
        for(const d of next)d.onmidimessage=e=>{if(this.devices.has(d))this.midi(d,e.data);};
        this._els.midiLabel.textContent='MIDI: '+[...next].map(d=>d.name||d.id).join(', ');
      };
      access.onstatechange=sync;
      sync();
      current.midiStatus='ready';
    }catch{current.midiStatus='unavailable';}
  }
  stopUI(){
    this.info=this.starting=null;
    this.guard.detach();
    this.releaseAll();
    if(this.frame!=null)cancelAnimationFrame(this.frame);
    if(this.access)this.access.onstatechange=null;
    for(const d of this.devices)d.onmidimessage=null;
    this.devices.clear();
    this.access=null;
  }
  async dispose(){
    this.disposed=true;
    this.listeners.abort();
    this.stopUI();
    const result=await this.bridge.shutdown();
    try { await this.adapter.dispose(); } finally { await this.gpu; this.renderer.dispose?.(); }
    return result;
  }
}
