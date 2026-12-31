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
