import {bounded,requireThat,exact} from './common.mjs';
// Internal trusted context, not a public plugin API. Single exclusive session.
export const COMPUTE_LIMIT_SPEC=Object.freeze([
  Object.freeze({name:'maxTextureDimension2D',mode:'min',bound:1024}),
  Object.freeze({name:'minUniformBufferOffsetAlignment',mode:'max',bound:256}),
  Object.freeze({name:'maxStorageBufferBindingSize',mode:'min',bound:16}),
  Object.freeze({name:'maxBufferSize',mode:'min',bound:16}),
  Object.freeze({name:'maxComputeWorkgroupSizeX',mode:'min',bound:4}),
  Object.freeze({name:'maxComputeInvocationsPerWorkgroup',mode:'min',bound:4}),
  Object.freeze({name:'maxComputeWorkgroupsPerDimension',mode:'min',bound:1}),
  Object.freeze({name:'maxStorageBuffersPerShaderStage',mode:'min',bound:1}),
  Object.freeze({name:'maxBindGroups',mode:'min',bound:1}),
  Object.freeze({name:'maxBindingsPerBindGroup',mode:'min',bound:1})
]);
export function evaluateComputeLimits(limits){
  const checks={};let allOk=true;
  for(const spec of COMPUTE_LIMIT_SPEC){
    const value=limits?.[spec.name];
    let status='UNKNOWN',ok=false;
    if(typeof value==='number'&&Number.isSafeInteger(value)&&value>0&&value!==0xffffffff){
      ok=spec.mode==='min'?value>=spec.bound:value<=spec.bound;
      status=ok?'SUFFICIENT':'INSUFFICIENT';
    }
    if(!ok)allOk=false;
    checks[spec.name]=Object.freeze({value:typeof value==='number'?value:null,mode:spec.mode,bound:spec.bound,status,ok});
  }
  return Object.freeze({ok:allOk,checks:Object.freeze(checks)});
}
export class Context {
  static #devices=new WeakSet(); #claimed=false; #destroyed=false; #errors=[]; #loss=null; #limitReport=null;
  constructor(adapter,device){requireThat(!Context.#devices.has(device),'DEVICE_ALREADY_OWNED');Context.#devices.add(device);this.adapter=adapter;this.device=device;this.queue=device.queue;
    this.owner=Object.freeze({device:1,queue:1,operation:1,request:1});
    this.loss=Promise.resolve(device.lost).then(l=>{this.#loss={reason:String(l?.reason??'unknown'),message:String(l?.message??'')};return this.#loss;},e=>{this.#loss={reason:'unknown',message:String(e)};return this.#loss;});
    this.onError=e=>{if(this.#errors.length<8)this.#errors.push(String(e.error?.message??e.error));};device.addEventListener('uncapturederror',this.onError);
  }
  static async open(){requireThat(globalThis.isSecureContext&&globalThis.navigator?.gpu,'WEBGPU_UNAVAILABLE');const a=await bounded(navigator.gpu.requestAdapter(),'ADAPTER');requireThat(a,'NO_ADAPTER');return new Context(a,await bounded(a.requestDevice(),'DEVICE'));}
  static async openCompute({gpu=globalThis.navigator?.gpu,isSecureContext=globalThis.isSecureContext,timeoutMs=15000}={}){
    const secure=typeof isSecureContext==='function'?Boolean(isSecureContext()):Boolean(isSecureContext);
    requireThat(secure,'INSECURE_CONTEXT');
    requireThat(gpu&&typeof gpu.requestAdapter==='function','WEBGPU_UNAVAILABLE');
    const a=await bounded(gpu.requestAdapter(),'ADAPTER',timeoutMs);
    requireThat(a&&typeof a.requestDevice==='function','NO_ADAPTER');
    const adapterLimits=a.limits?evaluateComputeLimits(a.limits):null;
    const requiredLimits={maxTextureDimension2D:1024,minUniformBufferOffsetAlignment:256};
    const device=await bounded(a.requestDevice({requiredLimits}),'DEVICE',timeoutMs);
    requireThat(device&&typeof device==='object'&&device.queue&&device.limits,'INVALID_DEVICE');
    const limitReport=evaluateComputeLimits(device.limits);
    if(!limitReport.ok){
      try{device.destroy?.();}catch{}
      const err=Error('LIMIT_COMPUTE_INSUFFICIENT');
      err.limitReport=limitReport;
      err.adapterLimitReport=adapterLimits;
      throw err;
    }
    const ctx=new Context(a,device);
    ctx.#limitReport=limitReport;
    return ctx;
  }
  claim(owner){if(this.#claimed||this.#destroyed||this.#loss||owner!==this.owner)return false;this.#claimed=true;return true;}
  live(){return !this.#destroyed&&!this.#loss;}
  async guard(p,label,ms=15000){const work=Promise.resolve(p);if(!this.live()){work.catch(()=>{});throw Error(label+'_DEVICE_NOT_LIVE');}const result=await bounded(Promise.race([work,this.loss.then(()=>{throw Error(label+'_DEVICE_LOST');})]),label,ms);requireThat(this.live(),label+'_DEVICE_NOT_LIVE');return result;}
  limitReport(){return this.#limitReport??evaluateComputeLimits(this.device.limits);}
  capabilities(){let a={};for(const k of ['vendor','architecture','device','description','isFallbackAdapter'])if(this.adapter.info?.[k]!==undefined)a[k]=this.adapter.info[k];return {adapter:a,features:[...this.device.features].sort(),limits:{maxBufferSize:this.device.limits.maxBufferSize,maxTextureDimension2D:this.device.limits.maxTextureDimension2D,minUniformBufferOffsetAlignment:this.device.limits.minUniformBufferOffsetAlignment,maxStorageBufferBindingSize:this.device.limits.maxStorageBufferBindingSize,maxComputeWorkgroupSizeX:this.device.limits.maxComputeWorkgroupSizeX,maxComputeInvocationsPerWorkgroup:this.device.limits.maxComputeInvocationsPerWorkgroup,maxComputeWorkgroupsPerDimension:this.device.limits.maxComputeWorkgroupsPerDimension,maxStorageBuffersPerShaderStage:this.device.limits.maxStorageBuffersPerShaderStage,maxBindGroups:this.device.limits.maxBindGroups,maxBindingsPerBindGroup:this.device.limits.maxBindingsPerBindGroup}};}
  errors(){return [...this.#errors];}
  async destroy(timeoutMs=15000){requireThat(this.#claimed&&this.live(),'DEVICE_DESTROY_DENIED');this.#destroyed=true;this.device.destroy();const l=await bounded(this.loss,'DEVICE_LOSS',timeoutMs);requireThat(l.reason==='destroyed','UNEXPECTED_LOSS');this.device.removeEventListener('uncapturederror',this.onError);return l;}
}
