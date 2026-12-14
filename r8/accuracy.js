export function describe(values){
  if(!values.length||values.some(x=>!Number.isFinite(x)||x<0)) throw Error('Invalid sample');
  const a=[...values].sort((x,y)=>x-y);
  function q(p){
    const k=(a.length-1)*p;
    return a[Math.floor(k)]+(k%1)*(a[Math.ceil(k)]-a[Math.floor(k)]);
  }
  const median=q(.5),q1=q(.25),q3=q(.75),iqr=q3-q1;
  const outliers=values.flatMap((x,i)=>x<q1-1.5*iqr||x>q3+1.5*iqr?[i]:[]);
  const relativeIqr=median>0?iqr/median:null;
  return {n:a.length,min:a[0],q1,median,q3,max:a.at(-1),relativeIqr,outliers,
    quality:a.length<3?'limited':median===0?'resolution':relativeIqr>.2?'variable':'measured'};
}
export function checkCache(r,manifest){
  const lane=r.lane;
  const names=['board.html','player.js',r.n+'.bin'];
  if(lane!=='wasm') names.push('single.js');
  if(lane!=='js') names.push('bridge.js','compact.wasm');
  if(!Array.isArray(r.cache)||r.cache.length!==names.length) return false;
  return names.every(name=>{
    const asset=lane+'/'+name;
    const row=r.cache.find(x=>x.asset===asset);
    const delay=r.mode==='fresh'&&r.profile>=2?150+Math.ceil(manifest.assets['trial/'+asset].gzip*8/1500):0;
    return row?.verified===true && !row.error && row.mode===r.mode &&
      row.source===(r.mode==='repeat'?'cache':'fetch') && row.delayMs===delay;
  });
}
