import {checkedAdd,checkedSub,checkedMul} from './lib/integer/checked.mjs';
import {saturatingAdd,saturatingSub,saturatingMul} from './lib/integer/saturating.mjs';
import {ByteReader,ByteWriter} from './lib/binary/byte_io.mjs';
import {BitReader,BitWriter} from './lib/binary/bit_io.mjs';
import {tryDecodeUleb128,tryEncodeUleb128} from './lib/binary/uleb128.mjs';
import {BitRange,tryLowMask,tryExtractBits} from './lib/bits/bit_values.mjs';
import {BitSpan} from './lib/bits/bit_span.mjs';
import {PackedArray} from './lib/bits/packed_array.mjs';
import {strongId} from './lib/identity/strong_id.mjs';
import {FixedVector} from './lib/container/fixed_vector.mjs';
import {RingBuffer} from './lib/container/ring_buffer.mjs';
import {SlotMap} from './lib/container/slot_map.mjs';
import {crc32c} from './lib/hash/crc32c.mjs';
import {functionRef} from './lib/execution/function_ref.mjs';
import {tryUniformU32,tryUniformU64} from './lib/random/uniform_sample.mjs';
import {tryRoundUpToMultipleU64} from './lib/integer/round_up_multiple.mjs';
import {ScratchArena} from './lib/memory/scratch_arena.mjs';
import {tryRescaleDecimalI64} from './lib/integer/decimal_rescale.mjs';
import {StaticRankSelect} from './lib/algorithm/static_rank_select.mjs';
const tag=Symbol(), add=functionRef(x=>(x+1)>>>0);
const bytes=new Uint8Array(10), view=new DataView(bytes.buffer);
const order='lsb-first';
function op(id,x,raw){
  switch(id){
    case 1:return checkedAdd(BigInt(x),17n,32,'unsigned');
    case 2:return checkedSub(BigInt(x),17n,32,'unsigned');
    case 3:return checkedMul(BigInt(x),17n,32,'unsigned');
    case 4:{const span=new ByteReader(raw).tryReadBytes(4);if(span.buffer===raw.buffer)return span[0]+span[3];break}
    case 5:return new ByteReader(raw).tryReadUint(4,'big');
    case 6:if(new ByteWriter(bytes).tryWriteUint(4,x,'big'))return view.getUint32(0,true);break;
    case 8:return new BitReader(raw,order).tryReadBits(13);
    case 9:bytes.fill(0);if(new BitWriter(bytes,order).tryWriteBits(BigInt(x&8191),13))return view.getUint16(0,true);break;
    case 10:return BitRange.tryMake(x&255,7).endOffsetBits();
    case 11:return tryLowMask(32,x%34);
    case 12:return tryExtractBits(BigInt(x),32,7,13);
    case 13:return strongId(tag,32,BigInt(x));
    case 14:{const a=new FixedVector(2);if(a.tryPush(x))return a.at(0);break}
    case 15:{const a=PackedArray.tryMake(13,8);if(a.trySet(4,BigInt(x&8191)))return a.tryGet(4);break}
    case 16:return saturatingAdd(BigInt(x),17n,32,'unsigned');
    case 17:return saturatingSub(BigInt(x),17n,32,'unsigned');
    case 18:return saturatingMul(BigInt(x),17n,32,'unsigned');
    case 19:{const a=new RingBuffer(2);if(a.tryPush(x)){const y=a.tryFront();if(a.tryPopFront())return y}break}
    case 20:{const m=new SlotMap(tag,2,9n,8),h=m.tryEmplace(()=>x),y=m.tryGet(h);
      if(m.tryErase(h)&&m.tryGet(h)===undefined)return y;break}
    case 21:return BitSpan.tryMake(raw,BitRange.tryMake(0,32),order).tryGet(5);
    case 22:if(tryEncodeUleb128(bytes,0,BigInt(x)))return tryDecodeUleb128(bytes,0).value;break;
    case 23:return crc32c(raw);
    case 24:return add(x);
    case 25:return tryUniformU32(x,256);
    case 26:return tryRoundUpToMultipleU64(BigInt(x&0x7fffffff),16n);
    case 27:return tryUniformU64(BigInt(x)<<32n,256n);
    case 28:{const a=new ScratchArena(16,2,8);return a.tryEmplace(4,4,()=>x)?.value}
    case 29:return tryRescaleDecimalI64(BigInt(x),2,0,'toward_zero');
    case 30:return StaticRankSelect.tryMake([BigInt(x)],32).tryRank1(32);
    default:throw Error('unknown operation');
  }
}
export function direct(id,input,output){
  for(let i=0;i<input.length;i++){
    const raw=(id===4||id===5||id===8||id===21||id===23)?new Uint8Array(input.buffer,input.byteOffset+i*4,4):null;
    const y=op(id,input[i],raw);
    output[2*i]=Number(y??0);output[2*i+1]=Number(y!==undefined);
  }
  return output;
}
