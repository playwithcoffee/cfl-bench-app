function quantile(x,q){
  const a=x.slice().sort((a,b)=>a-b),i=(a.length-1)*q,j=Math.floor(i);
  return a[j]+(i-j)*(a[Math.ceil(i)]-a[j]);
}
const median=x=>quantile(x,.5);
export function describe(values){
  if(!values.length||values.some(x=>!Number.isFinite(x)||x<=0))return null;
  const m=median(values),q1=quantile(values,.25),q3=quantile(values,.75);
  const shift=median(values.slice(values.length/2))/median(values.slice(0,values.length/2))-1;
  return {median:m,q1,q3,mad:median(values.map(x=>Math.abs(x-m))),relativeIQR:(q3-q1)/m,shift};
}
export function summarize(raw,paths){
  const rows=raw.filter(t=>t.phase==='measure'),flags=[],msPerUnit={};
  for(const p of paths){
    const a=rows.filter(t=>t.p===p),s=describe(a.map(t=>t.ms/t.units));
    msPerUnit[p]=s;
    if(!s){flags.push('invalid-clock-'+p);continue}
    if(a.some(t=>!t.precise))flags.push('short-'+p);
    if(a.some(t=>t.ms>250))flags.push('long-'+p);
    if(s.relativeIQR>.15)flags.push('spread-'+p);
    if(Math.abs(s.shift)>.10)flags.push('drift-'+p);
  }
  const logs=[],before=[],after=[];
  if(paths.includes('E'))for(const j of rows.filter(t=>t.p==='J')){
    const e=rows.find(t=>t.p==='E'&&t.block===j.block);
    if(!e||j.ms<=0||e.ms<=0)continue;
    const log=Math.log((j.ms/j.units)/(e.ms/e.units));
    logs.push(log);(j.position<e.position?before:after).push(log);
  }
  if(paths.includes('E')){
    if(logs.length<6||before.length!==after.length)flags.push('balance');
    if(before.length&&after.length&&median(before)*median(after)<0)flags.push('order');
  }
  return {msPerUnit,flags,pairs:logs.length,pairedJoverE:logs.length?Math.exp(median(logs)):null,
    standing:flags.length?'flagged':'descriptive'};
}
