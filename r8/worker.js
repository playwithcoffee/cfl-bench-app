import {prepare,tick} from './engine.js';
import {version} from './protocol.mjs';
const batch=await prepare();
onmessage=({data:{mode,count}})=>postMessage(mode?batch(mode,count):'pong');
postMessage({version,tick:tick()});
