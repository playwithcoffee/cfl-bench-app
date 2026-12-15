let replay,source,reused;
onmessage=async ({data:d})=>{
  try{
    if(d.init){
      const {engine}=await import(d.urls['engine.js']);
      replay=await (await engine(d.lane,k=>d.urls[k],{})).bulk();
      source=d.source;
      reused=new Uint8Array(source.length);
      postMessage({board:Array.from(replay(source).board)});
      return;
    }
    let sum=0;
    for(let i=0;i<d.count;i++){
      const bytes=d.reuse?reused:new Uint8Array(source.length);
      bytes.set(source);
      const r=replay(bytes);
      if(r?.nextTurn!==33n)throw Error('Worker replay');
      sum+=r.moves.length;
    }
    postMessage({sum});
  }catch(e){postMessage({error:String(e)})}
};
