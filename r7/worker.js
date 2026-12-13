import {createEngine,timed} from './workload.js';
const engine=await createEngine();
let x;
onmessage=({data:{kind,count,input}})=>{
  if(input) x=input;
  postMessage(timed(()=>engine[kind](0,x),count));
};
postMessage({ready:true});
