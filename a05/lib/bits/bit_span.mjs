/**
 * W1 source-pinned borrowed bit window (CF-FN-0021).
 * The caller owns backing Uint8Array lifetime and alias synchronization.
 * asConst() blocks writes through this facade; it cannot freeze aliased bytes.
 */
import { validBitOrder, validBitStorage } from '../binary/bit_io.mjs';
import { BitRange } from './bit_values.mjs';
// TypeScript private constructors do not restrict direct JavaScript calls.
const SPAN_FACTORY_TOKEN = Symbol('BitSpan.tryMake');
export class BitSpan {
    #bytes;
    #offset;
    #length;
    #order;
    #mutable;
    constructor(bytes, offset, length, order, mutable, token) {
        if (token !== SPAN_FACTORY_TOKEN) {
            throw new TypeError('BitSpan requires BitSpan.tryMake');
        }
        this.#bytes = bytes;
        this.#offset = offset;
        this.#length = length;
        this.#order = order;
        this.#mutable = mutable;
    }
    static tryMake(bytes, range, order, mutable = true) {
        if (!validBitStorage(bytes) || !BitRange.isValid(range) ||
            !validBitOrder(order) || typeof mutable !== 'boolean' ||
            !range.fitsWithin(bytes.length * 8))
            return undefined;
        return new BitSpan(bytes, range.offsetBits, range.lengthBits, order, mutable, SPAN_FACTORY_TOKEN);
    }
    sizeBits() { return this.#length; }
    empty() { return this.#length === 0; }
    order() { return this.#order; }
    readonlyView() { return !this.#mutable; }
    tryGet(index) {
        if (!Number.isSafeInteger(index) || index < 0 || index >= this.#length)
            return undefined;
        const absolute = this.#offset + index;
        const physical = this.#order === 'lsb-first' ? absolute % 8 : 7 - absolute % 8;
        return ((this.#bytes[Math.floor(absolute / 8)] >> physical) & 1) !== 0;
    }
    trySet(index, value) {
        if (!this.#mutable || typeof value !== 'boolean' ||
            !Number.isSafeInteger(index) || index < 0 || index >= this.#length)
            return false;
        const absolute = this.#offset + index;
        const physical = this.#order === 'lsb-first' ? absolute % 8 : 7 - absolute % 8;
        const byteIndex = Math.floor(absolute / 8);
        const mask = 1 << physical;
        this.#bytes[byteIndex] = value
            ? this.#bytes[byteIndex] | mask : this.#bytes[byteIndex] & ~mask;
        return true;
    }
    trySubspan(relative) {
        if (!BitRange.isValid(relative) || !relative.fitsWithin(this.#length))
            return undefined;
        return new BitSpan(this.#bytes, this.#offset + relative.offsetBits, relative.lengthBits, this.#order, this.#mutable, SPAN_FACTORY_TOKEN);
    }
    asConst() {
        return new BitSpan(this.#bytes, this.#offset, this.#length, this.#order, false, SPAN_FACTORY_TOKEN);
    }
}
