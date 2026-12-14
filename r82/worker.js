import {engine,split,job,now,version,check} from './kernels.mjs';
let api,retained;
onmessage=async({data:{action,x,kind}})=>{
  try{
    if(action==='init'){
      if(kind==='copied')api=await engine();
      postMessage({version,kind});return;
    }
    if(action==='keep'){retained=split(x);postMessage({stored:x.length});return}
    const start=now();
    const chunks=action==='retained'?retained:split(x);
    const value=job('CRC32C',chunks,kind,api)();
    const ms=now()-start;
    if(action==='transfer')postMessage({value,ms,x},[x.buffer]);
    else postMessage({value,ms});
  }catch(e){postMessage({error:String(e)})}
};
