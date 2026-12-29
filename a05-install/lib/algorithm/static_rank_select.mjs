/**
 * CFL-JS v0.1.1 immutable StaticRankSelect snapshot (CF-FN-0030).
 * Bit-exact parity with ChaplinFoundationLibrary M4.2 include/chaplin/foundation/v0/algorithm/static_rank_select.hpp.
 * v0.1.1: caps logicalBits <= 0xFFFFFFFF (preventing 32-bit shift truncation) and uses O(1) 5-step select1.
 */
const SRS_TOKEN = Symbol('StaticRankSelect.tryMake');
const MAX_LOGICAL_BITS = 0xFFFFFFFF;
function isSafeNonNegInt(v) {
    return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
function popcount32(v) {
    v = v - ((v >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (Math.imul((v + (v >>> 4)) & 0x0F0F0F0F, 0x01010101) >>> 24);
}
export class StaticRankSelect {
    #words;
    #prefix;
    #logicalBits;
    #usedU32Words;
    constructor(wordsU32, logicalBits, token) {
        if (token !== SRS_TOKEN) {
            throw new TypeError('StaticRankSelect requires StaticRankSelect.tryMake');
        }
        this.#logicalBits = logicalBits;
        this.#usedU32Words = wordsU32.length;
        this.#words = new Uint32Array(wordsU32);
        this.#prefix = new Uint32Array(this.#usedU32Words + 1);
        let acc = 0;
        for (let i = 0; i < this.#usedU32Words; ++i) {
            acc += popcount32(this.#words[i]);
            this.#prefix[i + 1] = acc;
        }
    }
    static tryMakeFromU32(wordsU32, logicalBits) {
        if (!(wordsU32 instanceof Uint32Array) || !isSafeNonNegInt(logicalBits) || logicalBits > MAX_LOGICAL_BITS) {
            return undefined;
        }
        const needed = Math.floor(logicalBits / 32) + (logicalBits % 32 !== 0 ? 1 : 0);
        if (wordsU32.length !== needed)
            return undefined;
        const rem = logicalBits % 32;
        if (rem !== 0 && needed !== 0 && (wordsU32[needed - 1] >>> rem) !== 0) {
            return undefined;
        }
        return new StaticRankSelect(wordsU32, logicalBits, SRS_TOKEN);
    }
    static tryMake(wordsU64, logicalBits) {
        if (!Array.isArray(wordsU64) || !isSafeNonNegInt(logicalBits) || logicalBits > MAX_LOGICAL_BITS) {
            return undefined;
        }
        const needed64 = Math.floor(logicalBits / 64) + (logicalBits % 64 !== 0 ? 1 : 0);
        if (wordsU64.length !== needed64)
            return undefined;
        const u32 = new Uint32Array(needed64 * 2);
        for (let i = 0; i < needed64; ++i) {
            const w = wordsU64[i];
            if (typeof w !== 'bigint' || w < 0n || w > 0xffffffffffffffffn)
                return undefined;
            u32[i * 2] = Number(w & 0xffffffffn);
            u32[i * 2 + 1] = Number(w >> 32n);
        }
        const rem64 = logicalBits % 64;
        if (rem64 !== 0 && needed64 !== 0) {
            const last = wordsU64[needed64 - 1];
            if ((last >> BigInt(rem64)) !== 0n)
                return undefined;
        }
        return new StaticRankSelect(u32, logicalBits, SRS_TOKEN);
    }
    sizeBits() { return this.#logicalBits; }
    setBits() { return this.#prefix[this.#usedU32Words]; }
    tryRank1(end) {
        if (!isSafeNonNegInt(end) || end > this.#logicalBits)
            return undefined;
        const wordIdx = end >>> 5;
        let count = this.#prefix[wordIdx];
        const low = end & 31;
        if (low !== 0) {
            const lowMask = ((1 << low) - 1) >>> 0;
            count += popcount32(this.#words[wordIdx] & lowMask);
        }
        return count;
    }
    trySelect1(ordinal) {
        if (!isSafeNonNegInt(ordinal) || ordinal >= this.setBits())
            return undefined;
        let lo = 0;
        let hi = this.#usedU32Words;
        while (lo < hi) {
            const mid = lo + ((hi - lo) >>> 1);
            if (this.#prefix[mid + 1] <= ordinal) {
                lo = mid + 1;
            }
            else {
                hi = mid;
            }
        }
        let w = this.#words[lo];
        let k = ordinal - this.#prefix[lo];
        let bitPos = 0;
        let c = popcount32(w & 0x0000FFFF);
        if (k >= c) {
            k -= c;
            w >>>= 16;
            bitPos += 16;
        }
        c = popcount32(w & 0x00FF);
        if (k >= c) {
            k -= c;
            w >>>= 8;
            bitPos += 8;
        }
        c = popcount32(w & 0x0F);
        if (k >= c) {
            k -= c;
            w >>>= 4;
            bitPos += 4;
        }
        c = popcount32(w & 0x03);
        if (k >= c) {
            k -= c;
            w >>>= 2;
            bitPos += 2;
        }
        if (k >= (w & 1)) {
            bitPos += 1;
        }
        return lo * 32 + bitPos;
    }
}
