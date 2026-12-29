const limit = 1n << 63n;
function validPlaces(n) {
    return Number.isInteger(n) && n >= 0 && n <= 18;
}
export function tryRescaleDecimalI64(raw, from, to, policy) {
    if (typeof raw !== 'bigint' ||
        raw < -limit ||
        raw >= limit ||
        !validPlaces(from) ||
        !validPlaces(to) ||
        (policy !== 'toward_zero' && policy !== 'nearest_ties_even'))
        return;
    const factor = 10n ** BigInt(Math.abs(to - from));
    if (to >= from) {
        const result = raw * factor;
        return result >= -limit && result < limit ? result : undefined;
    }
    const q = raw / factor;
    if (policy === 'toward_zero')
        return q;
    const sign = raw < 0n ? -1n : 1n;
    const twice = 2n * sign * (raw % factor);
    return twice > factor || (twice === factor && q % 2n !== 0n) ? q + sign : q;
}
