import {journal} from './journal.mjs'
export const base=new URL('./',import.meta.url).href
export const initial='3b80b4a0fdbbc143f7e5d66591b48877171372fdbcd7cdcaaf85cac64022e7bb'
export const prefix='cbl-sdk-'+encodeURIComponent(base)+'-'
export const key='pwa-a05-install-1-home'
export const sentinel='pwasome-update-audit-'+encodeURIComponent(base)
export const check=(condition,text)=>{if(!condition)throw Error(text)}
export const digest=async bytes=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
export const hash=async value=>Array.from(await digest(new TextEncoder().encode(JSON.stringify(value))),n=>n.toString(16).padStart(2,'0')).join('')
export async function read(name){
 const db=await journal(key)
 try{return await db.get(name)}finally{await db.close()}
}
export async function write(name,value){
 const db=await journal(key)
 try{await db.put(name,value)}finally{await db.close()}
 check(await hash(await read(name))===await hash(value),'Readback failed')
}
export async function verify(before){
 const marker=await read('marker')
 check(before?.initial===initial&&marker?.app&&marker.revision===initial&&await hash(marker)===before.digest,'Original record missing or changed')
 const r=await caches.match(base+'audit-marker',{cacheName:sentinel})
 check(await r?.text()===before.id,'Unrelated cache missing')
 const keys=(await caches.keys()).filter(n=>n.startsWith(prefix))
 check(keys.length===1&&keys[0]===prefix+before.next,'Unexpected cache generation')
 return {marker,keys,foreignCache:true}
}
export async function save(result){
 const blob=new File([JSON.stringify({sha256:await hash(result),payload:result})],'PWAsome_update_'+result.id+'.json',{type:'application/json'})
 const button=document.querySelector('button')
 button.hidden=false;button.textContent='Save JSON'
 button.onclick=async()=>{
  if(navigator.canShare?.({files:[blob]}))try{await navigator.share({files:[blob]});return}catch{}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=blob.name;document.body.append(a);a.click();a.remove()
 }
}
