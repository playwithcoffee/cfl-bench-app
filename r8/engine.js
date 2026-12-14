import {input,timed,createEngine,clock} from './workload.js';
import {requireOK,crc} from './protocol.mjs';
export function tick(){
  let best=Infinity;
  for(let i=0;i<32;i++){
    const a=clock();let b=a;
    for(let j=0;j<100000&&b===a;j++)b=clock();
    if(b>a)best=Math.min(best,b-a);
  }
  requireOK(isFinite(best),'Clock unavailable');
  return best;
}
export async function prepare(){
  const e=await createEngine(),x=input(0,16384);
  for(const mode of ['js','wasm']){
    for(const [a,expected] of [[new Uint8Array(),0],[new Uint8Array(4),0x48674bc7],[x,crc]])
      requireOK(e[mode](0,a)===expected,'CRC parity');
    for(const n of [-1,3,16388]){
      let refused=false;
      try{batch(mode,n,1)}catch{refused=true}
      requireOK(refused);
    }
  }
  function batch(mode,n,count){
    requireOK(n===16384&&Number.isInteger(count)&&count>=1&&count<=512,'Invalid batch');
    return timed(()=>e[mode](0,x),count);
  }
  return (mode,count)=>batch(mode,16384,count);
}
