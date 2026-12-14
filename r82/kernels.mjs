import {ByteReader,crc32c,tryDecodeUleb128,saturatingAdd} from './foundation.js';
export const limit=16384;
export const ops=['CRC32C','ULEB128','Read32LE','Add8'];
export const sizes=Array.from({length:18},(_,i)=>8*2**i);
export const paths=['generic','special','copied','resident','copy'];
export const now=()=>performance.now();
export function check(x,msg='Evidence mismatch'){if(!x)throw Error(msg)}
const table=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0x82f63b78:0);
  return v;
});
export function data(op,size){
  check(sizes.includes(size)&&ops.includes(op));
  const x=new Uint8Array(size);
  let seed=123+ops.indexOf(op);
  for(let i=0;i<size;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    x[i]=seed>>>24;
  }
  // Each eight bytes contains canonical 1, 2, 3 and 2 byte values.
  if(op==='ULEB128')for(let i=0;i<size;i++){
    const j=i%8;
    x[i]=[1,3,4,6].includes(j)?x[i]|128:(x[i]&127)||1;
  }
  return x;
}
export function split(x){
  check(sizes.includes(x.length),'Unsupported size');
  const chunks=[];
  for(let i=0;i<x.length;i+=limit)chunks.push(x.subarray(i,i+limit));
  return chunks;
}
function js(op,x,special){
  let s=0;
  if(op===0){
    if(!special)return crc32c(x);
    s=-1;
    for(let i=0;i<x.length;i++)s=(s>>>8)^table[(s^x[i])&255];
    return ~s>>>0;
  }
  if(op===1){
    for(let i=0;i<x.length;){
      if(!special){
        const r=tryDecodeUleb128(x,i);
        check(r);s+=Number(r.value);i=r.nextOffset;
      }else{
        let shift=0,b;
        do{
          check(i<x.length&&shift<=14);
          b=x[i++];s+=(b&127)<<shift;shift+=7;
        }while(b&128);
        check(shift===7||b!==0);
      }
    }
  }else if(op===2){
    const reader=special?new DataView(x.buffer,x.byteOffset,x.length):new ByteReader(x);
    for(let i=0;i<x.length;i+=4)s+=special?reader.getUint32(i,true):reader.tryReadUint(4,'little');
  }else for(let i=0;i<x.length;i+=2)
    s+=special?Math.min(255,x[i]+x[i+1]):Number(saturatingAdd(BigInt(x[i]),BigInt(x[i+1]),8,'unsigned'));
  return s>>>0;
}
export async function engine(){
  const {default:binary}=await import('../r8/binary.js');
  const {instance:{exports:w}}=await WebAssembly.instantiate(Uint8Array.from(atob(binary),c=>c.charCodeAt(0)));
  check(w.memory.buffer.byteLength===131072);
  const view=new Uint8Array(w.memory.buffer,w.input_ptr(),limit);
  return {view,w};
}
export function job(op,chunks,path,api){
  const k=ops.indexOf(op);
  check(k>=0&&paths.includes(path));
  if(path==='resident'){
    check(chunks.length===1);api.view.set(chunks[0]);
  }
  return ()=>{
    let s=0;
    for(const x of chunks){
      if(path==='generic'||path==='special')s+=js(k,x,path==='special');
      else{
        if(path!=='resident')api.view.set(x);
        s+=path==='copy'?api.view[x.length-1]:api.w.batch(k,x.length);
      }
    }
    return s>>>0;
  };
}
export function oracle(op,size){
  const chunks=split(data(op,size));
  return {value:job(op,chunks,'special')(),copy:chunks.reduce((a,x)=>a+x.at(-1),0)};
}
export const version='R8.2-1';
