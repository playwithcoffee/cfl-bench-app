// Private selected composition, one current Window, fixed target, KeyA and
// one-shot display. No Runtime or shared service.
import {establishHost} from "./session.mjs";
import {establishGeometry} from "./geometry.mjs";
import {establishInput} from "./input.mjs";
import {establishDisplay} from "./display.mjs";

export function establishDirectHost(instance,target,onInput,onDisplay,onFault){
    let host,geo,input,display,terminal=null;
    function cleanup(){
        const errors=[];
        let inputStatus=null,displayStatus=null;
        // Parent C++ admission already revoked. Attempt both independent disposals.
        try{if(input)inputStatus=input.close();}catch(e){errors.push(String(e));}
        try{if(display)displayStatus=display.close();}catch(e){errors.push(String(e));}
        const scalar=n=>Number.isNaN(n)?null:n;
        terminal=Object.freeze({inputStatus,displayStatus,
            abandoned:scalar(instance._ck_input_close_disposition(1)),
            displayOutcome:scalar(instance._ck_display_close_disposition(1)),
            errors:Object.freeze(errors)});
    }
    function close(){const closed=host.close();return {closed,terminal};}
    function fault(e){try{close();}finally{onFault(e);}}
    try{
        host=establishHost(instance,window,cleanup);
        geo=establishGeometry(instance,host,target);
        input=establishInput(instance,host,geo,onInput);
        display=establishDisplay(instance,host,geo,onDisplay,fault);
    }catch(e){host?.close();throw e;}
    return Object.freeze({host,geo,input,display,close,terminal:()=>terminal});
}
