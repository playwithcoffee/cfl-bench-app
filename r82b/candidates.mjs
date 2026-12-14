import {crc32c,tryDecodeUleb128,saturatingAdd,ByteReader} from '../r82/foundation.js';
export const version='R8.2B-1';
export function check(v,msg='Invalid measurement'){if(!v)throw Error(msg)}
export function makeCRC(bits){
  if(bits===0)return x=>crc32c(x);
  const t=new Uint32Array(1<<bits);
  for(let i=0;i<t.length;i++){
    let v=i;
    for(let j=0;j<bits;j++)v=v>>>1^((v&1)?0x82f63b78:0);
    t[i]=v;
  }
  if(bits===8)return (x,p=0)=>{
    let s=~p;
    for(let i=0;i<x.length;i++)s=s>>>8^t[(s^x[i])&255];
    return ~s>>>0;
  };
  return (x,p=0)=>{
    let s=~p;
    for(let i=0;i<x.length;i++){
      s^=x[i];s=s>>>4^t[s&15];s=s>>>4^t[s&15];
    }
    return ~s>>>0;
  };
}
export function decode(x,start){
  if(!(x instanceof Uint8Array)||!Number.isSafeInteger(start)||start<0||start>=x.length)return;
  let low=0,high=0;
  for(let i=0;i<10&&start+i<x.length;i++){
    const b=x[start+i],p=b&127;
    if(i===9&&b!==1)return;
    if(i<4)low|=p<<(7*i);
    else high+=p*2**(7*(i-4));
    if(b<128){
      if(i&&p===0)return;
      return {value:high?(BigInt(high)<<28n)|BigInt(low):BigInt(low),nextOffset:start+i+1};
    }
  }
}
export function add(a,b){
  if(Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&b>=0&&a<=255&&b<=255)return Math.min(255,a+b);
  return saturatingAdd(a,b,8,'unsigned');
}
export function bytes(op,n){
  const x=new Uint8Array(n);
  for(let i=0;i<n;i++)x[i]=(i*73+(i>>>3)*11+17)&255;
  if(op==='uleb'){
    let j=0;
    for(let k=0;j<n;k++){
      const width=Math.min(n-j,1+k%10);
      for(let b=0;b<width;b++,j++)x[j]=b<width-1?128|x[j]:width===10?1:(x[j]&127)||1;
    }
  }
  return x;
}
export function other(op,x,path,api){
  const fast=path!=='generic';
  if(path==='wasm')return ()=>api.wasm({uleb:1,read:2,add:3}[op],x);
  return ()=>{
    let sum=0;
    if(op==='uleb'){
      for(let i=0;i<x.length;){
        const r=(fast?decode:tryDecodeUleb128)(x,i);
        sum+=Number(BigInt.asUintN(32,r.value));i=r.nextOffset;
      }
    }else if(op==='read'){
      const v=fast?new DataView(x.buffer,x.byteOffset,x.length):new ByteReader(x);
      for(let i=0;i<x.length;i+=4)sum+=fast?v.getUint32(i,true):v.tryReadUint(4,'little');
    }else for(let i=0;i<x.length;i+=2)sum+=fast?add(x[i],x[i+1]):Number(saturatingAdd(BigInt(x[i]),BigInt(x[i+1]),8,'unsigned'));
    return sum>>>0;
  };
}
export async function moduleFor(bits){
  const {default:encoded}=await import('./crc'+bits+'.js');
  const binary=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));
  const t=performance.now();
  const {instance:{exports:w}}=await WebAssembly.instantiate(binary);
  const ms=performance.now()-t;
  const view=new Uint8Array(w.memory.buffer,w.input_ptr(),1048576);
  w.init();
  return {ms,view,w,run(x,p=0){view.set(x);return w.crc(x.length,p)>>>0}};
}
