import {scenarios} from './assets.mjs';
const sizes={12:64,13:128,14:256,15:256,16:256,21:8,24:512,26:128,27:128,28:1,33:64,35:1,36:512,
  37:1,38:1,39:1,40:1,41:1,42:16,44:512,45:512,46:512,47:512,49:64,53:256,54:1,55:1,56:1,57:1,58:1,59:64,60:1,61:1,63:1};
const crcSize={28:1024,37:16,38:64,39:16384,40:262144,41:1048576,42:1024};
const hi=1n<<63n,max=2n*hi-1n;
export function encode(v){
  const a=[];
  do{const b=Number(v&127n);v>>=7n;a.push(b+(v?128:0))}while(v);
  return a;
}
export function fixture(k,salt=0){
  let s=(parseInt(scenarios[k===43?32:k===64?29:k].seedHex,16)^salt)>>>0;
  const seed=s;
  const rng=()=>s=(Math.imul(s,1664525)+1013904223)>>>0;
  function permutation(n){
    const a=Array.from({length:n},(_,i)=>i);
    for(let i=n-1;i;i--){const j=rng()%(i+1);[a[i],a[j]]=[a[j],a[i]]}
    return a;
  }
  const n=sizes[k]??1024;
  const lengths={12:256,13:258,14:256,15:106,16:256,17:2048,18:2,19:2048,20:2048,21:512,22:3072,23:1024,
    24:512,25:1024,26:256,27:320,29:1024,30:1024,31:2048,32:2048,33:1088,34:2048,35:128,36:1152,
    43:2048,44:512,45:512,46:1152,47:1152,48:3072,49:1088,50:2048,51:1024,52:2048,53:256,54:256,
    55:544,56:1024,57:256,58:640,59:1088,60:768,61:1024,62:1024,63:4096,64:1024,65:1024};
  const x=new Uint32Array(crcSize[k]?crcSize[k]/4:lengths[k]??(k%2?4096:2048));
  const b=new Uint8Array(x.buffer),wide=new BigUint64Array(x.buffer),signed=new BigInt64Array(x.buffer);
  for(let i=0;i<x.length;i++)x[i]=rng();
  if(k<12){
    const perm=permutation(1024),op=(k>>1)%3;
    for(let i=0;i<n;i++){
      const j=2*perm[i],bad=i<128;
      if(k%2){
        const value=wide[j]&((1n<<56n)-1n);
        wide[j]=bad?(op===1?0n:max):value+256n;
        wide[j+1]=BigInt(2+rng()%100);
      }else{
        const neg=i%2!==0;
        x[j]=bad?(neg?-2147483648:2147483647):rng()%2000001-1000000;
        x[j+1]=(op===2?1:((op===1)!==neg?-1:1))*(rng()%99+2);
      }
    }
  }
  if(k===20)for(let i=0;i<n;i++)x[1024+i]=x[i]^(i%2);
  if(k===22||k===48)x.set(permutation(1024),2048);
  if(k===25)x.set(permutation(8192).slice(0,n));
  if(k===26||k===27)for(let i=0;i<128;i++){
    const v=[BigInt(rng()%128),BigInt(128+rng()%16256),BigInt(rng())|1n<<28n,hi|BigInt(rng())][i%4];
    if(k===26)wide[i]=v;
    else b.set(i<96?encode(v):i%2?[128,0]:Array(10).fill(255),i*10);
  }
  if(k===31)for(let i=0;i<1024;i++)wide[i]=i%64===0?max:wide[i]>>1n;
  if(k===34)for(let i=0;i<1024;i++)signed[i]=signed[i]/1000n*100n+BigInt(i%4?i%49:50);
  if(k===50)for(let i=0;i<1024;i++)signed[i]=i%8?signed[i]/10000n:hi-1n;
  if(k===60)for(let i=0;i<256;i++)signed[i]=i%32?BigInt(x[i*2]%2000001-1000000):hi-1n;
  if([35,36,46,47,58].includes(k)){
    const count=({46:16,47:4080,58:1024})[k]??2048;
    x.fill(0,0,128);
    for(const i of permutation(4096).slice(0,count))x[i>>>5]|=1<<(i%32);
  }
  return {k,x,b,wide,signed,seed,n,units:crcSize[k]??(scenarios[k].unit==='trace'?1:n)};
}
