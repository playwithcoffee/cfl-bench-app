import {makeCRC,moduleFor,version,bytes} from './candidates.mjs';
let fn;
onmessage=async({data:{kind,action,n}})=>{
  try{
    if(action==='init'){
      const x=bytes('crc',16384),run=kind==='js8'?makeCRC(8):(await moduleFor(8)).run;
      fn=()=>run(x);
      postMessage({kind,version,value:fn()});
    }else{
      const start=performance.now();
      let digest=0;
      for(let i=0;i<n;i++)digest=(digest+fn())>>>0;
      postMessage({ms:performance.now()-start,digest});
    }
  }catch(e){postMessage({error:String(e)})}
};
