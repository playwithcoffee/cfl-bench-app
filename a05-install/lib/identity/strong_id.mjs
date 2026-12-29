export function strongId(tag, width, value) {
    if (typeof tag !== 'symbol' || typeof value !== 'bigint')
        throw new TypeError();
    if (![8, 16, 32, 64].includes(width) ||
        value < 0n ||
        value >= 1n << BigInt(width))
        throw new RangeError();
    return value;
}
