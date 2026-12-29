// Arithmetic on u32 values and products by 17 stays within Number's exact range.
function expected(id,x){
  const max=4294967295;
  switch(id){
    case 1:return x>max-17?undefined:x+17;
    case 2:return x<17?undefined:x-17;
    case 3:return x*17>max?undefined:x*17;
    case 4:return (x&255)+(x>>>24);
    case 5:case 6:return ((x<<24)|((x&65280)<<8)|((x>>>8)&65280)|(x>>>24))>>>0;
    case 8:case 9:case 15:return x%8192;
    case 10:return x%256+7;
    case 11:return x%34>32?undefined:2**(x%34)-1;
    case 12:return (x>>>7)%8192;
    case 13:case 14:case 19:case 20:case 22:case 28:return x;
    case 16:return Math.min(max,x+17);
    case 17:return Math.max(0,x-17);
    case 18:return Math.min(max,x*17);
    case 21:return (x>>>5)&1;
    case 23:{let crc=-1;for(let i=0;i<32;i++){
      crc=(crc>>>1)^(((x^crc)&1)?0x82f63b78:0);x>>>=1;
    }return (~crc)>>>0}
    case 24:return (x+1)>>>0;
    case 25:case 27:return x>>>24;
    case 26:return Math.ceil((x%2147483648)/16)*16;
    case 29:return Math.floor(x/100);
    case 30:return x.toString(2).split('1').length-1;
    default:throw Error('missing oracle');
  }
}
export function model(id,x){
  const a=new Uint32Array(2*x.length);
  x.forEach((v,i)=>{const y=expected(id,v);a[i*2]=y??0;a[i*2+1]=Number(y!==undefined)});
  return a;
}
export function trace(id,n,seed){
  const x=new Uint32Array(n);
  let s=(seed^id)>>>0;
  for(let i=0;i<n;i++){s=(Math.imul(s,1664525)+1013904223)>>>0;x[i]=s}
  x.set([0,1,16,17,18,31,32,33,127,128,255,256,8191,8192,2147483647,2147483648,4294967294,4294967295]);
  return x;
}
