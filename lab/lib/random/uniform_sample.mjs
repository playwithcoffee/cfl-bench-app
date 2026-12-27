/**
 * CFL-JS v0.1.1 deterministic uniform range reducers (CF-FN-0025 / CF-FN-0027).
 * Bit-exact parity with ChaplinFoundationLibrary M4.2 include/chaplin/foundation/v0/random/uniform_sample.hpp.
 * Zero runtime dependencies, zero hot-loop BigInt, zero per-call heap allocations, pure & reentrant.
 */
function isU32(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xFFFFFFFF;
}
/**
 * CF-FN-0025: Lemire one-word uint32 uniform range reducer (reentrant, division-avoidance fast path).
 * Returns accepted uint32 in [0, exclusiveUpperBound) or undefined on zero bound / rejection.
 */
export function tryUniformU32(rawWord, exclusiveUpperBound) {
    if (!isU32(rawWord) || !isU32(exclusiveUpperBound) || exclusiveUpperBound === 0) {
        return undefined;
    }
    const a0 = rawWord & 0xFFFF;
    const a1 = rawWord >>> 16;
    const b0 = exclusiveUpperBound & 0xFFFF;
    const b1 = exclusiveUpperBound >>> 16;
    const p00 = Math.imul(a0, b0) >>> 0;
    const p01 = Math.imul(a0, b1) >>> 0;
    const p10 = Math.imul(a1, b0) >>> 0;
    const p11 = Math.imul(a1, b1) >>> 0;
    const mid = (p00 >>> 16) + (p01 & 0xFFFF) + (p10 & 0xFFFF);
    const lower = ((p00 & 0xFFFF) | ((mid & 0xFFFF) << 16)) >>> 0;
    if (lower < exclusiveUpperBound) {
        const threshold = (((0 - exclusiveUpperBound) >>> 0) % exclusiveUpperBound) >>> 0;
        if (lower < threshold) {
            return undefined;
        }
    }
    return (p11 + (p01 >>> 16) + (p10 >>> 16) + (mid >>> 16)) >>> 0;
}
function cmpU64(aLo, aHi, bLo, bHi) {
    if (aHi !== bHi)
        return aHi < bHi ? -1 : 1;
    if (aLo !== bLo)
        return aLo < bLo ? -1 : 1;
    return 0;
}
/**
 * Computes (aLo, aHi) % (bLo, bHi) without BigInt or module-level scratch state.
 * Writes remainder into out[0] (lo), out[1] (hi).
 */
function modU64Split(aLo, aHi, bLo, bHi, out) {
    // Fast path: 32-bit divisor (bHi === 0) via two exact 16-bit Horner steps (max 2^48 < 2^53).
    if (bHi === 0) {
        let r = aHi % bLo;
        r = (r * 65536 + (aLo >>> 16)) % bLo;
        r = (r * 65536 + (aLo & 0xFFFF)) % bLo;
        out[0] = r >>> 0;
        out[1] = 0;
        return;
    }
    // If a < b (including aHi === 0 since bHi > 0), remainder is a.
    if (cmpU64(aLo, aHi, bLo, bHi) < 0) {
        out[0] = aLo;
        out[1] = aHi;
        return;
    }
    // Skip leading zero bits of aHi via Math.clz32.
    let rLo = 0;
    let rHi = 0;
    const startBit = 63 - Math.clz32(aHi);
    for (let i = startBit; i >= 0; --i) {
        const bit = i >= 32 ? ((aHi >>> (i - 32)) & 1) : ((aLo >>> i) & 1);
        const carry = rLo >>> 31;
        rHi = ((rHi << 1) | carry) >>> 0;
        rLo = ((rLo << 1) | bit) >>> 0;
        if (cmpU64(rLo, rHi, bLo, bHi) >= 0) {
            const borrow = rLo < bLo ? 1 : 0;
            rLo = (rLo - bLo) >>> 0;
            rHi = (rHi - bHi - borrow) >>> 0;
        }
    }
    out[0] = rLo;
    out[1] = rHi;
}
function thresholdU64Split(bLo, bHi, out) {
    const negLo = (0 - bLo) >>> 0;
    const borrow = bLo !== 0 ? 1 : 0;
    const negHi = (0 - bHi - borrow) >>> 0;
    if (bHi >= 0x80000000) {
        if (negHi === bHi && negLo === bLo) {
            out[0] = 0;
            out[1] = 0;
        }
        else {
            out[0] = negLo;
            out[1] = negHi;
        }
        return;
    }
    modU64Split(negLo, negHi, bLo, bHi, out);
}
/**
 * CF-FN-0027 (zero-BigInt, zero-allocation, fully reentrant hot-loop variant):
 * Writes accepted uint64 (lo, hi) into outU32x2[0], outU32x2[1] and returns true.
 * Note: Returns false both for invalid arguments and Lemire rejection; pre-validate bounds before retry loops.
 */
export function tryUniformU64Split(rawLo, rawHi, boundLo, boundHi, outU32x2) {
    if (!isU32(rawLo) || !isU32(rawHi) || !isU32(boundLo) || !isU32(boundHi) ||
        !(outU32x2 instanceof Uint32Array) || outU32x2.length < 2) {
        return false;
    }
    if (boundLo === 0 && boundHi === 0) {
        return false;
    }
    // Inline 32x32 -> 64 partial products into scalar locals (zero module-level scratch arrays).
    const r0l = rawLo & 0xFFFF, r0h = rawLo >>> 16;
    const r1l = rawHi & 0xFFFF, r1h = rawHi >>> 16;
    const b0l = boundLo & 0xFFFF, b0h = boundLo >>> 16;
    const b1l = boundHi & 0xFFFF, b1h = boundHi >>> 16;
    // p00 = rawLo * boundLo
    let t0 = Math.imul(r0l, b0l) >>> 0;
    let t1 = Math.imul(r0l, b0h) >>> 0;
    let t2 = Math.imul(r0h, b0l) >>> 0;
    let t3 = Math.imul(r0h, b0h) >>> 0;
    let m = (t0 >>> 16) + (t1 & 0xFFFF) + (t2 & 0xFFFF);
    const p00Lo = ((t0 & 0xFFFF) | ((m & 0xFFFF) << 16)) >>> 0;
    const p00Hi = (t3 + (t1 >>> 16) + (t2 >>> 16) + (m >>> 16)) >>> 0;
    // p01 = rawLo * boundHi
    t0 = Math.imul(r0l, b1l) >>> 0;
    t1 = Math.imul(r0l, b1h) >>> 0;
    t2 = Math.imul(r0h, b1l) >>> 0;
    t3 = Math.imul(r0h, b1h) >>> 0;
    m = (t0 >>> 16) + (t1 & 0xFFFF) + (t2 & 0xFFFF);
    const p01Lo = ((t0 & 0xFFFF) | ((m & 0xFFFF) << 16)) >>> 0;
    const p01Hi = (t3 + (t1 >>> 16) + (t2 >>> 16) + (m >>> 16)) >>> 0;
    // p10 = rawHi * boundLo
    t0 = Math.imul(r1l, b0l) >>> 0;
    t1 = Math.imul(r1l, b0h) >>> 0;
    t2 = Math.imul(r1h, b0l) >>> 0;
    t3 = Math.imul(r1h, b0h) >>> 0;
    m = (t0 >>> 16) + (t1 & 0xFFFF) + (t2 & 0xFFFF);
    const p10Lo = ((t0 & 0xFFFF) | ((m & 0xFFFF) << 16)) >>> 0;
    const p10Hi = (t3 + (t1 >>> 16) + (t2 >>> 16) + (m >>> 16)) >>> 0;
    // p11 = rawHi * boundHi
    t0 = Math.imul(r1l, b1l) >>> 0;
    t1 = Math.imul(r1l, b1h) >>> 0;
    t2 = Math.imul(r1h, b1l) >>> 0;
    t3 = Math.imul(r1h, b1h) >>> 0;
    m = (t0 >>> 16) + (t1 & 0xFFFF) + (t2 & 0xFFFF);
    const p11Lo = ((t0 & 0xFFFF) | ((m & 0xFFFF) << 16)) >>> 0;
    const p11Hi = (t3 + (t1 >>> 16) + (t2 >>> 16) + (m >>> 16)) >>> 0;
    const low0 = p00Lo;
    const mid1 = p00Hi + p01Lo + p10Lo;
    const low1 = mid1 >>> 0;
    const carry1 = Math.floor(mid1 / 4294967296);
    const mid2 = p11Lo + p01Hi + p10Hi + carry1;
    const high0 = mid2 >>> 0;
    const carry2 = Math.floor(mid2 / 4294967296);
    const high1 = (p11Hi + carry2) >>> 0;
    if (cmpU64(low0, low1, boundLo, boundHi) < 0) {
        // Reuse caller's outU32x2 temporarily only if we save/restore? Better: do NOT mutate
        // outU32x2 on rejection! Compute threshold into a 2-element stack-allocated path via helper?
        // Even simpler: compute threshold inline or into outU32x2 only after saving prior values.
        const prev0 = outU32x2[0];
        const prev1 = outU32x2[1];
        thresholdU64Split(boundLo, boundHi, outU32x2);
        const thrLo = outU32x2[0];
        const thrHi = outU32x2[1];
        if (cmpU64(low0, low1, thrLo, thrHi) < 0) {
            outU32x2[0] = prev0;
            outU32x2[1] = prev1;
            return false;
        }
    }
    outU32x2[0] = high0;
    outU32x2[1] = high1;
    return true;
}
const U64_MAX = 0xffffffffffffffffn;
/**
 * CF-FN-0027 (BigInt interop wrapper):
 * Matches ChaplinFoundationLibrary try_uniform_u64(uint64_t, uint64_t) bit-for-bit.
 */
export function tryUniformU64(rawWord, exclusiveUpperBound) {
    if (typeof rawWord !== 'bigint' || typeof exclusiveUpperBound !== 'bigint' ||
        rawWord < 0n || rawWord > U64_MAX ||
        exclusiveUpperBound <= 0n || exclusiveUpperBound > U64_MAX) {
        return undefined;
    }
    const rLo = Number(rawWord & 0xffffffffn);
    const rHi = Number(rawWord >> 32n);
    const bLo = Number(exclusiveUpperBound & 0xffffffffn);
    const bHi = Number(exclusiveUpperBound >> 32n);
    const out = new Uint32Array(2);
    if (!tryUniformU64Split(rLo, rHi, bLo, bHi, out)) {
        return undefined;
    }
    return (BigInt(out[1]) << 32n) | BigInt(out[0]);
}
