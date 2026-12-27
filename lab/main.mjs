import {prepare,execute} from './controller.mjs';
const button=document.querySelector('button'),progress=document.querySelector('progress'),out=document.querySelector('output');
let file,name;
window.addEventListener('pagehide',e=>{if(!e.persisted&&file)URL.revokeObjectURL(file)});
function save(){
  const a=document.createElement('a');a.href=file;a.download=name;
  document.body.append(a);a.click();a.remove();
}
function show(text,n){
  out.textContent=text;progress.hidden=false;progress.value=n;button.textContent='Running · '+n+' / 68';
}
button.onclick=async()=>{
  if(file)return save();
  button.disabled=true;
  try{
    const {report,json}=await execute(show);
    file=URL.createObjectURL(new Blob([json],{type:'application/json'}));
    name='CFL_'+report.status+'_'+report.runId+'.json';
    button.textContent='Save JSON again';
    progress.value=report.rows.length;
    out.textContent=report.status==='PASS'?
      (report.timingStanding==='DESCRIPTIVE'?'Run complete.':'Run complete. Check timing flags in the JSON.')+' Reload for a new run.':
      'Partial result available. '+(report.error||'Review the JSON.');
    save();
  }catch(e){out.textContent=String(e);button.textContent='Retry'}
  finally{button.disabled=false}
};
prepare().then(resume=>{
  button.textContent=resume?'Resume benchmark':'Run benchmark';
  button.disabled=false;
}).catch(e=>{out.textContent=String(e);button.textContent='Retry';button.disabled=false});
