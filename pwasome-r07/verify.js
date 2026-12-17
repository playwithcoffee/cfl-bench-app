export const pins = {
 "baseline/x/hex.mjs": {
  "bytes": 5021,
  "sha256": "af5fbaf8dfae1bccb76680ed6a478d97e1743be4d84b89d543865e80f1510d5b"
 },
 "baseline/x/hex.wasm": {
  "bytes": 1669,
  "sha256": "6704a4989ecd187da5b1b319796c668476c88d84e3caf7e0e475ce84d1b5adb4"
 },
 "baseline/x/pwasome-hex.mjs": {
  "bytes": 18667,
  "sha256": "caf674ef85fa83e7110ec04cbf8a77a518d1f231cfccbd3bd193eca6afe5c374"
 },
 "baseline/x/descriptor.json": {
  "bytes": 1933,
  "sha256": "b07ebf6bb81aa105af82bfda70acadbdcd7697404ff3058f98d37cc0e4479f89"
 },
 "baseline/x/manifest.json": {
  "bytes": 3596,
  "sha256": "e2f2d04f36c9ee7069a2f0ef3c51782f77433e98e58ccf61f4e49ab3fc43ae2e"
 },
 "baseline/h/histogram.mjs": {
  "bytes": 5459,
  "sha256": "3e00d40326b28abf57aac981f4b4517502b46e50260c614130b460877ee02e0a"
 },
 "baseline/h/histogram.wasm": {
  "bytes": 3343,
  "sha256": "c02f674f5def630719325a3a72ca77655b89791304d1eb497246a557194619f7"
 },
 "baseline/h/pwasome-histogram.mjs": {
  "bytes": 26349,
  "sha256": "0e75d0eb99171aa2f21a9c489cd7f798bdf321c42b1d348e6939f16cc26f834c"
 },
 "baseline/h/descriptor.json": {
  "bytes": 3042,
  "sha256": "924365e1fbb6c937b674a23eaa9d2f356f8037b0356967f4a8c99b425629b21f"
 },
 "baseline/h/manifest.json": {
  "bytes": 2418,
  "sha256": "51c6f891c04a6d0c4fe22ef7befe1724d726076ea79cead5753b5268c574d02b"
 },
 "baseline/xh/pwasome-xh.mjs": {
  "bytes": 27106,
  "sha256": "db5f25c44607fd2b705d9bf26ac758e831f9ad463f758d33f7e3c7a6954fd079"
 },
 "baseline/xh/xh.mjs": {
  "bytes": 5386,
  "sha256": "88369f58152818b822064b92a4eaa38a8245a8ebdaee5682335c6392b3bd700d"
 },
 "baseline/xh/xh.wasm": {
  "bytes": 3836,
  "sha256": "9d13ebb227264ead387209ea17c8317ba6edeed0f0eb3400fb0fc596fb8a673b"
 },
 "baseline/xh/descriptor.json": {
  "bytes": 2988,
  "sha256": "10b7ddfd1a4b9e7e5ac48cfdacb6ea797da8fb237684758d3eefe6e7474b69e4"
 },
 "baseline/xh/manifest.json": {
  "bytes": 2390,
  "sha256": "cfdf44abc00f6d78c56c83c8a96758a97f6e0369d7f2b0010f905b7f8b166ea1"
 },
 "cache/cache.mjs": {
  "bytes": 5364,
  "sha256": "09ef2da89e683b6332439be7b009739e26c0acf3ae51f78e399b424dd8ad8a10"
 },
 "cache/index.mjs": {
  "bytes": 144,
  "sha256": "b1eadf6e7bd9b85a17d6b13de50ad3c90eebe735048a41f9462ef88badc42161"
 },
 "experimental/default/pwasome-xh.mjs": {
  "bytes": 27220,
  "sha256": "2a9c76869ccf06d496c8e0c49c3daec013dad7dfdf4eb915432d387beb87bdc2"
 },
 "experimental/default/xh.mjs": {
  "bytes": 5386,
  "sha256": "88369f58152818b822064b92a4eaa38a8245a8ebdaee5682335c6392b3bd700d"
 },
 "experimental/default/xh.wasm": {
  "bytes": 3836,
  "sha256": "9d13ebb227264ead387209ea17c8317ba6edeed0f0eb3400fb0fc596fb8a673b"
 },
 "experimental/default/manifest.json": {
  "bytes": 2441,
  "sha256": "5d7fe3af513e4ef1927fcd8cec2c1999e26fcce9652cc409d5ced9ccc7a981ec"
 },
 "experimental/default/descriptor.json": {
  "bytes": 2988,
  "sha256": "10b7ddfd1a4b9e7e5ac48cfdacb6ea797da8fb237684758d3eefe6e7474b69e4"
 },
 "manifest.json": {
  "bytes": 3845,
  "sha256": "01bfc6612a49116ffff6ed2c3ccc077992df8daf6be9aab77c7dbc2d3945d90c"
 }
};
const fail=m=>{throw Error(m)};
export async function verify(buffer,progress=()=>{}){
 if(buffer.byteLength>262144||buffer.byteLength<22)fail('ZIP size outside bounds');
 const a=new Uint8Array(buffer),v=new DataView(buffer),u16=p=>v.getUint16(p,true),u32=p=>v.getUint32(p,true),decode=new TextDecoder('utf-8',{fatal:true});
 let e=a.length-22;while(e>=0&&(u32(e)!==0x06054b50||e+22+u16(e+20)!==a.length))e--;if(e<0)fail('Missing ZIP directory');
 const n=u16(e+10),start=u32(e+16);if(u16(e+4)||u16(e+6)||u16(e+8)!==n||n!==Object.keys(pins).length||start+u32(e+12)!==e)fail('Unexpected directory');
 let p=start;const result=new Map(),ranges=[];
 for(let i=0;i<n;i++){
 if(p+46>e||u32(p)!==0x02014b50)fail('Invalid directory entry');
 const flags=u16(p+8),method=u16(p+10),size=u32(p+24),packed=u32(p+20),nl=u16(p+28),xl=u16(p+30),cl=u16(p+32),off=u32(p+42);
 if(p+46+nl+xl+cl>e||flags!==0||![0,8].includes(method)||u16(p+34))fail('Unsupported ZIP entry');
 const name=decode.decode(a.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;
 if(!Object.hasOwn(pins,name)||result.has(name)||size!==pins[name].bytes)fail('Unexpected member');
 if(off+30>start||u32(off)!==0x04034b50||u16(off+6)!==flags||u16(off+8)!==method||u32(off+18)!==packed||u32(off+22)!==size)fail('Local header mismatch');
 const begin=off+30+u16(off+26)+u16(off+28),end=begin+packed;
 if(end>start||decode.decode(a.subarray(off+30,off+30+u16(off+26)))!==name||ranges.some(([l,r])=>off<r&&end>l))fail('Invalid member range');ranges.push([off,end]);
 let bytes;if(method===0){bytes=a.slice(begin,end)}else{const reader=new Blob([a.subarray(begin,end)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();const chunks=[];let total=0;try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>size)fail('Inflation limit');chunks.push(value)}}finally{await reader.cancel();}bytes=new Uint8Array(total);let j=0;for(const c of chunks){bytes.set(c,j);j+=c.length}}
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');if(bytes.length!==size||hash!==pins[name].sha256)fail('Fingerprint mismatch: '+name);result.set(name,bytes);progress(result.size);
 }if(p!==e)fail('Directory length mismatch');return result;
}