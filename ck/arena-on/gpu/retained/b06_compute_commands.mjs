import {requireThat,LIMIT,uint} from './common.mjs';
import {computeDescriptorMeta,computeBindingMeta} from './b05_pipelines.mjs';
// Narrow compute-only command recorder split from b06_commands.mjs.
// Zero rendering helpers (no mesh3d.mjs, no advanced2d.mjs, no b04_transfers.mjs).
export class ComputeCommands {
 #r; #encoder; #open=false; #done=false; #counts={renderPasses:0,computePasses:0,draws:0,dispatches:0};
 constructor(resources,encoder){this.#r=resources;this.#encoder=encoder;}
 _resources(){return this.#r;}
 _encoder(){return this.#encoder;}
 _counts(){return this.#counts;}
 _isOpen(){return this.#open;}
 _isDone(){return this.#done;}
 _setOpen(v){this.#open=!!v;}
 compute(pipeline,binding,groups){requireThat(!this.#open&&!this.#done&&uint(groups,LIMIT.dispatch)&&groups>0,'COMPUTE_DESCRIPTOR');const p=this.#r.get(pipeline,'computePipeline'),b=this.#r.get(binding,'bindGroup');this.#open=true;const pass=this.#encoder.beginComputePass();try{pass.setPipeline(p);pass.setBindGroup(0,b);pass.dispatchWorkgroups(groups);this.#counts.dispatches++;}finally{pass.end();this.#open=false;}this.#counts.computePasses++;}
 // Each structured dispatch uses its own pass; dependency order is command order.
 computeStructured(pipeline,binding,groups){
  requireThat(!this.#open&&!this.#done&&this.#counts.computePasses<8,'STRUCTURED_COMPUTE_STATE');
  const m=computeDescriptorMeta(pipeline),p=this.#r.get(pipeline,'computePipeline'),b=this.#r.get(binding,'bindGroup');
  requireThat(m&&computeBindingMeta(binding)===pipeline,'COMPUTE_BINDING_PIPELINE');
  const limit=this.#r.context.device.limits.maxComputeWorkgroupsPerDimension;
  requireThat(Array.isArray(groups)&&groups.length===3&&Number.isSafeInteger(limit)&&limit>0&&Array.from(groups).every(n=>uint(n,LIMIT.dispatch)&&n>0&&n<=limit)&&groups.reduce((a,b)=>a*b,1)<=4096,'DISPATCH_GRID');
  if(m.imageMode)requireThat(groups.every((v,i)=>v===(m.imageMode==='generate'?[8,1,1]:[4,1,1])[i]),'IMAGE_DISPATCH_GRID');
  this.#open=true;const pass=this.#encoder.beginComputePass();try{pass.setPipeline(p);pass.setBindGroup(0,b);pass.dispatchWorkgroups(...groups);this.#counts.dispatches++;}finally{pass.end();this.#open=false;}
  this.#counts.computePasses++;(this.#counts.computeGrids??=[]).push([...groups]);
 }
 transfer(fn){requireThat(!this.#open&&!this.#done,'ENCODER_STATE');const x=fn(this.#encoder);requireThat(!x||typeof x.then!=='function','ASYNC_ENCODER_CALLBACK');return x;}
 finish(){requireThat(!this.#open&&!this.#done,'ENCODER_STATE');this.#done=true;return this.#encoder.finish();}
 counts(){return {...this.#counts};}
}
