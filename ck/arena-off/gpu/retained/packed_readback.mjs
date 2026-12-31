import {LIMIT,uint,requireThat as check,bounded} from './common.mjs';
// One private buffer, immutable disjoint regions, no reuse or borrowed views.
export function packedLayout(sizes){check(Array.isArray(sizes)&&sizes.length>0&&sizes.length<=24,'PACK_COUNT');let bytes=0;const regions=sizes.map(size=>{check(uint(size,LIMIT.bytes)&&size>0&&size%4===0,'PACK_SIZE');const offset=Math.ceil(bytes/256)*256;bytes=offset+size;check(bytes<=LIMIT.bytes,'PACK_BUDGET');return Object.freeze({offset,size});});return Object.freeze({bytes,regions:Object.freeze(regions)});}
export class PackedReadback {
 #r; #h; #layout; #copied=new Set(); #read=false;
 constructor(resources,sizes){this.#r=resources;this.#layout=packedLayout(sizes);this.#h=resources.buffer(this.#layout.bytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);}
 get layout(){return this.#layout;}
 #region(i){check(!this.#read&&Number.isInteger(i)&&i>=0&&i<this.#layout.regions.length&&!this.#copied.has(i),'PACK_STATE');return this.#layout.regions[i];}
 copyBuffer(e,i,src){const q=this.#region(i),s=this.#r.get(src,'buffer',GPUBufferUsage.COPY_SRC),d=this.#r.get(this.#h,'buffer',GPUBufferUsage.COPY_DST);check(s!==d&&q.size<=s.size,'PACK_SOURCE');e.copyBufferToBuffer(s,0,d,q.offset,q.size);this.#copied.add(i);}
 copyTexture(e,i,src,w,h){const q=this.#region(i),t=this.#r.get(src,'texture',GPUTextureUsage.COPY_SRC),d=this.#r.get(this.#h,'buffer',GPUBufferUsage.COPY_DST);check(uint(w,512)&&uint(h,512)&&w>0&&h>0&&w<=t.width&&h<=t.height&&t.format==='rgba8unorm','PACK_TEXTURE');const stride=Math.ceil(w*4/256)*256;check(q.size===stride*h,'PACK_TEXTURE_SIZE');e.copyTextureToBuffer({texture:t},{buffer:d,offset:q.offset,bytesPerRow:stride,rowsPerImage:h},[w,h,1]);this.#copied.add(i);}
 async read(timeoutMs=15000){check(!this.#read&&this.#copied.size===this.#layout.regions.length,'PACK_READ_STATE');this.#read=true;const b=this.#r.get(this.#h,'buffer',GPUBufferUsage.MAP_READ);await bounded(b.mapAsync(GPUMapMode.READ),'PACK_MAP',timeoutMs);try{const a=new Uint8Array(b.getMappedRange());check(a.length===this.#layout.bytes,'PACK_MAP_SIZE');return this.#layout.regions.map(q=>a.slice(q.offset,q.offset+q.size));}finally{b.unmap();}}
}
