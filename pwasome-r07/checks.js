const input=n=>Uint8Array.from({length:n},(_,i)=>(i*197+(i>>>8)+11)&255)
export async function run(root){
 const results=[]
 for(const [route,path,factory] of [
  ['X','baseline/x/pwasome-hex','createHexEngine'],
  ['H','baseline/h/pwasome-histogram','createHistogramEngine'],
  ['XH','baseline/xh/pwasome-xh','createHexHistogramEngine'],
  ['F','experimental/default/pwasome-xh','createHexHistogramEngine'],
  ['Cache','cache/index','createCache']]){
  const row={route,checks:[],status:'HOLD'}
  results.push(row)
  function check(value,name){
   if(!value)throw Error(name)
   row.checks.push(name)
  }
  try{
   const make=(await import(root+path+'.mjs'))[factory]
   if(route==='Cache'){
    const open=()=>make({ttlMs:60000,maxEntries:2}).cache
    const c=open(),d=open(),b=input(8)
    try{
     check(c.put('a',b).kind==='stored','store')
     b.fill(0)
     const hit=c.get('a')
     check(hit.bytes.every((v,i)=>v===input(8)[i])&&hit.bytes.length===8,'write isolation')
     hit.bytes.fill(0)
     check(c.get('a').bytes[0]===11&&d.get('a').kind==='miss','read and owner isolation')
     check(c.put('a',input(65537)).code==='limit'&&c.get('a').bytes[0]===11,'atomic oversized rejection')
     c.put('b',input(1));c.get('a');c.put('c',input(1))
     check(c.get('b').kind==='miss'&&c.get('a').kind==='hit','LRU')
     check(c.put('t',input(1),5).kind==='stored','short TTL')
     await new Promise(resolve=>setTimeout(resolve,30))
     check(c.get('t').kind==='miss','expiry')
    }finally{c.clear();d.clear()}
    check(c.inspect().chargedBytes===0&&d.inspect().entries===0,'clear')
   }else{
    for(let pass=1;pass<=2;pass++){
     const e=await make()
     try{
      if(route!=='H'){
       for(const n of pass===1?[0,1,64,4096,8192,65536]:[257]){
        const b=input(n),expected=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('')
        const r=e.encode(b)
        check(r.ok&&r.bytes.length===expected.length&&r.bytes.every((x,i)=>x===expected.charCodeAt(i)),'hex '+n)
       }
       check(e.encode(input(65537)).error==='capacity'&&!e.encode([]).ok,'hex invalid and overflow')
      }
      if(route!=='X'){
       check(!e.createHistogram(-1n).ok,'negative total')
       for(const n of pass===1?[0,1,65536,262144,4194304,999]:[257]){
        const data=input(n),job=e.createHistogram(BigInt(n)).job
        const stop=n===999
        try{
         check(!e.createHistogram(0n).ok,'exclusive '+n)
         let offset=0
         if(n>0){
          check(job.step(1n,input(1),1).error==='stale-sequence'&&job.progress().progress.processedTotal===0n,'stale offset '+n)
          if(n===65536&&route!=='H'){
           const hex=e.encode(new Uint8Array([0,171,255]))
           check(hex.ok&&new TextDecoder().decode(hex.bytes)==='00abff'&&job.progress().progress.processedTotal===0n,'combined engine isolation')
          }
          if(n===65536)check(!job.step(0n,input(65537),65536).ok,'chunk overflow')
         }
         while(offset<n){
          const chunk=data.subarray(offset,offset+65536)
          const budget=stop?47:n===65536?65536:16381
          const r=job.step(BigInt(offset),chunk,budget)
          offset+=Math.min(budget,chunk.length)
          if(!r.ok||r.progress.processedTotal!==BigInt(offset))throw Error('step '+n+' '+r.error)
          if(stop){check(job.stop().progress.phase==='Stopped'&&!job.step(47n,input(1),1).ok,'stop and reject resume');break}
         }
         const snap=job.copyCounters(),bins=new Uint32Array(256)
         for(const x of data.subarray(0,offset))bins[x]++
         const v=new DataView(snap.bytes.buffer,snap.bytes.byteOffset,snap.bytes.length)
         check(snap.progress.phase===(stop?'Stopped':'Finished')&&v.byteLength===2048&&bins.every((x,i)=>BigInt(x)===v.getBigUint64(8*i,true)),'256 bins '+offset)
        }finally{job.close();job.close()}
        check(!job.progress().ok,'retired job '+n)
       }
      }
     }finally{e.close();e.close()}
     check(!(route==='H'?e.createHistogram(0n):e.encode(input(1))).ok,'retired engine '+pass)
    }
   }
   row.status='PASS'
  }catch(e){row.failure=String(e.code||e.message).replace(/https?:[^ ]+/g,'[local]').slice(0,120)}
 }
 return results
}
