let reg;
export async function connect(){
  reg=await navigator.serviceWorker.register('../r8/trial/control.js',{scope:'../r8/trial/',updateViaCache:'none'});
  for(let i=0;i<200 && reg.active?.state!=='activated';i++) await new Promise(r=>setTimeout(r,100));
  if(reg.active?.state!=='activated') throw Error('Delivery worker unavailable');
}
export function trace(action,id,mode){
  return new Promise((resolve,reject)=>{
    const c=new MessageChannel();
    const timer=setTimeout(()=>{c.port1.close();reject(Error('Worker timeout: '+action));},10000);
    c.port1.onmessage=({data})=>{
      clearTimeout(timer);
      c.port1.close();
      if(data.error) reject(Error(data.error)); else if(action==='begin'&&data.release!=='R8.1-1') reject(Error('Worker version mismatch'));else resolve(data.rows);
    };
    reg.active.postMessage({action,id,mode},[c.port2]);
  });
}
