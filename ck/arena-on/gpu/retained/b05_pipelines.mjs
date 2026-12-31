import {bounded,requireThat,uint,LIMIT} from './common.mjs';
// Private metadata for the new trusted geometry recipes. Fixed layouts only.
const layouts=Object.freeze({
 position:{arrayStride:8,stepMode:'vertex',attributes:[{shaderLocation:0,offset:0,format:'float32x2'}]},
 rect:{arrayStride:20,stepMode:'instance',attributes:[{shaderLocation:0,offset:0,format:'uint32x4'},{shaderLocation:1,offset:16,format:'uint32'}]}
});
const meta=new WeakMap(), bindingMeta=new WeakMap();
const computeLayouts=new WeakMap(), computeBindings=new WeakMap();
export const computeDescriptorMeta=h=>computeLayouts.get(h);
export const computeBindingMeta=h=>computeBindings.get(h);
export const geometryMeta=h=>meta.get(h);
export const sampledMeta=h=>bindingMeta.get(h);
// Explicit descriptors; no unbounded pipeline cache, no automatic retries.
export class Pipelines {
 constructor(resources){this.r=resources;this.d=resources.context.device;}
 shader(code){requireThat(typeof code==='string'&&code.length>0&&code.length<=16384,'SHADER_SIZE');return this.r.object('shader',()=>this.d.createShaderModule({code}));}
 async shaderDiagnostics(shader,timeoutMs=15000){
  const module=this.r.get(shader,'shader');
  if(typeof module.getCompilationInfo!=='function')return Object.freeze({available:false,status:'UNKNOWN',callbacks:0,errors:0,warnings:0,infos:0,messageCount:0,messages:Object.freeze([])});
  const info=await bounded(module.getCompilationInfo(),'SHADER_COMPILE_INFO',timeoutMs);
  const raw=Array.isArray(info?.messages)?info.messages:[];
  let errors=0,warnings=0,infos=0;
  const messages=[];
  for(const m of raw){
   const type=String(m?.type??'unknown');
   if(type==='error')errors++;else if(type==='warning')warnings++;else if(type==='info')infos++;
   if(messages.length<16)messages.push(Object.freeze({type,message:String(m?.message??'').slice(0,256),lineNum:Number.isInteger(m?.lineNum)?m.lineNum:null,linePos:Number.isInteger(m?.linePos)?m.linePos:null}));
  }
  return Object.freeze({available:true,status:errors===0?'OK':'ERROR',callbacks:1,errors,warnings,infos,messageCount:raw.length,messages:Object.freeze(messages)});
 }
 async render(shader,format,vertex='vs',fragment='fs'){const module=this.r.get(shader,'shader');return this.r.asyncObject('renderPipeline',()=>bounded(this.d.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:vertex},fragment:{module,entryPoint:fragment,targets:[{format}]},primitive:{topology:'triangle-list'}}),'RENDER_PIPELINE'));}
 async geometry(shader,layout,vertex,fragment,sampled=false){requireThat(['none','position','rect'].includes(layout)&&typeof sampled==='boolean','GEOMETRY_LAYOUT');const module=this.r.get(shader,'shader');const buffers=layout==='none'?[]:[layouts[layout]];const h=await this.r.asyncObject('renderPipeline',()=>bounded(this.d.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:vertex,buffers},fragment:{module,entryPoint:fragment,targets:[{format:'rgba8unorm'}]},primitive:{topology:'triangle-list'}}),'GEOMETRY_PIPELINE'));meta.set(h,Object.freeze({layout,sampled}));return h;}
 sampledBinding(pipeline,texture){const p=this.r.get(pipeline,'renderPipeline'),t=this.r.get(texture,'texture',GPUTextureUsage.TEXTURE_BINDING);requireThat(meta.get(pipeline)?.sampled,'SAMPLED_PIPELINE_REQUIRED');const sampler=this.r.object('sampler',()=>this.d.createSampler({magFilter:'nearest',minFilter:'nearest',mipmapFilter:'nearest',addressModeU:'clamp-to-edge',addressModeV:'clamp-to-edge'}));const h=this.r.object('bindGroup',()=>this.d.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:t.createView()},{binding:1,resource:this.r.get(sampler,'sampler')}]}));bindingMeta.set(h,pipeline);return h;}
 async compute(shader,entry='main'){const module=this.r.get(shader,'shader');return this.r.asyncObject('computePipeline',()=>bounded(this.d.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:entry}}),'COMPUTE_PIPELINE'));}
 // Trusted compute recipes declare exact whole-buffer sizes and access roles.
 async computeStructured(shader,descriptor){
  const {entry,workgroup,bindings}=descriptor;
  requireThat(typeof entry==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(entry),'COMPUTE_ENTRY');
  requireThat(Array.isArray(workgroup)&&workgroup.length===3&&Array.from(workgroup).every(n=>uint(n,64)&&n>0)&&workgroup.reduce((a,b)=>a*b,1)<=64,'WORKGROUP_DESCRIPTOR');
  requireThat(Array.isArray(bindings)&&bindings.length>=1&&bindings.length<=4&&Array.from(bindings).every(b=>b&&['read','read_write'].includes(b.access)&&uint(b.bytes,LIMIT.bytes)&&b.bytes>0&&b.bytes%4===0)&&bindings.some(b=>b.access==='read_write'),'STORAGE_DESCRIPTOR');
  const d=this.d.limits;requireThat(['maxComputeWorkgroupSizeX','maxComputeWorkgroupSizeY','maxComputeWorkgroupSizeZ','maxComputeInvocationsPerWorkgroup','maxStorageBuffersPerShaderStage','maxStorageBufferBindingSize'].every(k=>Number.isSafeInteger(d[k])&&d[k]>0),'COMPUTE_LIMIT_TYPE');requireThat(workgroup[0]<=d.maxComputeWorkgroupSizeX&&workgroup[1]<=d.maxComputeWorkgroupSizeY&&workgroup[2]<=d.maxComputeWorkgroupSizeZ&&workgroup.reduce((a,b)=>a*b,1)<=d.maxComputeInvocationsPerWorkgroup&&bindings.length<=d.maxStorageBuffersPerShaderStage&&bindings.every(b=>b.bytes<=d.maxStorageBufferBindingSize),'COMPUTE_DEVICE_LIMITS');
  const snapshot=Object.freeze({entry,workgroup:Object.freeze([...workgroup]),bindings:Object.freeze(bindings.map(b=>Object.freeze({access:b.access,bytes:b.bytes})))});
  const h=await this.compute(shader,entry);computeLayouts.set(h,snapshot);return h;
 }
 structuredBinding(pipeline,handles){
  const p=this.r.get(pipeline,'computePipeline'),m=computeLayouts.get(pipeline);
  requireThat(m&&Array.isArray(m.bindings)&&Array.isArray(handles)&&handles.length===m.bindings.length&&new Set(handles).size===handles.length,'STORAGE_BINDING_ROSTER');
  const entries=handles.map((h,i)=>{const b=this.r.get(h,'buffer',GPUBufferUsage.STORAGE);requireThat(b.size===m.bindings[i].bytes,'STORAGE_BINDING_SIZE');return {binding:i,resource:{buffer:b,offset:0,size:b.size}};});
  const h=this.r.object('bindGroup',()=>this.d.createBindGroup({layout:p.getBindGroupLayout(0),entries}));computeBindings.set(h,pipeline);return h;
 }
 // Fixed image compute recipes: exact rgba8unorm whole-view accesses, no generic reflection.
 async imageCompute(shader,mode){
  requireThat(['generate','analyze'].includes(mode),'IMAGE_COMPUTE_MODE');const d=this.d.limits;
  requireThat(d.maxComputeWorkgroupSizeX>=64&&d.maxComputeWorkgroupSizeY>=8&&d.maxComputeInvocationsPerWorkgroup>=64&&d.maxTextureDimension2D>=256&&(mode==='generate'?d.maxStorageTexturesPerShaderStage>=1:d.maxSampledTexturesPerShaderStage>=1&&d.maxStorageBuffersPerShaderStage>=1&&d.maxStorageBufferBindingSize>=1024),'IMAGE_DEVICE_LIMITS');
  const h=await this.compute(shader,'main');computeLayouts.set(h,Object.freeze({imageMode:mode,workgroup:Object.freeze(mode==='generate'?[8,8,1]:[64,1,1])}));return h;
 }
 imageBinding(pipeline,texture,output=null){
  const p=this.r.get(pipeline,'computePipeline'),m=computeLayouts.get(pipeline);requireThat(m&&['generate','analyze'].includes(m.imageMode),'IMAGE_PIPELINE');
  const gen=m.imageMode==='generate',t=this.r.get(texture,'texture',gen?GPUTextureUsage.STORAGE_BINDING:GPUTextureUsage.TEXTURE_BINDING);
  requireThat(t.format==='rgba8unorm'&&t.width===(gen?64:256)&&t.height===(gen?4:256),'IMAGE_EXTENT_FORMAT');
  const entries=[{binding:0,resource:t.createView()}];
  if(gen)requireThat(output===null,'IMAGE_OUTPUT');else{const b=this.r.get(output,'buffer',GPUBufferUsage.STORAGE);requireThat(b.size===1024,'IMAGE_OUTPUT_SIZE');entries.push({binding:1,resource:{buffer:b,offset:0,size:1024}});}
  const h=this.r.object('bindGroup',()=>this.d.createBindGroup({layout:p.getBindGroupLayout(0),entries}));computeBindings.set(h,pipeline);return h;
 }
 textureBinding(pipeline,texture){const p=this.r.get(pipeline,'renderPipeline'),t=this.r.get(texture,'texture',GPUTextureUsage.TEXTURE_BINDING);return this.r.object('bindGroup',()=>this.d.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:t.createView()}]}));}
 storageBinding(pipeline,buffer){const p=this.r.get(pipeline,'computePipeline'),b=this.r.get(buffer,'buffer',GPUBufferUsage.STORAGE);return this.r.object('bindGroup',()=>this.d.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:b}}]}));}
}
