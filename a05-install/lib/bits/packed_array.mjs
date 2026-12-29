/**
 * CFL-JS v0.1.1 logical PackedArray (CF-FN-0015).
 * Bit-exact parity with ChaplinFoundationLibrary M4.2 include/chaplin/foundation/v0/bits/packed_array.hpp.
 * v0.1.1: caps logicalBits <= 0xFFFFFFFF (preventing 32-bit shift truncation) and adds word-level equals().
 */
const PACKED_TOKEN = Symbol('PackedArray.tryMake');
const MAX_LOGICAL_BITS = 0xFFFFFFFF;
function isSafeNonNegInt(v) {
    return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
function isU32(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xFFFFFFFF;
}
export class PackedArray {
    #width;
    #count;
    #logicalBits;
    #words;
    #maskLo;
    #maskHi;
    constructor(width, count, token) {
        if (token !== PACKED_TOKEN) {
            throw new TypeError('PackedArray requires PackedArray.tryMake');
        }
        this.#width = width;
        this.#count = count;
        this.#logicalBits = width * count;
        const wordCount = Math.floor(this.#logicalBits / 32) + (this.#logicalBits % 32 === 0 ? 0 : 1);
        this.#words = new Uint32Array(wordCount);
        if (width <= 32) {
            this.#maskLo = width === 32 ? 0xFFFFFFFF : ((1 << width) - 1) >>> 0;
            this.#maskHi = 0;
        }
        else {
            this.#maskLo = 0xFFFFFFFF;
            const hiBits = width - 32;
            this.#maskHi = hiBits === 32 ? 0xFFFFFFFF : ((1 << hiBits) - 1) >>> 0;
        }
    }
    static tryMake(width, count) {
        if (!isSafeNonNegInt(width) || width < 1 || width > 64)
            return undefined;
        if (!isSafeNonNegInt(count))
            return undefined;
        if (count > Math.floor(MAX_LOGICAL_BITS / width))
            return undefined;
        return new PackedArray(width, count, PACKED_TOKEN);
    }
    capacity() { return this.#count; }
    width() { return this.#width; }
    logicalBits() { return this.#logicalBits; }
    clear() { this.#words.fill(0); }
    equals(other) {
        if (!(other instanceof PackedArray) ||
            this.#width !== other.#width ||
            this.#count !== other.#count) {
            return false;
        }
        const a = this.#words;
        const b = other.#words;
        for (let i = 0; i < a.length; ++i) {
            if (a[i] !== b[i])
                return false;
        }
        return true;
    }
    #readBits32(bitOffset, bitCount) {
        if (bitCount === 0)
            return 0;
        const wordIdx = bitOffset >>> 5;
        const shift = bitOffset & 31;
        let val = this.#words[wordIdx] >>> shift;
        if (bitCount > 32 - shift) {
            val = (val | (this.#words[wordIdx + 1] << (32 - shift))) >>> 0;
        }
        const mask = bitCount === 32 ? 0xFFFFFFFF : ((1 << bitCount) - 1) >>> 0;
        return (val & mask) >>> 0;
    }
    #writeBits32(bitOffset, bitCount, value) {
        if (bitCount === 0)
            return;
        const wordIdx = bitOffset >>> 5;
        const shift = bitOffset & 31;
        const mask = bitCount === 32 ? 0xFFFFFFFF : ((1 << bitCount) - 1) >>> 0;
        const firstMask = (mask << shift) >>> 0;
        this.#words[wordIdx] = ((this.#words[wordIdx] & ~firstMask) | ((value << shift) & firstMask)) >>> 0;
        if (bitCount > 32 - shift) {
            const firstBits = 32 - shift;
            const rem = bitCount - firstBits;
            const secondMask = rem === 32 ? 0xFFFFFFFF : ((1 << rem) - 1) >>> 0;
            this.#words[wordIdx + 1] = ((this.#words[wordIdx + 1] & ~secondMask) | ((value >>> firstBits) & secondMask)) >>> 0;
        }
    }
    tryGetU32(index) {
        if (this.#width > 32 || !isSafeNonNegInt(index) || index >= this.#count)
            return undefined;
        return this.#readBits32(index * this.#width, this.#width);
    }
    trySetU32(index, value) {
        if (this.#width > 32 || !isSafeNonNegInt(index) || index >= this.#count || !isU32(value))
            return false;
        if ((value & ~this.#maskLo) !== 0)
            return false;
        this.#writeBits32(index * this.#width, this.#width, value);
        return true;
    }
    tryGetSplit(index, outU32x2) {
        if (!isSafeNonNegInt(index) || index >= this.#count ||
            !(outU32x2 instanceof Uint32Array) || outU32x2.length < 2) {
            return false;
        }
        const offset = index * this.#width;
        if (this.#width <= 32) {
            outU32x2[0] = this.#readBits32(offset, this.#width);
            outU32x2[1] = 0;
        }
        else {
            outU32x2[0] = this.#readBits32(offset, 32);
            outU32x2[1] = this.#readBits32(offset + 32, this.#width - 32);
        }
        return true;
    }
    trySetSplit(index, lo, hi) {
        if (!isSafeNonNegInt(index) || index >= this.#count || !isU32(lo) || !isU32(hi))
            return false;
        if ((lo & ~this.#maskLo) !== 0 || (hi & ~this.#maskHi) !== 0)
            return false;
        const offset = index * this.#width;
        if (this.#width <= 32) {
            this.#writeBits32(offset, this.#width, lo);
        }
        else {
            this.#writeBits32(offset, 32, lo);
            this.#writeBits32(offset + 32, this.#width - 32, hi);
        }
        return true;
    }
    tryGet(index) {
        if (!isSafeNonNegInt(index) || index >= this.#count)
            return undefined;
        const offset = index * this.#width;
        if (this.#width <= 32) {
            return BigInt(this.#readBits32(offset, this.#width));
        }
        const lo = this.#readBits32(offset, 32);
        const hi = this.#readBits32(offset + 32, this.#width - 32);
        return (BigInt(hi) << 32n) | BigInt(lo);
    }
    trySet(index, value) {
        if (!isSafeNonNegInt(index) || index >= this.#count || typeof value !== 'bigint' || value < 0n) {
            return false;
        }
        if (value > 0xffffffffffffffffn)
            return false;
        const lo = Number(value & 0xffffffffn);
        const hi = Number(value >> 32n);
        return this.trySetSplit(index, lo, hi);
    }
}
