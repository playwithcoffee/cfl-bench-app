import {
  CAL_ABI_HASH,
  CAL_AP_MASTER_GAIN,
  CAL_AP_MACRO0,
  CAL_AP_DJ_FILTER,
  CAL_AP_HITSTOP,
  CAL_FLAG_CLEAR_RADAR,
  CAL_INIT_FLAG_NONE,
  CAL_OK,
  CAL_RET_FAULT_OCCURRED,
  CAL_RET_SHUTDOWN_ACK,
} from "./cal_abi_constants.js";

import * as ABI from "./cal_abi_constants.js";
const opcodes=new Set(Object.keys(ABI).filter(k=>k.startsWith("CMD_")).map(k=>ABI[k]));
const QUANTUM = 128;
// C7: Tier-B SAB SPSC Command Ring layout: [u32 writeIdx, u32 readIdx, u32 cap, u32 pad, 16B cmds...]
const SAB_HDR_BYTES = 16;

class ChaplinAudioProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "masterGain",      defaultValue: 0.45, minValue: 0.0, maxValue: 1.0, automationRate: "k-rate" },
      { name: "macro0Intensity", defaultValue: 0.0,  minValue: 0.0, maxValue: 1.0, automationRate: "k-rate" },
      { name: "djFilter",        defaultValue: 0.5,  minValue: 0.0, maxValue: 1.0, automationRate: "k-rate" },
      { name: "hitstop",         defaultValue: 0.0,  minValue: 0.0, maxValue: 1.0, automationRate: "k-rate" },
    ];
  }

  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this._ready = false;
    this.epoch=opts.epoch;
    this.seq=0;
    this.pending=null;
    this.cursor=128;
    this._shuttingDown = false;
    this._wasm = null;
    this._memU8 = null;
    this._ioF32 = null;
    this._cmdStagePtr = 0;
    this._cmdStageBytes = 0;
    this._telemPtr = 0;
    this._pendingCmdCount = 0;

    // C7: Optional Tier-B SharedArrayBuffer SPSC ring views (zero WASM atomics needed)
    this._useSab = Boolean(opts.useSab && opts.cmdSab);
    this._sabCtrl = this._useSab ? new Int32Array(opts.cmdSab, 0, 4) : null;
    this._sabU8   = this._useSab ? new Uint8Array(opts.cmdSab) : null;
    this._apOverrideMask = this._useSab ? 0 : (CAL_AP_MASTER_GAIN | CAL_AP_MACRO0 | CAL_AP_DJ_FILTER | CAL_AP_HITSTOP);


    this._quanta = 0;
    this._faults = 0;
    this._telemCountdown = 12;

    this.port.onmessage = (ev) => this._onMessage(ev.data);

    if (opts.wasmModule) {
      this._initWasm(opts.wasmModule, opts.initFlags ?? CAL_INIT_FLAG_NONE, opts.seed ?? 42);
    }
  }

  async _initWasm(wasmModule, initFlags, seed) {
    try {
      const instance = await WebAssembly.instantiate(wasmModule, {});
      const ex = instance.exports;

      const hash = (ex.cal_abi_hash() >>> 0);
      if (hash !== CAL_ABI_HASH) {
        this.port.postMessage({ type: "error", code: "ABI_MISMATCH", expected: CAL_ABI_HASH, actual: hash });
        return;
      }

      const status = ex.cal_init(sampleRate | 0, seed | 0, initFlags | 0);
      if (status !== CAL_OK) {
        this.port.postMessage({ type: "error", code: "INIT_FAILED", status });
        return;
      }

      const mem = ex.memory;
      this._wasm = ex;
      this._memU8 = new Uint8Array(mem.buffer);
      const ioPtr = ex.cal_get_io_ptr() >>> 0;
      this._ioF32 = new Float32Array(mem.buffer, ioPtr, QUANTUM * 2);
      this._cmdStagePtr = ex.cal_get_cmd_stage_ptr() >>> 0;
      this._cmdStageBytes = ex.cal_get_cmd_stage_bytes() >>> 0;
      this._telemPtr = ex.cal_get_telem_ptr() >>> 0;
      if(this._cmdStageBytes!==4160 || this._cmdStagePtr+4160>mem.buffer.byteLength)throw Error("stage");
      this.telemetry=new DataView(mem.buffer,this._telemPtr,128);
      this._ready = true;

      this.port.postMessage({
        type: "ready",epoch:this.epoch,
        abiHash: hash,
        ramBytes: ex.cal_ram_bytes() >>> 0,
        sampleRate,
        sabActive: this._useSab,
      });
    } catch (err) {
      this.port.postMessage({ type: "error", code: "WASM_INSTANTIATE_FAILED", message: String(err) });
    }
  }

  _pumpSabCommands() {
    if (!this._useSab || !this._sabCtrl) return;
    const w = Atomics.load(this._sabCtrl, 0) >>> 0;
    let r = Atomics.load(this._sabCtrl, 1) >>> 0;
    const cap = Atomics.load(this._sabCtrl, 2) >>> 0;
    if (!cap || r === w) return;

    let count = 0;
    const mask = cap - 1;
    while (r !== w && count < 256) {
      const srcOff = SAB_HDR_BYTES + (r & mask) * 16;
      const dstOff = this._cmdStagePtr + 64 + count * 16;
      this._memU8.set(this._sabU8.subarray(srcOff, srcOff + 16), dstOff);
      r = (r + 1) >>> 0;
      count++;
    }
    Atomics.store(this._sabCtrl, 1, r | 0);
    this._pendingCmdCount = count;
  }

  _onMessage(m) {
    if(!this._ready || this._useSab || this.pending || m?.type!=="cmdBatch" ||
       !Number.isSafeInteger(this.epoch)||this.epoch<1||m.epoch!==this.epoch ||
       !Number.isSafeInteger(m.seq)||m.seq!==this.seq+1 ||
       !Number.isInteger(m.count)||m.count<1||m.count>256||
       m.byteLength!==64+m.count*16||!(m.buffer instanceof ArrayBuffer)||
       m.buffer.resizable||m.buffer.byteLength!==4160) {
      this._shuttingDown=true;
      this.port.postMessage({type:"error",code:"INVALID_BATCH"});
      return;
    }
    const src=new Uint8Array(m.buffer,0,m.byteLength);
    for(let i=64;i<m.byteLength;i+=16){
      if(!opcodes.has(src[i]) || src[i+1]>127 || (src[i]===ABI.CMD_SHUTDOWN && m.count!==1)){
        this._shuttingDown=true;
        this.port.postMessage({type:"error",code:"INVALID_RECORD"});
        return;
      }
    }
    this._memU8.set(src,this._cmdStagePtr);
    this.seq=m.seq;
    this._pendingCmdCount=m.count;
    this.pending={type:"processed",epoch:this.epoch,seq:m.seq,count:m.count,
      buffer:m.buffer,shutdown:false};
    this.transfer=[m.buffer];
  }

  process(_,outputs,p) {
    if(this._shuttingDown)return false;
    const out=outputs[0];
    if(!out?.length || !this._ready)return true;
    const left=out[0], right=out[1];
    for(let i=0;i<left.length;i++){
      if(this.cursor===128){
        this._pumpSabCommands();
        const ret=this._wasm.cal_process_128(this._pendingCmdCount,
          this._apOverrideMask|CAL_FLAG_CLEAR_RADAR,p.masterGain[0],p.macro0Intensity[0],
          p.djFilter[0],p.hitstop[0])>>>0;
        this._pendingCmdCount=0;
        this._quanta++;
        if(ret & CAL_RET_FAULT_OCCURRED){
          this.port.postMessage({type:"error",code:"DSP_FAULT"});
          this._shuttingDown=true;
          return false;
        }
        const shutdown=!!(ret & CAL_RET_SHUTDOWN_ACK);
        if(this.pending){
          this.pending.shutdown=shutdown;
          this.port.postMessage(this.pending,this.transfer);
          this.pending=this.transfer=null;
        }
        if(shutdown){this._shuttingDown=true;return false;}
        this.cursor=0;
      }
      left[i]=this._ioF32[this.cursor];
      if(right)right[i]=this._ioF32[128+this.cursor];
      this.cursor++;
    }
    if(--this._telemCountdown<=0){
      this._telemCountdown=12;
      const dv=this.telemetry;
      this.port.postMessage({
        type: "telemetry",epoch:this.epoch,
        quanta: this._quanta,
        faults: this._faults,
        beat: dv.getFloat64(16, true),
        bpm: dv.getFloat32(24, true),
        bands: [
          dv.getUint16(68, true) / 65535,
          dv.getUint16(70, true) / 65535,
          dv.getUint16(72, true) / 65535,
          dv.getUint16(74, true) / 65535,
        ],
      });
    }

    return true;
  }
}
registerProcessor("chaplin-audio-processor",ChaplinAudioProcessor);
