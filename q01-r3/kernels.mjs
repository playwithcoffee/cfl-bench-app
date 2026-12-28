import {checkedAdd,checkedSub,checkedMul} from '../lab/lib/integer/checked.mjs';
import {saturatingAdd,saturatingSub,saturatingMul} from '../lab/lib/integer/saturating.mjs';
import {ByteReader,ByteWriter} from '../lab/lib/binary/byte_io.mjs';
import {BitReader,BitWriter} from '../lab/lib/binary/bit_io.mjs';
import {tryDecodeUleb128,tryEncodeUleb128} from '../lab/lib/binary/uleb128.mjs';
import {BitRange,tryLowMask,tryExtractBits} from '../lab/lib/bits/bit_values.mjs';
import {BitSpan} from '../lab/lib/bits/bit_span.mjs';
import {PackedArray} from '../lab/lib/bits/packed_array.mjs';
import {strongId} from '../lab/lib/identity/strong_id.mjs';
import {FixedVector} from '../lab/lib/container/fixed_vector.mjs';
import {RingBuffer} from '../lab/lib/container/ring_buffer.mjs';
import {SlotMap} from '../lab/lib/container/slot_map.mjs';
import {crc32c,crc32cAppend} from '../lab/lib/hash/crc32c.mjs';
import {functionRef} from '../lab/lib/execution/function_ref.mjs';
import {tryUniformU32,tryUniformU64,tryUniformU64Split} from '../lab/lib/random/uniform_sample.mjs';
import {tryRoundUpToMultipleU64} from '../lab/lib/integer/round_up_multiple.mjs';
import {ScratchArena} from '../lab/lib/memory/scratch_arena.mjs';
import {tryRescaleDecimalI64} from '../lab/lib/integer/decimal_rescale.mjs';
import {StaticRankSelect} from '../lab/lib/algorithm/static_rank_select.mjs';
import {encode} from '../lab/fixtures.mjs';
const tag=Symbol(),lsb='lsb-first',msb='msb-first',hi=(1n<<63n)+1n;
const math=[checkedAdd,checkedSub,checkedMul,saturatingAdd,saturatingSub,saturatingMul];
function crcRef(bytes){
  let h=-1;
  for(const v of bytes){h^=v;for(let j=0;j<8;j++)h=(h>>>1)^((h&1)?0x82f63b78:0)}
  return (~h)>>>0;
}
function draw(v,n,bits){
  const p=BigInt(v)*BigInt(n),m=1n<<BigInt(bits);
  return p%m<m%BigInt(n)?undefined:p/m;
}
function round(v){
  const a=v<0n?-v:v,q=a/100n,t=a%100n;
  return (v<0n?-1n:1n)*(q+BigInt(t>50n||(t===50n&&q%2n===1n)));
}
function field(v,pos,width,write){
  let value=0;
  for(let j=0;j<width;j++){
    const t=pos+j;
    if(write===undefined)value|=((v[t>>3]>>(t%8))&1)<<j;
    else v[t>>3]|=((write>>(width-j-1))&1)<<(7-t%8);
  }
  return value;
}
export function kernel(f,ref=false){
  const {k,x,b,wide,signed,n}=f,buf=new Uint8Array(16384),dv=new DataView(buf.buffer),
    copy=new Uint32Array(buf.buffer),src=new DataView(b.buffer),out=new Uint32Array(16384),split=new Uint32Array(2);
  const input=Array.from(wide.slice(0,64)),rank=(!ref&&[36,46,47].includes(k))?StaticRankSelect.tryMake(input,4096):null;
  const occupied=[];
  if(ref&&[35,36,46,47,58].includes(k))for(let i=0;i<4096;i++)if(x[i>>5]&(1<<(i%32)))occupied.push(i);
  let p;
  function put(v,valid=v!==undefined){
    if(!valid){out[p++]=0;out[p++]=0}
    else if(typeof v==='bigint'){out[p++]=Number(v&0xffffffffn);out[p++]=Number((v>>32n)&0xffffffffn)}
    else{out[p++]=v;out[p++]=0}
    out[p++]=+valid;
  }
  // Keep high-bit unsigned reads out of the polymorphic trace loop.
  // JS lane uses two exact halves. The model decodes bytes separately.
  if(k===17||k===20||k===30){
    function word(i){
      const j=i*4;
      return src.getUint16(j,true)+65536*src.getUint16(j+2,true);
    }
    function exact(i){
      let v=0n;
      for(let j=i*4+3;j>=i*4;j--)v=v*256n+BigInt(b[j]);
      return v;
    }
    if(ref)return function referenceWords(){
      p=0;
      for(let i=0;i<n;i++){
        const a=exact(i);
        if(k===17)put(a%8192n+exact(i+n)%512n<=8192n);
        else if(k===20)put(a===exact(i+n));
        else put(draw(a,2147483649,32));
      }
      return out.subarray(0,p);
    };
    return function unsignedWords(){
      p=0;
      for(let i=0;i<n;i++){
        const a=word(i);
        if(k===17)put(BitRange.tryMake(a%8192,word(i+n)%512).fitsWithin(8192));
        else if(k===20)put(strongId(tag,32,BigInt(a))===strongId(tag,32,BigInt(word(i+n))));
        else put(tryUniformU32(a,2147483649));
      }
      return out.subarray(0,p);
    };
  }
  function run(mode){
    p=0;
    if(k<12){
      const op=k>>1,type=k%2?'unsigned':'signed',width=k%2?64:32;
      for(let i=0;i<n;i++){
        const a=k%2?wide[2*i]:BigInt(x[2*i]|0),d=k%2?wide[2*i+1]:BigInt(x[2*i+1]|0);
        if(!ref)put(math[op](a,d,width,type));
        else{
          const v=op%3===0?a+d:op%3===1?a-d:a*d,lo=k%2?0n:-2147483648n,high=k%2?(1n<<64n)-1n:2147483647n;
          put(v<lo?(op<3?undefined:lo):v>high?(op<3?undefined:high):v);
        }
      }
    }else if(k===21){
      for(let i=0;i<8;i++){
        if(ref){for(let j=0;j<64;j++)put(x[i*64+j]);put(0);continue}
        const v=new FixedVector(64);
        for(let j=0;j<64;j++)v.tryPush(x[i*64+j]);
        for(let j=0;j<64;j++)put(v.at(j));
        while(!v.empty)v.popBack();put(v.size);
      }
    }else if(k===22||k===48){
      const a=ref?null:PackedArray.tryMake(k===22?13:64,1024);
      for(let i=0;i<n;i++){
        const j=x[i+2048],v=k===22?BigInt(x[i]&8191):wide[i];
        if(ref)put(v);else{const ok=a.trySet(j,v);put(a.tryGet(j),ok)}
      }
    }else if(k===23){
      const q=new RingBuffer(65);for(let j=0;j<32;j++)q.tryPush(j);
      for(let i=0;i<n;i++){
        if(ref)put(i<32?i:x[i-32]);
        else{const ok=q.tryPush(x[i]);put(q.tryFront(),ok);q.tryPopFront()}
      }
    }else if([24,44,45,53].includes(k)){
      const live=({24:65,44:64,45:1023,53:32})[k],m=ref?null:new SlotMap(tag,k===24?65:k===53?64:1024,9n);
      const h=Array.from({length:live},(_,i)=>ref?i:m.tryEmplace(()=>i));
      for(let i=0;i<n;i++){
        const j=x[i]%live,old=h[j];
        if(ref){h[j]=x[i];put(x[i])}
        else{m.tryErase(old);h[j]=m.tryEmplace(()=>x[i]);put(m.tryGet(h[j]),m.tryGet(old)===undefined)}
        if(k===53&&i%32===31){
          if(ref)h.forEach(v=>put(v));
          else{const v=new FixedVector(32);for(const a of h)v.tryPush(m.tryGet(a));for(let j=0;j<32;j++)put(v.at(j))}
        }
      }
    }else if(k===25){
      buf.fill(0,0,1024);
      const a=ref?null:BitSpan.tryMake(buf,BitRange.tryMake(0,8192),lsb,true);
      for(const j of x){if(ref)put(1);else{const ok=a.trySet(j,!a.tryGet(j));put(a.tryGet(j),ok)}}
    }else if([28,37,38,39,40,41].includes(k))put(ref?crcRef(b):crc32c(b));
    else if(k===42){
      let c=0;for(let j=0;j<16;j++){c=ref?crcRef(b.subarray(0,(j+1)*64)):crc32cAppend(c,b.subarray(j*64,j*64+64));put(c)}
    }else if([33,49,59].includes(k)){
      for(let i=0;i<n;i++){
        const arena=ref?null:new ScratchArena(128,16,8);let used=0;
        for(let j=0;j<(k===49?17:16);j++){
          const len=k===49||j%2?4:1,v=len===1?x[i*17+j]&255:x[i*17+j];
          if(ref)put(v,j<16);
          else put(arena.tryEmplace(len,len,()=>v)?.value);
          if(k===59){used=Math.ceil(used/len)*len+len;put(used,ref||used===arena.usedBytes)}
        }
        if(arena)arena.reset();put(arena?.liveObjects??0);
      }
    }else if(k===35)put(ref?occupied.length:StaticRankSelect.tryMakeFromU32(x,4096).setBits());
    else if([36,46,47].includes(k)){
      for(let i=0;i<n;i++){
        const end=x[i+128]%4097,ord=x[i+640]%(ref?occupied.length:rank.setBits());
        put(ref?occupied.filter(v=>v<end).length:rank.tryRank1(end));put(ref?occupied[ord]:rank.trySelect1(ord));
      }
    }else if(k===54){
      if(ref){for(let j=0;j<n*256;j++)put(x[j],j%8!==7)}
      else{
        const q=new RingBuffer(32),m=new SlotMap(tag,1,9n),stale=m.tryEmplace(()=>1);
        m.tryErase(stale);const live=m.tryEmplace(()=>1);
        for(let i=0;i<256;i+=16){
          for(let j=0;j<16;j++)q.tryPush(x[i+j]);
          for(let j=0;j<16;j++){put(q.tryFront(),m.tryGet(j%8===7?stale:live)!==undefined);q.tryPopFront()}
        }
      }
    }else if(k===55){
      const body=buf.subarray(0,69);
      for(let i=0;i<32;i++){
        const seq=x[512+i];
        if(ref){dv.setUint32(0,seq,true);buf[4]=64}
        else{new ByteWriter(buf).tryWriteUint(4,seq,'little');tryEncodeUleb128(buf,4,64n)}
        body.set(b.subarray(i*64,i*64+64),5);
        const c=ref?crcRef(body):crc32c(body);
        if(ref)put(c,i%8!==7);
        else{
          const w=new ByteWriter(buf);w.trySeek(69);w.tryWriteUint(4,c,'little');
          if(i%8===7)buf[68]^=128;
          const r=new ByteReader(buf);r.trySeek(69);put(c,r.tryReadUint(4,'little')===crc32c(body));
        }
        put(buf[0]|(buf[4]<<8));
      }
    }else if(k===56){
      const a=ref?new Map():PackedArray.tryMake(5,1024);
      buf.fill(0,0,128);
      const dirty=ref?null:BitSpan.tryMake(buf,BitRange.tryMake(0,1024),lsb,true);
      for(let i=0;i<512;i++){
        const j=x[i]%1024,v=x[512+i]&31;
        if(ref)a.set(j,v);else{a.trySet(j,BigInt(v));dirty.trySet(j,true)}
      }
      for(let j=0;j<1024;j++)if(ref?a.has(j):dirty.tryGet(j))put((j<<5)|(ref?a.get(j):Number(a.tryGet(j))));
    }else if(k===57){
      buf.fill(0,0,424);
      if(ref){dv.setUint32(0,256);for(let i=0;i<256;i++)field(buf,32+13*i,13,x[i]);put(256);put(crcRef(buf.subarray(0,420)));for(const v of x)put(v&8191)}
      else{
        const w=new ByteWriter(buf);w.tryWriteUint(4,256,'big');
        const bw=new BitWriter(buf.subarray(4),msb);for(const v of x)bw.tryWriteBits(BigInt(v&8191),13);
        w.trySeek(420);w.tryWriteUint(4,crc32c(buf.subarray(0,420)),'little');
        const r=new ByteReader(buf);put(r.tryReadUint(4,'big'));r.trySeek(420);put(r.tryReadUint(4,'little'));
        const br=new BitReader(buf.subarray(4),msb);for(let i=0;i<256;i++)put(br.tryReadBits(13));
      }
    }else if(k===58){
      const a=ref?null:StaticRankSelect.tryMakeFromU32(x.subarray(0,128),4096);
      for(let i=128;i<640;i++)put(ref?occupied[x[i]>>>22]:a.trySelect1(tryUniformU32(x[i],1024)));
    }else if(k===60){
      let balance=0n;
      for(let i=0;i<256;i++){
        const a=signed[i],q=BigInt(x[512+i]%99+1),prod=ref?a*q:checkedMul(a,q,64,'signed');
        if(prod===undefined||prod>=1n<<63n){put(undefined);continue}
        const v=ref?round(prod):tryRescaleDecimalI64(prod,4,2,'nearest_ties_even');
        const next=ref?balance+(i%2?-v:v):(i%2?checkedSub:checkedAdd)(balance,v,64,'signed');
        if(next!==undefined)balance=next;put(next);
      }
    }else if(k===61){
      const q=new RingBuffer(32),v=new FixedVector(32),a=[];
      for(let i=0;i<512;i++){
        const value=i%2?(ref?draw(wide[i],hi,64):tryUniformU64(wide[i],hi)):
          (ref?draw(x[i*2],2147483649,32):tryUniformU32(x[i*2],2147483649));
        if(value!==undefined){if(ref)a.push(value);else{q.tryPush(value);v.tryPush(value)}}
        if(i%32===31){
          if(ref){put(a.length);for(const item of a)put(item);a.length=0}
          else{put(v.size);for(let j=0;j<v.size;j++){put(v.at(j),v.at(j)===q.tryFront());q.tryPopFront()}v.clear()}
        }
      }
    }else if(k===63){copy.set(x);out.set(copy);p=x.length}
    else if(k===65){
      let h=2166136261;
      for(let i=0;i<n;i++)h=ref?Number(BigInt.asUintN(32,BigInt(h^x[i])*16777619n)):Math.imul(h^x[i],16777619);
      put(h>>>0);
    }
    else{
      if(k===16)buf.fill(0,0,417);
      const simple=mode?(a=>a^17):(a=>(a+17)>>>0),fn=k===29&&!ref?functionRef(simple):simple;
      for(let i=0;i<n;i++){
        const v=x[i];
        switch(k){
        case 12:{const y=ref?b.subarray(i*16):new ByteReader(b.subarray(i*16)).tryReadBytes(16);put(y[0]|(y[15]<<8),y.buffer===b.buffer);break}
        case 13:{const r=ref?null:new ByteReader(b);r?.trySeek(1+i*8);put(ref?src.getBigUint64(1+i*8,true):r.tryReadUint(8,'little'));break}
        case 14:{const j=1+i*4;if(ref)dv.setUint32(j,v);else{const w=new ByteWriter(buf);w.trySeek(j);w.tryWriteUint(4,v,'big')}put(dv.getUint32(j,true));break}
        case 15:{const r=ref?null:new BitReader(b,lsb);r?.trySeekBits(3+i*13);put(ref?field(b,3+i*13,13):r.tryReadBits(13));break}
        case 16:{if(ref)field(buf,3+i*13,13,v);else{const w=new BitWriter(buf,msb);w.trySeekBits(3+i*13);w.tryWriteBits(BigInt(v&8191),13)}break}
        case 18:put(ref?(1n<<BigInt(i%65))-1n:tryLowMask(64,i%65));break;
        case 19:put(ref?(wide[i]>>BigInt(i%54))&2047n:tryExtractBits(wide[i],64,i%54,11));break;
        case 26:{const a=ref?encode(wide[i]):buf.subarray(0,tryEncodeUleb128(buf,0,wide[i]));put(a.length);for(const y of a)put(y);break}
        case 27:{if(ref){let y=0n;for(let j=0;j<10;j++){const c=b[i*10+j];y|=BigInt(c&127)<<BigInt(7*j);if(c<128)break}put(y,i<96)}
          else put(tryDecodeUleb128(b.subarray(i*10,i*10+10),0)?.value);break}
        case 29:case 64:put(fn(v)>>>0);break;
        case 51:{const bound=256;put(ref?draw(v,bound,32):tryUniformU32(v,bound));break}
        case 31:put(ref?(i%64===0?undefined:(wide[i]+23n)/24n*24n):tryRoundUpToMultipleU64(wide[i],24n));break;
        case 32:case 43:case 52:{const bound=k===52?256n:hi;
          if(ref)put(draw(wide[i],bound,64));
          else if(k===43){const ok=tryUniformU64Split(x[2*i],x[2*i+1],1,2147483648,split);
            out[p++]=ok?split[0]:0;out[p++]=ok?split[1]:0;out[p++]=+ok}
          else put(tryUniformU64(wide[i],bound));break}
        case 34:put(ref?round(signed[i]):tryRescaleDecimalI64(signed[i],2,0,'nearest_ties_even'));break;
        case 50:put(ref?(i%8?signed[i]*1000n:undefined):tryRescaleDecimalI64(signed[i],0,3,'toward_zero'));break;
        case 62:put(v);break;
        default:throw Error('unknown scenario '+k);
        }
      }
      if(k===16)for(let i=0;i<417;i++)put(buf[i]);
    }
    if(p>out.length)throw Error('output overflow');
    return out.subarray(0,p);
  }
  return run;
}
