import {LIMIT,uint,requireThat} from './common.mjs';
// Bounded capability table; exact object identity, kind, usage. No recycling.
export class Resources {
 #cleanupFailures=[]; #frozen=false; #entries=[]; #bytes=0; #logicalCharge=0; #logicalChargeReleased=false; #sealed=false; #cleanup=false; #pending=0; #failed=false; #identity=new WeakMap(); #context;
 constructor(context){this.#context=context;}
 get context(){return this.#context;}
 get logicalCharge(){return this.#logicalChargeReleased?0:this.#logicalCharge;}
 setLogicalCharge(bytes){requireThat(!this.#frozen&&!this.#sealed&&!this.#failed&&this.#logicalCharge===0&&uint(bytes,LIMIT.bytes)&&bytes>0,'LOGICAL_CHARGE_STATE');this.#logicalCharge=bytes;return this.#logicalCharge;}
 releaseLogicalCharge(){requireThat(!this.#frozen&&this.#cleanup&&this.#cleanupFailures.length===0&&!this.#logicalChargeReleased&&this.#logicalCharge>0,'LOGICAL_CHARGE_RELEASE_DENIED');this.#logicalChargeReleased=true;return 0;}
 #reserve(bytes){requireThat(!this.#frozen&&!this.#sealed&&!this.#failed&&this.context.live()&&this.#entries.length<LIMIT.resources&&uint(bytes,LIMIT.bytes)&&this.#bytes+bytes<=LIMIT.bytes,'RESOURCE_CAPACITY_OR_STATE');const handle=Object.freeze({id:this.#entries.length+1});const e={handle,kind:'pending',usage:0,bytes,raw:null};this.#entries.push(e);this.#identity.set(handle,e);this.#bytes+=bytes;return e;}
 #create(kind,usage,bytes,make){const e=this.#reserve(bytes);e.kind=kind;e.usage=usage;try{e.raw=make();requireThat(e.raw&&typeof e.raw==='object','RESOURCE_CREATION');return e.handle;}catch(error){this.#failed=true;throw error;}}
 buffer(size,usage,mappedAtCreation=false){requireThat(uint(size,LIMIT.bytes)&&size>0&&size%4===0&&uint(usage)&&usage>0,'BUFFER_DESCRIPTOR');return this.#create('buffer',usage,size,()=>this.context.device.createBuffer({size,usage,mappedAtCreation}));}
 texture(w,h,usage){requireThat(uint(w,LIMIT.extent)&&uint(h,LIMIT.extent)&&w>0&&h>0&&uint(usage)&&usage>0,'TEXTURE_DESCRIPTOR');return this.#create('texture',usage,w*h*4,()=>this.context.device.createTexture({size:[w,h,1],format:'rgba8unorm',usage}));}
 depthTexture(w,h){requireThat(uint(w,LIMIT.extent)&&uint(h,LIMIT.extent)&&w>0&&h>0,'DEPTH_DESCRIPTOR');const usage=GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC;return this.#create('texture',usage,w*h*4,()=>this.context.device.createTexture({size:[w,h,1],format:'depth32float',usage}));}
 object(kind,make){requireThat(['shader','renderPipeline','computePipeline','bindGroup','sampler'].includes(kind),'OBJECT_KIND');return this.#create(kind,0,0,make);}
 async asyncObject(kind,make){requireThat(['renderPipeline','computePipeline'].includes(kind),'OBJECT_KIND');const e=this.#reserve(0);e.kind=kind;this.#pending++;try{e.raw=await make();requireThat(e.raw&&typeof e.raw==='object','RESOURCE_CREATION');requireThat(!this.#frozen&&this.context.live(),'LATE_RESOURCE_COMPLETION');return e.handle;}catch(error){this.#failed=true;throw error;}finally{this.#pending--;}}
 get(handle,kind,usage=0){const e=this.#identity.get(handle);requireThat(!this.#frozen&&e&&e.raw&&!this.#failed&&this.context.live()&&uint(usage)&&e.kind===kind&&(e.usage&usage)===usage&&!this.#cleanup,'RESOURCE_HANDLE_DENIED');return e.raw;}
 seal(){requireThat(!this.#frozen&&!this.#sealed&&!this.#failed&&!this.#pending&&this.context.live(),'RESOURCE_SEAL_DENIED');this.#sealed=true;}
 destroyAll(){requireThat(!this.#frozen&&this.#sealed&&!this.#cleanup,'RESOURCE_CLEANUP_DENIED');this.#cleanup=true;for(const e of this.#entries)if(e.raw&&['buffer','texture'].includes(e.kind)){try{e.raw.destroy();}catch{this.#cleanupFailures.push(e.handle.id);}}requireThat(this.#cleanupFailures.length===0,'RESOURCE_DESTROY_FAILED');} // retain table and non-destroyable references
 freeze(){this.#frozen=true;}
 snapshot(){return {entries:this.#entries.map(e=>({id:e.handle.id,kind:e.kind,bytes:e.bytes,usage:e.usage,created:!!e.raw})),declaredBytes:this.#bytes,logicalCharge:this.logicalCharge,declaredLogicalCharge:this.#logicalCharge,logicalChargeReleased:this.#logicalChargeReleased,sealed:this.#sealed,destroyRequested:this.#cleanup,cleanupFailures:[...this.#cleanupFailures],pending:this.#pending,creationFailed:this.#failed,frozen:this.#frozen,physicalGpuMemory:null,retired:false};}
}
