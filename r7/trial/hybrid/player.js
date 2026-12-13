const lane="hybrid";
const query=location.search;
const n=Number(new URLSearchParams(query).get('n'));
const now=()=>performance.now();
const params=new URLSearchParams(query);
const result={lane,n,wasm:{},probes:{},pair:params.get('id'),observedMode:params.get('mode'),
  observedBuild:params.get('build'),network:params.get('profile')};
const send=data=>parent.postMessage(data,location.origin);
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const heap=()=>performance.memory?.usedJSHeapSize??null;
let bridge;
const build=new URLSearchParams(query).get('build');
async function load(){
  const method=lane==='hybrid'?'stream':build;
  const metrics=result.wasm;
  metrics.method=method;
  const start=now();
  async function instantiate(){
    const begin=now();
    metrics.fetchStartMs=begin;
    const response=await fetch('./compact.wasm'+query);
    if(!response.ok) throw Error('Wasm fetch failed');
    metrics.headersMs=now()-begin;
    if(method==='stream'){
      if(!WebAssembly.instantiateStreaming) throw Error('Streaming unavailable');
      const compiled=await WebAssembly.instantiateStreaming(response);
      metrics.streamTotalMs=now()-begin;
      return compiled;
    }
    const bytes=await response.arrayBuffer();
    metrics.fetchMs=now()-begin;
    const compile=now();
    const compiled=await WebAssembly.instantiate(bytes);
    metrics.instantiateMs=now()-compile;
    return compiled;
  }
  metrics.bridgeStartMs=now();
  const module=import('./bridge.js'+query).then(m=>{
    metrics.bridgeMs=now()-metrics.bridgeStartMs;
    return m;
  });
  if(method==='serial') await module;
  const [adapter,{instance}]=await Promise.all([module,instantiate()]);
  bridge=adapter.bind(instance,metrics);
  metrics.loadMs=now()-start;
  return bridge.replay;
}
async function input(){
  const response=await fetch('./'+n+'.bin'+query);
  if(!response.ok) throw Error('Missing journal');
  return new Uint8Array(await response.arrayBuffer());
}
function board(snapshot){
  if(snapshot?.nextTurn!==BigInt(n+1) || snapshot.moves.length!==n) throw Error('Invalid replay');
  const target=document.querySelector('main');
  const cells=document.createDocumentFragment();
  for(const piece of snapshot.board){
    const button=document.createElement('button');
    if(piece){button.className='p'+piece;button.disabled=true;}
    else button.onclick=()=>{button.className='p1';button.disabled=true;};
    cells.append(button);
  }
  target.replaceChildren(cells);
}
function resources(){
  return [...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')]
    .filter(e=>!e.name.startsWith('data:')).map(e=>({file:new URL(e.name).pathname.split('/').pop(),
      startMs:e.startTime,endMs:e.responseEnd,workerStart:e.workerStart,delivery:e.deliveryType??null,transfer:e.transferSize,encoded:e.encodedBodySize,duration:e.duration}));
}
let sink=0;
function timed(fn,count){
  const begin=now();
  for(let i=0;i<count;i++) sink=(sink+fn(i))>>>0;
  return now()-begin;
}
async function measure(name,fn){
  timed(fn,2);
  let count=1;
  while(timed(fn,count)<5 && count<32768) count*=2;
  timed(fn,count);
  const samples=[];
  for(let i=0;i<7;i++){
    await frame();
    samples.push(1000*timed(fn,count)/count);
  }
  result.probes[name]={count,us:samples};
}
function audit(fn,fixtures){
  for(const f of fixtures){
    const value=fn(Uint8Array.from(atob(f.payload),c=>c.charCodeAt(0)));
    if(!f.valid){
      if(value!==undefined) throw Error('Accepted '+f.id);
      continue;
    }
    if(value?.nextTurn!==BigInt(f.n+1)||value.moves.length!==f.n ||
       !f.board.every((piece,i)=>piece===value.board[i])) throw Error('Board '+f.id);
    const cells=Array.from({length:256},(_,i)=>i);
    let seed=12345;
    if(f.id.startsWith('shuffled')){
      for(let i=255;i>0;i--){
        seed=(Math.imul(1664525,seed)+1013904223)>>>0;
        const j=Math.floor(seed/4294967296*(i+1));
        [cells[i],cells[j]]=[cells[j],cells[i]];
      }
    }
    value.moves.forEach((m,i)=>{
      if(m.actorId!==(i%2?18446744073709551615n:1n)||m.turn!==BigInt(i+1)||
        m.cell!==cells[i]||m.piece!==1+i%2) throw Error('Move '+f.id);
    });
  }
  return fixtures.length;
}
async function run(){
  result.hostStartMs=now();
  const [data,first]=await Promise.all([input(),lane==='wasm'?load():
    import('./single.js'+query).then(m=>m.replayTurnJournal)]);
  result.inputsReadyMs=now();
  const snapshot=first(data);
  result.firstReplayMs=now()-result.inputsReadyMs;
  board(snapshot);
  result.domMs=now();
  await frame();
  await frame();
  result.readyProxyMs=now();
  result.initial=resources();
  const start=now();
  const next=lane==='hybrid'?await load():first;
  result.switchMs=now()-start;
  result.loaded=resources();
  const warm=fn=>i=>fn(data).board[i%256];
  result.heapBefore=heap();
  await measure('full',warm(next));
  result.heapAfter=heap();
  if(bridge){
    await measure('copy',i=>{bridge.copy(data);return i;});
    await measure('residentKernel',()=>bridge.kernel(data.length));
    await measure('unpack',i=>bridge.unpack(n).board[i%256]);
  }
  if(lane==='hybrid') await measure('js',warm(first));
  // Keep the stress sample after all latency probes and outside the first-load path.
  result.heapSamples=[];
  for(let block=0;block<8;block++){
    await frame();
    const elapsedMs=timed(warm(next),64);
    result.heapSamples.push({replays:(block+1)*64,elapsedMs,heap:heap()});
  }
  const fixtures=parent.r7Fixtures;
  result.checked=audit(first,fixtures);
  if(next!==first) result.checkedAfterSwitch=audit(next,fixtures);
  result.sink=sink;
  send({result});
}
run().catch(error=>send({error:String(error)}));
