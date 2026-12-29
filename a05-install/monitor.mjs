const median=a=>{
  const b=[...a].sort((x,y)=>x-y),i=b.length>>1;
  return (b[i]+b[b.length-1-i])/2;
};
let baseline;
function probe(){
  let h=0x519b4d;
  const t=performance.now();
  for(let i=0;i<16777216;i++)h=Math.imul(h^i,16777619);
  const ms=performance.now()-t;
  if(ms<=0||!Number.isFinite(ms))throw Error('probe clock');
  return {ms,h:h>>>0};
}
export function monitor(clock){
  if(!baseline){
    const warm=probe(),samples=Array.from({length:5},probe);
    if(samples.some(t=>t.h!==warm.h))throw Error('baseline checksum');
    baseline={warm,samples,ms:median(samples.map(t=>t.ms))};
  }
  const samples=[];
  return {
    sample(){
      const t=probe();
      if(t.h!==baseline.warm.h)throw Error('probe checksum');
      samples.push(t);
    },
    finish(){
      const times=samples.map(t=>t.ms),center=median(times),flags=[];
      if([...times,...baseline.samples.map(t=>t.ms)].some(t=>t<100*clock.q))flags.push('probe-resolution');
      if(Math.abs(center/baseline.ms-1)>.2)flags.push('baseline-shift');
      if(times.some(t=>Math.abs(t/center-1)>.25))flags.push('local-excursion');
      if(baseline.samples.some(t=>Math.abs(t.ms/baseline.ms-1)>.25))flags.push('unstable-baseline');
      return {baseline,samples,center,flags};
    }
  };
}
