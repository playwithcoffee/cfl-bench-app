export const requireThat=(ok,code)=>{if(!ok)throw Error(code);};
export const uint=(n,max=0xffffffff)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
export const bounded=(p,label,ms=15000)=>{let timer;return Promise.race([p,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error(label+'_TIMEOUT')),ms))]).finally(()=>clearTimeout(timer));}; // watchdog only
export const exact=(a,b)=>!!a&&!!b&&['device','queue','operation','request'].every(k=>a[k]===b[k]);
export const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});return {promise,resolve,reject};};
export const hex=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
export const LIMIT=Object.freeze({resources:24,bytes:2*1024*1024,extent:512,dispatch:64,events:128});
