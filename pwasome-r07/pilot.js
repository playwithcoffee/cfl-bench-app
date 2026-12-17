const now=()=>performance.now(),tick=()=>new Promise(r=>setTimeout(r,0))
const data=(n,j=0)=>Uint8Array.from({length:n},(_,i)=>(197*i+(i>>>8)+11+j)&255)
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('')
function need(x,m){if(!x)throw Error(m)}
function encode(engine,b,expected){
 const t=now(),r=engine.encode(b),ms=now()-t
 need(r.ok&&r.bytes.length===expected.length&&r.bytes.every((x,i)=>x===expected.charCodeAt(i)),'Hex mismatch')
 return ms
}
async function histogram(factory,n,adaptive,guard){
 const input=[data(n),data(n,1)],bins=input.map(a=>{
  const b=new Uint32Array(256);for(const x of a)b[x]++;return b
 })
 const engines=[],jobs=[],offset=[0,0],steps=[],slices=[],frames=[],beats=[]
 let rate=32768,raf,timer
 try{
  for(let i=0;i<2;i++){
   const engine=await factory();engines.push(engine)
   const job=engine.createHistogram(BigInt(n));need(job.ok,'Job creation');jobs.push(job.job)
  }
  let last=now(),beat=last
  function frame(){const t=now();frames.push(t-last);last=t;raf=requestAnimationFrame(frame)}
  raf=requestAnimationFrame(frame)
  timer=setInterval(()=>{const t=now();beats.push(t-beat);beat=t},16)
  const start=now()
  while(Math.min(...offset)<n){
   guard()
   const first=steps.length,s=now()
   do{
    const j=offset[0]<=offset[1]?0:1,o=offset[j]
    const budget=adaptive?Math.max(4096,Math.floor(Math.max(0,2-(now()-s))*rate/4096)*4096):65536
    const k=Math.min(n-o,65536,budget)
    const t=now(),r=jobs[j].step(BigInt(o),input[j].subarray(o,o+k),k),dt=now()-t
    need(r.ok&&r.consumed===k&&r.progress.processedTotal===BigInt(o+k),'Histogram progress')
    offset[j]+=k;steps.push([j,o,k,dt])
    rate=.75*rate+.25*Math.min(1048576,k/Math.max(.05,dt))
   }while(adaptive&&Math.min(...offset)<n&&steps.length-first<8&&now()-s<2)
   const end=now()
   if(Math.min(...offset)<n)await tick()
   slices.push([first,steps.length-first,end-s,now()-end])
  }
  const elapsed=now()-start
  for(let j=0;j<2;j++){
   const snap=jobs[j].copyCounters(),b=snap.bytes,v=new DataView(b.buffer,b.byteOffset,b.byteLength)
   need(snap.progress.phase==='Finished'&&b.length===2048&&bins[j].every((x,i)=>BigInt(x)===v.getBigUint64(8*i,true)),'Histogram mismatch')
  }
  return {bytesPerJob:n,adaptive,elapsed,steps,slices,frames,beats,countersChecked:512}
 }finally{
  cancelAnimationFrame(raf);clearInterval(timer)
  for(const j of jobs)j.close()
  for(const e of engines)e.close()
 }
}
export async function pilot(root,out,guard,stage){
 const order=i=>i%2?['F','XH']:['XH','F']
 const moduleFor=(v,i)=>import(root+'s'+i+'/'+(v==='F'?'experimental/default':'baseline/xh')+'/pwasome-xh.mjs')
 const vectors=[64,4096,8192,65536].map(size=>{const b=data(size);return {b,expected:hex(b)}})
 const factories={},engines={}
 out.startup=[];out.hex=[];out.histogram=[]
 try{
  for(let i=0;i<3;i++)for(const variant of order(i)){
   guard();stage('Engine startup · '+variant,20+out.startup.length*3)
   const start=now(),m=await moduleFor(variant,i+1),loaded=now()
   const make=m.createHexHistogramEngine
   factories[variant]=make
   const e=await make(),ready=now()
   try{
    const b=vectors[0],r=e.encode(b.b),useful=now()
    need(r.ok&&new TextDecoder().decode(r.bytes)===b.expected,'First result')
    const w=now(),second=await make(),warm=now()
    try{
     const warmResult=second.encode(b.b),usefulWarm=now()
     need(warmResult.ok&&new TextDecoder().decode(warmResult.bytes)===b.expected,'Warm result')
     out.startup.push({variant,pair:i,importMs:loaded-start,readyMs:ready-start,usefulMs:useful-start,warmReadyMs:warm-w,warmUsefulMs:usefulWarm-w})
    }finally{second.close()}
   }finally{e.close()}
   await tick()
  }
  for(const v of order(0)){
   engines[v]=await factories[v]()
   for(const x of vectors)encode(engines[v],x.b,x.expected)
  }
  for(let i=0;i<5;i++)for(const v of order(i)){
   guard();stage('Hex · pair '+(i+1)+' of 5',40+out.hex.length/2)
   for(const x of vectors)out.hex.push({pair:i,variant:v,bytes:x.b.length,ms:encode(engines[v],x.b,x.expected)})
   await tick()
  }
 }finally{for(const e of Object.values(engines))e.close()}
 for(let i=0;i<3;i++)for(const n of [262144,4194304])for(const adaptive of (i%2?[true,false]:[false,true])){
  guard();stage('Histogram · round '+(i+1)+' of 3',60+out.histogram.length*3)
  out.histogram.push({round:i,...await histogram(factories.F,n,adaptive,guard)})
 }
 guard()
}
