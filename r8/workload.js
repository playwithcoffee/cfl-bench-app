import {ByteReader,crc32c,tryDecodeUleb128,saturatingAdd} from './foundation.js';
import binary from './binary.js';

export const names=['crc32c','uleb128','read32le','saturatingAdd8'];
export const sizes=[64,1024,16384];
export function input(op,n){
  const x=Uint8Array.from({length:n},(_,i)=>(i*73+(i>>>3)*11+17)&255);
  if(op===1) for(let i=0;i<n;i+=2){
    x[i]|=128;
    x[i+1]=(x[i+1]%127)+1;
  }
  return x;
}
function js(op,x){
  if(op===0) return crc32c(x);
  let sum=0;
  if(op===1){
    for(let i=0;i<x.length;){
      const r=tryDecodeUleb128(x,i);
      sum+=Number(r.value);
      i=r.nextOffset;
    }
  }else if(op===2){
    const reader=new ByteReader(x);
    for(let i=0;i<x.length;i+=4) sum+=reader.tryReadUint(4,'little');
  }else{
    for(let i=0;i<x.length;i+=2) sum+=Number(saturatingAdd(BigInt(x[i]),BigInt(x[i+1]),8,'unsigned'));
  }
  return sum>>>0;
}
export async function createEngine(){
  const bytes=Uint8Array.from(atob(binary),c=>c.charCodeAt(0));
  const {instance:{exports:api}}=await WebAssembly.instantiate(bytes);
  if(api.memory.buffer.byteLength!==131072) throw Error('Unexpected kernel memory capacity');
  const view=new Uint8Array(api.memory.buffer,api.input_ptr(),16384);
  return {
    capacity:api.memory.buffer.byteLength,
    js,
    wasm(op,x){view.set(x);return api.batch(op,x.length)>>>0;},
    resident(op,x){return api.batch(op,x.length)>>>0;}
  };
}
export const clock=()=>performance.now();
export function timed(fn,count){
  let digest=0;
  const start=clock();
  for(let i=0;i<count;i++) digest=(digest+fn())>>>0;
  return {ms:clock()-start,count,digest};
}
export function check(sample,expected){
  if(sample.digest!==Math.imul(sample.count,expected)>>>0) throw Error('Batch digest mismatch');
  return sample;
}
