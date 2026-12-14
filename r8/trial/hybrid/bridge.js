export function bind(instance,metrics){
  const api=instance.exports;
  metrics.memoryBytes=api.memory.buffer.byteLength;
  if(metrics.memoryBytes!==131072) throw Error('Unexpected Wasm capacity');
  const input=new Uint8Array(api.memory.buffer,api.input_ptr(),8192);
  const offset=api.result_ptr();
  const bytes=new Uint8Array(api.memory.buffer,offset,3072);
  const fields=new DataView(api.memory.buffer,offset,3072);
  function copy(data){input.set(data);}
  function kernel(size){return api.replay(size);}
  function unpack(n){
    if(n<0) return undefined;
    const moves=[];
    for(let i=0;i<n;i++){
      const p=256+i*11;
      moves.push({actorId:fields.getBigUint64(p,true),cell:bytes[p+8],piece:bytes[p+9],turn:BigInt(bytes[p+10]+1)});
    }
    return {board:bytes.slice(0,256),moves,nextTurn:BigInt(n+1)};
  }
  function replay(data){
    if(data.length>input.length) return undefined;
    copy(data);
    return unpack(kernel(data.length));
  }
  return {replay,copy,kernel,unpack};
}
