export function validBitOrder(value) {
    return value === 'lsb-first' || value === 'msb-first';
}
export function validBitStorage(bytes) {
    return bytes instanceof Uint8Array &&
        bytes.length <= Math.floor(Number.MAX_SAFE_INTEGER / 8);
}
/** Bit-field values always use bigint, including zero-width fields. */
export class BitReader {
    #bytes;
    #order;
    #cursor = 0;
    constructor(bytes, order) {
        if (!validBitStorage(bytes) || !validBitOrder(order)) {
            throw new TypeError('BitReader requires Uint8Array and explicit bit order');
        }
        this.#bytes = bytes;
        this.#order = order;
    }
    positionBits() { return this.#cursor; }
    remainingBits() { return this.#bytes.length * 8 - this.#cursor; }
    trySeekBits(position) {
        if (!Number.isSafeInteger(position) || position < 0 ||
            position > this.#bytes.length * 8)
            return false;
        this.#cursor = position;
        return true;
    }
    tryReadBits(width) {
        if (!Number.isInteger(width) || width < 0 || width > 64 ||
            width > this.remainingBits())
            return undefined;
        let result = 0n;
        for (let j = 0; j < width; j++) {
            const absolute = this.#cursor + j;
            const physical = this.#order === 'lsb-first' ? absolute % 8 : 7 - absolute % 8;
            const bit = (this.#bytes[Math.floor(absolute / 8)] >> physical) & 1;
            const significance = this.#order === 'lsb-first' ? j : width - 1 - j;
            result |= BigInt(bit) << BigInt(significance);
        }
        this.#cursor += width;
        return result;
    }
}
/** Successful writes preserve bits outside the written field. */
export class BitWriter {
    #bytes;
    #order;
    #cursor = 0;
    constructor(bytes, order) {
        if (!validBitStorage(bytes) || !validBitOrder(order)) {
            throw new TypeError('BitWriter requires Uint8Array and explicit bit order');
        }
        this.#bytes = bytes;
        this.#order = order;
    }
    positionBits() { return this.#cursor; }
    remainingBits() { return this.#bytes.length * 8 - this.#cursor; }
    trySeekBits(position) {
        if (!Number.isSafeInteger(position) || position < 0 ||
            position > this.#bytes.length * 8)
            return false;
        this.#cursor = position;
        return true;
    }
    tryWriteBits(value, width) {
        if (!Number.isInteger(width) || width < 0 || width > 64 ||
            width > this.remainingBits() || typeof value !== 'bigint' || value < 0n ||
            (width < 64 && value >= (1n << BigInt(width))) ||
            (width === 64 && value > 0xffffffffffffffffn))
            return false;
        for (let j = 0; j < width; j++) {
            const absolute = this.#cursor + j;
            const physical = this.#order === 'lsb-first' ? absolute % 8 : 7 - absolute % 8;
            const significance = this.#order === 'lsb-first' ? j : width - 1 - j;
            const bit = Number((value >> BigInt(significance)) & 1n);
            const index = Math.floor(absolute / 8);
            const mask = 1 << physical;
            this.#bytes[index] = (this.#bytes[index] & ~mask) | (bit << physical);
        }
        this.#cursor += width;
        return true;
    }
}
