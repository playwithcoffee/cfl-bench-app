// Only a fresh, explicitly authorized connection may replace a retired owner.
// No payload is accepted by this function.
export async function reconnect(previous,terminal,createModule,intent){
 if(intent?.authorized!==true||!terminal?.wasClean||terminal.code!==1000||terminal.status!=='closed'||terminal!==previous.terminal)
  return {status:'refused',replayed:false};
 const next=previous.createReplacement(await createModule(),terminal,true);
 if(next.status!=='replacement_prepared')return {status:next.status,replayed:false};
 const opened=await next.owner.establish(intent);
 if(opened.status!=='ready')return {status:opened.status,replayed:false};
 const closed=await next.owner.close(opened.reference);
 return {status:closed.status==='closed'&&closed.wasClean&&closed.code===1000?'reconnected':'close_failed',generation:next.generation,replayed:false,closed};
}
