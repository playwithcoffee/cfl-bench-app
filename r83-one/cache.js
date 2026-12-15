// Benchmark-only single journal buffer. No Pwasome code.
export function createCache(){
  let bytes;
  return {cache:{
    put(key,x){bytes=x.slice();return {kind:'stored'}},
    get(){return {bytes:bytes.slice()}},
    clear(){bytes=undefined}
  }};
}
