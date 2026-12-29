function validWidth(width) {
    return width === 1 || width === 2 || width === 4 || width === 8;
}
function validOrder(order) {
    return order === 'little' || order === 'big';
}
function validCount(count, max) {
    return Number.isSafeInteger(count) && count >= 0 && count <= max;
}
/** Borrows the caller's bytes: changes to the backing Uint8Array stay visible. */
export class ByteReader {
    #bytes;
    #cursor = 0;
    constructor(bytes) {
        if (!(bytes instanceof Uint8Array))
            throw new TypeError('ByteReader requires Uint8Array');
        this.#bytes = bytes;
    }
    position() { return this.#cursor; }
    remaining() { return this.#bytes.length - this.#cursor; }
    trySeek(position) {
        if (!validCount(position, this.#bytes.length))
            return false;
        this.#cursor = position;
        return true;
    }
    /** Borrowed subarray view, not a copy. Zero count succeeds without movement. */
    tryReadBytes(count) {
        if (!validCount(count, this.remaining()))
            return undefined;
        const start = this.#cursor;
        this.#cursor += count;
        return this.#bytes.subarray(start, this.#cursor);
    }
    tryReadUint(width, order) {
        if (!validWidth(width) || !validOrder(order) || width > this.remaining())
            return undefined;
        const start = this.#cursor;
        if (width === 8) {
            let value = 0n;
            for (let i = 0; i < 8; i++) {
                const index = order === 'little' ? start + 7 - i : start + i;
                value = (value << 8n) | BigInt(this.#bytes[index]);
            }
            this.#cursor += width;
            return value;
        }
        let value = 0;
        for (let i = 0; i < width; i++) {
            const index = order === 'little' ? start + width - 1 - i : start + i;
            value = value * 256 + this.#bytes[index];
        }
        this.#cursor += width;
        return value;
    }
}
/** Borrows and directly mutates the supplied Uint8Array only on successful writes. */
export class ByteWriter {
    #bytes;
    #cursor = 0;
    constructor(bytes) {
        if (!(bytes instanceof Uint8Array))
            throw new TypeError('ByteWriter requires Uint8Array');
        this.#bytes = bytes;
    }
    position() { return this.#cursor; }
    remaining() { return this.#bytes.length - this.#cursor; }
    trySeek(position) {
        if (!validCount(position, this.#bytes.length))
            return false;
        this.#cursor = position;
        return true;
    }
    tryWriteUint(width, value, order) {
        if (!validWidth(width) || !validOrder(order) || width > this.remaining())
            return false;
        if (width === 8) {
            if (typeof value !== 'bigint' || value < 0n || value > 0xffffffffffffffffn)
                return false;
            for (let i = 0; i < 8; i++) {
                const shift = BigInt(8 * (order === 'little' ? i : 7 - i));
                this.#bytes[this.#cursor + i] = Number((value >> shift) & 255n);
            }
        }
        else {
            if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
                value < 0 || value >= 2 ** (width * 8))
                return false;
            for (let i = 0; i < width; i++) {
                const shift = 8 * (order === 'little' ? i : width - 1 - i);
                this.#bytes[this.#cursor + i] = Math.floor(value / (2 ** shift)) % 256;
            }
        }
        this.#cursor += width;
        return true;
    }
}
