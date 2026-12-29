const max = (1n << 64n) - 1n;
export function tryRoundUpToMultipleU64(value, multiple) {
    if (typeof value !== 'bigint' ||
        typeof multiple !== 'bigint' ||
        value < 0n ||
        value > max ||
        multiple <= 0n ||
        multiple > max)
        return;
    const remainder = value % multiple;
    const result = remainder === 0n ? value : value + (multiple - remainder);
    return result <= max ? result : undefined;
}
