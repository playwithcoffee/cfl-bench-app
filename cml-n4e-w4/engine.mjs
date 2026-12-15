export const variants = ['H', 'F02', 'F02C', 'F02M', 'I245'];
export const works = ['spatial','geometry','algebra','physics','batch'];
export const seeds = [17,293];
export const orders = {"17": [[0, 1, 4, 2, 3], [1, 2, 0, 3, 4], [2, 3, 1, 4, 0], [3, 4, 2, 0, 1], [4, 0, 3, 1, 2], [0, 1, 2, 3, 4]], "293": [[3, 2, 4, 1, 0], [4, 3, 0, 2, 1], [0, 4, 1, 3, 2], [1, 0, 2, 4, 3], [2, 1, 3, 0, 4], [1, 2, 3, 4, 0]]};
export async function loadEngine(factory, bytes, locateFile) {
  let out=[], err=[];
  const m=await factory({wasmBinary:bytes,locateFile,print:x=>out.push(String(x)),printErr:x=>err.push(String(x))});
  return {run(work,seed,n,rows){
    out=[];err=[];
    const before=m._cml_heap_bytes();const t=performance.now();
    const rc=m._cml_run(works.indexOf(work),seed,n,rows?1:0);
    const ms=performance.now()-t;const after=m._cml_heap_bytes();
    if(rc!==0 || err.length)throw Error(`Execution failed (${rc}): ${err.join('\n')}`);
    return {output:out.join('\n')+'\n',ms,heapBefore:before>>>0,heapAfter:after>>>0};
  }};
}
export function verifyOutput(observed, expected) {if(observed!==expected)throw Error('Mathematical output mismatch');}
export async function hash(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');}
