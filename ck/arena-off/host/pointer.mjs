// Experimental primary-pointer adapter. Native records, not DOM targets, drive selection.
export function establishPointer(m,host,geo,target,onRecord,onGap,onError,enabled=()=>true) {
 const t=1, require=(ok,msg)=>{if(!ok)throw Error(msg)};
 require(m._ck_ptr_start(t)===0,'POINTER_START');
 let active=null,closed=false,paused=false;
 const release=()=>{const id=active;active=null;if(id!==null&&target.hasPointerCapture(id))target.releasePointerCapture(id)};
 function gap(reason){if(closed||paused)return;paused=true;const status=m._ck_ptr_gap(t);release();require(status===2,'POINTER_GAP='+status);onGap(reason)}
 function guarded(fn){return e=>{if(closed||paused||!e.isTrusted)return;try{fn(e)}catch(err){onError(err)}}}
 function submit(e,kind){const b=geo.read();const dev=({mouse:1,touch:2,pen:3})[e.pointerType];
  require(Number.isInteger(e.pointerId)&&e.pointerId>0&&e.pointerId<=0xffffffff&&dev,'POINTER_ID_OR_DEVICE');
  const status=m._ck_ptr_submit(t,e.pointerId,dev,kind,e.clientX,e.clientY,e.timeStamp,b.surface.revision,b.viewport.revision);
  if(status===2){gap('native-discontinuity');return false}require(status===0,'POINTER_SUBMIT='+status);
  const fields=Array.from({length:11},(_,i)=>m._ck_ptr_read(t,i));require(fields.every(Number.isFinite),'POINTER_RECORD');
  require(m._ck_ptr_pop(t)===0,'POINTER_POP');const [epoch,sequence,id,device,type,time,u,v,inside,surfaceRevision,viewportRevision]=fields;
  onRecord({epoch,sequence,id,device,kind:type,time,u,v,inside:!!inside,surfaceRevision,viewportRevision});return true;
 }
 const down=guarded(e=>{if(!enabled()||active!==null||!e.isPrimary||e.button!==0||!['mouse','touch','pen'].includes(e.pointerType))return;
  if(!document.hasFocus()||document.visibilityState!=='visible'){gap('focus');return} e.preventDefault();active=e.pointerId;target.setPointerCapture(active);submit(e,1)});
 const up=guarded(e=>{if(e.pointerId!==active||e.button!==0)return;e.preventDefault();try{submit(e,2)}finally{release()}});
 const cancel=guarded(e=>{if(e.pointerId===active)gap('pointer-cancel')});
 const lost=guarded(e=>{if(e.pointerId===active)gap('capture-lost')});
 const listeners=[['pointerdown',down],['pointerup',up],['pointercancel',cancel],['lostpointercapture',lost]];
 for(const [n,fn] of listeners)target.addEventListener(n,fn);
 return Object.freeze({gap,resume(){if(closed||!paused)return false;host.read();if(m._ck_ptr_resume(t)!==0)return false;paused=false;return true},epoch:()=>m._ck_ptr_epoch(t),close(){if(closed)return;closed=true;for(const [n,fn] of listeners)target.removeEventListener(n,fn);release();m._ck_ptr_close(t)}});
}
