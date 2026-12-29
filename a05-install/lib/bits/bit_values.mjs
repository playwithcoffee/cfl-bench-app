function index(value) {
    return Number.isSafeInteger(value) && value >= 0;
}
function width(value) {
    return value === 8 || value === 16 || value === 32 || value === 64;
}
// TypeScript private constructors/readonly fields are not runtime-enforced.
const RANGE_FACTORY_TOKEN = Symbol('BitRange.tryMake');
export class BitRange {
    offsetBits;
    lengthBits;
    #constructed = true;
    constructor(offsetBits, lengthBits, token) {
        this.offsetBits = offsetBits;
        this.lengthBits = lengthBits;
        if (token !== RANGE_FACTORY_TOKEN ||
            !index(offsetBits) || !index(lengthBits) ||
            lengthBits > Number.MAX_SAFE_INTEGER - offsetBits) {
            throw new TypeError('BitRange requires BitRange.tryMake');
        }
        Object.freeze(this);
    }
    static tryMake(offsetBits, lengthBits) {
        if (!index(offsetBits) || !index(lengthBits) ||
            lengthBits > Number.MAX_SAFE_INTEGER - offsetBits)
            return undefined;
        return new BitRange(offsetBits, lengthBits, RANGE_FACTORY_TOKEN);
    }
    /** Rejects forged prototypes lacking the original private instance brand. */
    static isValid(value) {
        return value instanceof BitRange && #constructed in value;
    }
    endOffsetBits() { return this.offsetBits + this.lengthBits; }
    empty() { return this.lengthBits === 0; }
    fitsWithin(capacityBits) {
        return BitRange.isValid(this) && index(capacityBits) &&
            this.offsetBits <= capacityBits &&
            this.lengthBits <= capacityBits - this.offsetBits;
    }
}
/** Unsigned, exactly 8/16/32/64-bit result; rejects count larger than width. */
export function tryLowMask(bits, count) {
    if (!width(bits) || !index(count) || count > bits)
        return undefined;
    return (1n << BigInt(count)) - 1n;
}
/** Exact unsigned bit field; all values are bigint, including 8-bit fields. */
export function tryExtractBits(value, bits, offset, count) {
    if (!width(bits) || typeof value !== 'bigint' ||
        value < 0n || value >= (1n << BigInt(bits)) ||
        !index(offset) || !index(count) || offset > bits ||
        count > bits - offset)
        return undefined;
    if (count === 0)
        return 0n;
    return (value >> BigInt(offset)) & ((1n << BigInt(count)) - 1n);
}
