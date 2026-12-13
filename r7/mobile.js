const id=name=>document.getElementById(name);
export function prepare(report){
  for(const field of ['label','rounds','sequence']) id(field).disabled=true;
  report.mobile={pixelRatio:devicePixelRatio,screen:[screen.width,screen.height],
    touchPoints:navigator.maxTouchPoints,deviceMemoryGiB:navigator.deviceMemory??null,
    platform:navigator.userAgentData?.platform??navigator.platform,
    language:navigator.language,connection:navigator.connection?.effectiveType??null};
  id('run').scrollIntoView({block:'start'});
}
export async function complete(report){
  for(const field of ['label','rounds','sequence']) id(field).disabled=false;
  id('status').textContent=report.status==='PASS'?'PASS · Download your JSON report below.':'HOLD · '+report.error;
  id('save').scrollIntoView({block:'center'});
}
