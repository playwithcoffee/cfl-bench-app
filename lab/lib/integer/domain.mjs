export function integerBounds(width, signedness) {
    if (width !== 8 && width !== 16 && width !== 32 && width !== 64)
        return undefined;
    if (signedness !== 'signed' && signedness !== 'unsigned')
        return undefined;
    const bits = BigInt(width);
    return signedness === 'signed'
        ? { min: -(1n << (bits - 1n)), max: (1n << (bits - 1n)) - 1n }
        : { min: 0n, max: (1n << bits) - 1n };
}
export function validIntegerOperands(lhs, rhs, bounds) {
    return typeof lhs === 'bigint' && typeof rhs === 'bigint' &&
        lhs >= bounds.min && lhs <= bounds.max &&
        rhs >= bounds.min && rhs <= bounds.max;
}
