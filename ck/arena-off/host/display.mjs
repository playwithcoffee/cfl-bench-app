// Selected Window presentation domain, one fixed attachment, one consumer.
// No timer, polling, rearm, worker or GPU operation in this adapter.
export function establishDisplay(instance,host,geo,onDelivery,onFault){
    const token=1,owner=window,doc=document;
    if(typeof owner.requestAnimationFrame!=="function"||
        typeof owner.cancelAnimationFrame!=="function"||
        typeof performance.now!=="function")throw Error("DISPLAY_PROFILE_UNAVAILABLE");
    let live=true,slot=null,requests=0,cancels=0,callbacks=0,visibilityEvents=0;
    function snapshot(){
        const f=i=>instance._ck_display_read(token,i);
        if(Number.isNaN(f(0)))return null;
        const stamp=f(8);
        return {open:f(0)===1,eligible:f(1)===1,epoch:f(2),id:f(3),requestEpoch:f(4),
            outcome:f(5),clockOrigin:f(6),now:f(7),callback:Number.isNaN(stamp)?null:stamp};
    }
    function stats(){return {requests,cancels,callbacks,visibilityEvents,pendingNative:slot!==null};}
    function sample(){
        const observed=performance.now();
        if(instance._ck_display_sample(token,observed)!==0)throw Error("DISPLAY_CLOCK_REFUSED");
        return observed;
    }
    function disposeSlot(){
        if(!slot)return;
        const old=slot;slot=null;
        if(old.handle!==null){owner.cancelAnimationFrame(old.handle);++cancels;}
    }
    function close(){
        if(!live)return 1;
        live=false;
        const result=instance._ck_display_close(token);
        try{disposeSlot();}finally{
            doc.removeEventListener("visibilitychange",onVisibility);
            owner.removeEventListener("pagehide",onPagehide);
        }
        return result;
    }
    function fault(e){try{close();}finally{onFault(e);}}
    function refresh(){
        if(!live)throw Error("DISPLAY_CLOSED");
        const b=geo.read();
        const result=instance._ck_display_observe(token,b.surface.revision,b.viewport.revision);
        if(result!==0)throw Error("DISPLAY_OBSERVATION_REFUSED="+result);
        const s=snapshot();
        if(slot&&s.outcome!==1)disposeSlot();
        return s;
    }
    function onVisibility(e){
        if(!live||!e.isTrusted)return;
        ++visibilityEvents;
        try{refresh();}catch(error){fault(error);}
    }
    function onPagehide(e){if(e.isTrusted)close();}
    function request(){
        if(!live)return {status:1,request:null};
        refresh();sample();
        const status=instance._ck_display_request(token);
        if(status!==0)return {status,request:null};
        const s=snapshot(), q={epoch:s.requestEpoch,id:s.id,handle:null};
        slot=q;
        try{
            q.handle=owner.requestAnimationFrame(stamp=>{
                ++callbacks;
                // This closure owns only its original request; never touch a newer slot.
                if(!live||slot!==q)return;
                slot=null;
                try{
                    const ready=refresh();
                    if(ready.outcome!==1){onDelivery({request:{epoch:q.epoch,id:q.id},
                        timestamp:stamp,status:5,snapshot:ready,stats:stats()});return;}
                    sample();
                    const result=instance._ck_display_deliver(token,q.epoch,q.id,stamp);
                    onDelivery({request:{epoch:q.epoch,id:q.id},timestamp:stamp,status:result,
                        snapshot:snapshot(),stats:stats()});
                }catch(e){fault(e);}
            });
            ++requests;
        }catch(e){
            slot=null;instance._ck_display_fail(token,q.epoch,q.id);
            throw e;
        }
        return {status:0,request:{epoch:q.epoch,id:q.id}};
    }
    function cancel(q){
        if(!live)return 1;
        if(!q||![q.epoch,q.id].every(n=>Number.isInteger(n)&&n>0&&n<=0xffffffff))return 3;
        const result=instance._ck_display_cancel(token,q.epoch,q.id);
        if(result===0)disposeSlot();
        return result;
    }
    if(instance._ck_display_start(token,performance.timeOrigin,performance.now())!==0)
        throw Error("DISPLAY_START_REFUSED");
    try{
        doc.addEventListener("visibilitychange",onVisibility,{passive:true});
        owner.addEventListener("pagehide",onPagehide,{passive:true});
        refresh();
    }catch(e){close();throw e;}
    return Object.freeze({snapshot,stats,sample,refresh,request,cancel,close});
}
