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
export function summarize(report){
  const summary={groups:[],operations:[],allocations:[],cache:{fetch:0,cache:0},warnings:[]};
  for(const r of report.trials) for(const row of r.cache) summary.cache[row.source]++;
  const buckets=new Map();
  for(const trial of report.trials){
    const {profile,build,n,mode}=trial;
    const key=[profile,build,n,mode].join('/');
    if(!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(trial);
  }
  for(const [key,rows] of buckets){
    const {profile,build,n,mode}=rows[0];
    const readyMs=describe(rows.map(r=>r.readyProxyMs));
    const replayUs=describe(rows.map(r=>r.probes.full.medianUs));
    summary.groups.push({profile,build,n,mode,readyMs,replayUs});
    for(const [metric,stat] of Object.entries({readyMs,replayUs}))
      if(stat.quality==='variable') summary.warnings.push(key+'/'+metric);
  }
  for(const row of report.lab.batches){
    const result={name:row.name,size:row.size};
    for(const kind of ['js','wasm','resident']){
      const samples=row[kind];
      const dist=describe(samples.map(s=>1000*s.ms/s.count));
      result[kind]=dist;
      if(dist.quality!=='measured'||samples.some(s=>s.ms<2)) summary.warnings.push([row.name,row.size,kind].join('/'));
    }
    result.pairedSpeedup=describe(row.js.map((s,i)=>(s.ms/s.count)/(row.wasm[i].ms/row.wasm[i].count)));
    summary.operations.push(result);
  }
  for(const size of [4096,65536,1048576]) for(const reuse of [false,true]){
    summary.allocations.push({size,reuse,ms:describe(report.lab.allocations.filter(x=>x.size===size && x.reuse===reuse).map(x=>x.ms))});
  }
  return summary;
}
