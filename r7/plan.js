export const profiles=['wifi','delay'].flatMap(network=>[0,8388608].map(reservedBytes=>({network,reservedBytes})));
// Run both unreserved profiles before allocating. Reverse network order for the second pair.
export const orderFor=s=>s==='B'?[2,0,1,3]:[0,2,3,1];
export function stressOrder(s){
  const rows=[['js','main'],['wasm','worker'],['wasm','main'],['js','worker']];
  return s==='B'?rows.reverse():rows;
}
export const builds=['js','serial','parallel','stream','hybrid'];
export function laneFor(build){
  return ['js','hybrid'].includes(build)?build:'wasm';
}
export function* plan(rounds,sequence="A"){
  const order=orderFor(sequence),mirror=sequence==="B";
  for(const profile of order){
    for(let round=0;round<rounds;round++){
      for(const n of Boolean(round%2)!==mirror?[255,32]:[32,255]){
        for(let i=0;i<builds.length;i++){
          const build=builds[((mirror?4-i:i)+round*2+profile+(n===255?3:0))%builds.length];
          for(const mode of ['fresh','repeat']) yield {profile,round,n,build,mode};
        }
      }
    }
  }
}
export function validReport(data,manifest){
  if(data?.schema!==7 || !['A','B'].includes(data.sequence) || ![1,3].includes(data.rounds) || !Array.isArray(data.trials)) return false;
  const expected=[...plan(data.rounds,data.sequence)];
  if(data.status==='HOLD') return typeof data.error==='string' && data.trials.length<=expected.length;
  if(data.status!=='PASS' || data.trials.length!==expected.length ||
     JSON.stringify(data.manifest)!==JSON.stringify(manifest) ||
     JSON.stringify(data.profiles)!==JSON.stringify(profiles) ||
     JSON.stringify(data.completed)!==JSON.stringify(orderFor(data.sequence))) return false;
  const timing=x=>Number.isFinite(x)&&x>=0;
  return expected.every((step,i)=>{
    const r=data.trials[i];
    if(!r || Object.keys(step).some(k=>r[k]!==step[k]) || r.lane!==laneFor(step.build) ||
      r.checked!==50 || !timing(r.readyProxyMs) || !timing(r.probes?.full?.medianUs) ||
      r.heapSamples?.[7]?.replays!==512) return false;
    if(r.lane==='js') return true;
    if(r.lane==='hybrid' && (r.checkedAfterSwitch!==50 || !timing(r.switchMs))) return false;
    return r.wasm?.method===(r.lane==='hybrid'?'stream':step.build) &&
      r.wasm.memoryBytes===131072 && timing(r.wasm.loadMs);
  });
}
