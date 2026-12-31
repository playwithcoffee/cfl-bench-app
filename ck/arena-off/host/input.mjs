// One selected observe-only physical KeyA source, current Window/document.
// Direct callbacks, two native C++ records; no polling, worker or action mapping.
export function establishInput(instance,host,geo,onStatus) {
    const token=1, doc=document, owner=window;
    let live=true, keyHook=null;
    const scalar=(fn,f)=>{const v=fn(token,f);return Number.isNaN(v)?null:v;};
    function status() {
        const f=i=>scalar(instance._ck_input_state,i);
        const epoch=f(0);
        return epoch===null?null:{epoch,gap:f(1),missing:f(2),count:f(3),
            keyState:f(4),clockOrigin:f(5)};
    }
    function take() {
        const f=i=>scalar(instance._ck_input_front,i);
        const epoch=f(0);
        if(epoch===null)return null;
        const e={epoch,sequence:f(1),kind:f(2),timestamp:f(3),
            surface:{revision:f(4),css:{left:f(6),top:f(7),width:f(8),height:f(9)},
                dpr:f(10),estimatedWidth:f(11),estimatedHeight:f(12)},
            viewport:{revision:f(5),layoutWidth:f(13),layoutHeight:f(14),
                visual:f(15)===1?{width:f(16),height:f(17),offsetLeft:f(18),
                    offsetTop:f(19),scale:f(20)}:null}};
        if(instance._ck_input_pop(token)!==0)throw Error("INPUT_POP_REFUSED");
        return e;
    }
    function removeKeys() {
        if(!keyHook)return;
        owner.removeEventListener("keydown",keyHook);
        owner.removeEventListener("keyup",keyHook);
        keyHook=null;
    }
    function removeAll() {
        removeKeys();
        owner.removeEventListener("blur",onBlur);
        doc.removeEventListener("visibilitychange",onVisibility);
        owner.removeEventListener("pagehide",onPagehide);
    }
    function close() {
        if(!live)return 1;
        const result=instance._ck_input_close(token);
        live=false;removeAll();return result;
    }
    function abort(error) {
        // Failed local path closes Host authority; pending input inaccessible.
        try{host.close();}finally{close();}
        throw error;
    }
    function notify(kind,result,facts) {
        onStatus({kind,result,facts,status:status()});
    }
    function lifecycle(event,reason) {
        if(!live||!event.isTrusted)return;
        try {
            const facts=host.read(), s=status();
            if(!s)return;
            const lost=reason===2?facts.focus!==1:facts.visibility!==1;
            const result=lost?instance._ck_input_gap(token,s.epoch,reason):0;
            notify("lifecycle",result,facts);
        } catch(e){abort(e);}
    }
    function onBlur(e){lifecycle(e,2);}
    function onVisibility(e){lifecycle(e,3);}
    function onPagehide(e) {
        if(!e.isTrusted)return;
        close(); // Cleanup remains legal after parent admission closes.
    }
    function install(epoch) {
        keyHook=e=>{
            if(!live||!e.isTrusted||e.code!=="KeyA")return;
            try {
                const facts=host.read(), s=status();
                if(!s)return;
                const kind=e.type==="keyup"?2:e.repeat?3:1;
                if(s.epoch!==epoch||s.gap) {
                    // Gate first: old registration cannot publish in new epoch.
                    notify("stale",instance._ck_input_submit(token,epoch,kind,e.timeStamp,0,0),facts);
                    return;
                }
                const b=geo.read();
                const result=instance._ck_input_submit(token,epoch,kind,e.timeStamp,
                    b.surface.revision,b.viewport.revision);
                notify("key",result,facts);
            } catch(e){abort(e);}
        };
        owner.addEventListener("keydown",keyHook,{passive:true});
        owner.addEventListener("keyup",keyHook,{passive:true});
    }
    function reconcile(epoch) {
        if(!live||!Number.isInteger(epoch)||epoch<=0||epoch>0xffffffff)return 3;
        try {
            host.read();
            const result=instance._ck_input_ack(token,epoch);
            if(result!==0)return result;
            removeKeys();install(epoch);return 0;
        }catch(e){abort(e);}
    }
    geo.read();
    if(instance._ck_input_start(token,performance.timeOrigin)!==0)
        throw Error("INPUT_START_REFUSED");
    try {
        owner.addEventListener("blur",onBlur,{passive:true});
        doc.addEventListener("visibilitychange",onVisibility,{passive:true});
        owner.addEventListener("pagehide",onPagehide,{passive:true});
        install(status().epoch);
    } catch(e){abort(e);}
    return Object.freeze({status,take,reconcile,close,
        abandoned:()=>scalar(instance._ck_input_state,6)});
}

// Optional consumer gate profile. Does not change the native KeyA ABI.
export class ChaplinInputGuard {
    #held = new Map(); #active = false; #flushing = false; #listeners = [];
    constructor({onDown, onUp, target=globalThis.window, owner=globalThis.window,
                 document=owner?.document, capacity=256}={}) {
        if(typeof onDown!=="function" || typeof onUp!=="function" || !target || !owner || !document || !Number.isSafeInteger(capacity) || capacity<1) throw new TypeError("INPUT_CONFIG");
        Object.assign(this,{onDown,onUp,target,owner,document,capacity});
    }
    get heldCount(){return this.#held.size;}
    #listen(t,n,f){t.addEventListener(n,f);this.#listeners.push([t,n,f]);}
    #down(id,e){
        if(!this.#active || this.#flushing || this.#held.has(id))return;
        if(this.#held.size>=this.capacity){this.releaseAll("overflow");throw Error("INPUT_CAPACITY");}
        // Reserve before invoking consumer code; reentrant cancellation is settled after return.
        const entry={pending:true,cancelled:null};this.#held.set(id,entry);
        let snapshot;
        try{snapshot=this.onDown(e,id);}catch(error){if(this.#held.get(id)===entry)this.#held.delete(id);throw error;}
        entry.pending=false;
        if(snapshot==null){if(this.#held.get(id)===entry)this.#held.delete(id);return;}
        entry.snapshot=snapshot;
        if(entry.cancelled)this.onUp(snapshot,entry.cancelled.event,id,entry.cancelled.reason);
    }
    #up(id,event,reason){
        const entry=this.#held.get(id);if(!entry)return;
        this.#held.delete(id);
        if(entry.pending){entry.cancelled={event,reason};return;}
        this.onUp(entry.snapshot,event,id,reason);
    }
    releaseAll(reason="manual"){
        if(this.#flushing)return;
        this.#flushing=true;const errors=[];
        try{for(const id of [...this.#held.keys()]){try{this.#up(id,null,reason);}catch(e){errors.push(e);}}}
        finally{this.#flushing=false;}
        if(errors.length)throw new AggregateError(errors,"INPUT_RELEASE_FAILED");
    }
    attach(){
        if(this.#active || this.#flushing)return this;
        this.#active=true;
        const code=e=>typeof e.code==="string" && e.code && e.code!=="Unidentified"?e.code:null;
        const pointer=e=>Number.isSafeInteger(e.pointerId)?"pointer:"+e.pointerId:null;
        try{
            this.#listen(this.target,"keydown",e=>{const id=code(e);if(id&&!e.repeat)this.#down(id,e);});
            this.#listen(this.owner,"keyup",e=>{const id=code(e);if(id)this.#up(id,e,"keyup");});
            this.#listen(this.target,"pointerdown",e=>{const id=pointer(e);if(id)this.#down(id,e);});
            for(const name of ["pointerup","pointercancel","lostpointercapture"]){
                const t=name==="lostpointercapture"?this.target:this.owner;
                this.#listen(t,name,e=>{const id=pointer(e);if(id)this.#up(id,e,name);});
            }
            this.#listen(this.target,"pointerleave",e=>{const id=pointer(e);if(id&&!this.target.hasPointerCapture?.(e.pointerId))this.#up(id,e,"pointerleave");});
            for(const name of ["blur","contextmenu","pagehide"])this.#listen(this.owner,name,()=>this.releaseAll(name));
            this.#listen(this.document,"visibilitychange",()=>{if(this.document.hidden)this.releaseAll("visibilitychange");});
        }catch(e){this.detach();throw e;}
        return this;
    }
    detach(){
        this.#active=false;
        for(const [t,n,f] of this.#listeners.splice(0))t.removeEventListener(n,f);
        this.releaseAll("detach");
    }
}
