// Optional window entry. A positive health decision belongs to the application.
export function snapshotClient(sw=navigator.serviceWorker){
  const pending=new Set()
  let disposed=false,checking
  async function rpc(message,worker=sw.controller){
    if(!worker||disposed)throw Error('NO_CONTROLLER')
    return new Promise((resolve,reject)=>{
      const {port1,port2}=new MessageChannel()
      function finish(err,value){
        clearTimeout(timer)
        pending.delete(cancel)
        port1.close()
        if(err)reject(err)
        else resolve(value)
      }
      const cancel=()=>finish(Error('DISPOSED'))
      const timer=setTimeout(()=>finish(Error('UNKNOWN_COMPLETION')),8000)
      pending.add(cancel)
      port1.onmessage=e=>finish(worker===sw.controller?null:Error('CHANGED'),e.data)
      try{worker.postMessage(message,[port2])}catch(e){finish(e)}
    })
  }
  return {
    check(){
      if(disposed)return Promise.reject(Error('DISPOSED'))
      if(checking)return checking
      // Bound the caller, not the native job. Keep a timed-out result shared
      // until that job settles, so retries cannot pile up browser requests.
      checking=new Promise((resolve,reject)=>{
        const finish=(error,state)=>{
          if(!pending.delete(cancel))return
          clearTimeout(timer)
          if(error)reject(error)
          else resolve(state)
        }
        const cancel=()=>finish(Error('DISPOSED'))
        const timer=setTimeout(()=>finish(Error('UPDATE_TIMEOUT')),8000)
        pending.add(cancel)
        Promise.resolve().then(async()=>{
          if(!pending.has(cancel))return
          const reg=await sw.getRegistration()
          if(!pending.has(cancel))return
          if(!reg)throw Error('NOT_REGISTERED')
          await reg.update()
          return reg.waiting?'waiting':reg.installing?'installing':'current'
        }).then(state=>{checking=undefined;finish(null,state)},
          error=>{checking=undefined;finish(error||Error('UPDATE_FAILED'))})
      })
      return checking
    },
    async observe(){
      const state=await rpc({type:'PWASOME_GET_GENERATION'})
      if(!state?.id||!state.revision||!state.scope||!Array.isArray(state.precacheUrls))throw Error('INVALID_SNAPSHOT')
      return state
    },
    async confirmReady(generation,{ready,dirty,retainPrevious=false}){
      if(ready!==true||dirty!==false)return {kind:'deferred',reason:'health'}
      const {id,scope,revision}=generation
      return rpc({type:'PWASOME_CONFIRM_V1',id,scope,revision,ready,dirty,retainPrevious})
    },
    dispose(){disposed=true;for(const cancel of pending)cancel()}
  }
}
