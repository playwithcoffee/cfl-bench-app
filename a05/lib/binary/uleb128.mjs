/**
 * Returns undefined on invalid arguments, a malformed/nonminimal encoding,
 * truncation, or overflow. Does not consume a suffix or mutate the input.
 */
export function tryDecodeUleb128(input, offset) {
    if (!(input instanceof Uint8Array) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset >= input.length)
        return undefined;
    let value = 0n;
    for (let i = 0; i < 10 && offset + i < input.length; i++) {
        const byte = input[offset + i];
        if (i === 9) {
            // At 63 bits consumed, only the high uint64 bit is legal.
            if (byte !== 0x01)
                return undefined;
            return { value: value | (1n << 63n), nextOffset: offset + 10 };
        }
        const payload = byte & 0x7f;
        value |= BigInt(payload) << BigInt(i * 7);
        if ((byte & 0x80) === 0) {
            if (i !== 0 && payload === 0)
                return undefined;
            return { value, nextOffset: offset + i + 1 };
        }
    }
    return undefined;
}
/**
 * Writes a single minimal uint64 ULEB128 value, returning its next offset.
 * Returns undefined on invalid arguments/insufficient capacity and leaves
 * the ENTIRE output unchanged on refusal. Output must be exclusively owned.
 */
export function tryEncodeUleb128(output, offset, value) {
    if (!(output instanceof Uint8Array) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        typeof value !== 'bigint' ||
        value < 0n ||
        value > 0xffffffffffffffffn)
        return undefined;
    let length = 1;
    for (let tail = value; tail >= 0x80n; tail >>= 7n)
        length++;
    if (offset > output.length || length > output.length - offset)
        return undefined;
    let remaining = value;
    for (let i = 0; i < length; i++) {
        const payload = Number(remaining & 0x7fn);
        remaining >>= 7n;
        output[offset + i] = payload | (i + 1 === length ? 0 : 0x80);
    }
    return offset + length;
}
