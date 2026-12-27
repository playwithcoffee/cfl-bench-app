/**
 * W2 saturating add/sub/mul, CF-FN-0016/0017/0018.
 * Source: ChaplinFoundationLibrary 976535d6915c7cfe05a36e558be43b15dd565843
 * include/chaplin/foundation/v0/integer/saturating_arithmetic.hpp.
 *
 * Valid operands clamp exactly to original type limits; invalid ingress refuses
 * with undefined. No modulo wrapping, Number arithmetic or implicit conversion.
 */
import { integerBounds, validIntegerOperands, } from './domain.mjs';
function saturated(lhs, rhs, width, signedness, operation) {
    const bounds = integerBounds(width, signedness);
    if (!bounds || !validIntegerOperands(lhs, rhs, bounds))
        return undefined;
    const result = operation === 'add' ? lhs + rhs :
        operation === 'sub' ? lhs - rhs : lhs * rhs;
    return result < bounds.min ? bounds.min :
        result > bounds.max ? bounds.max : result;
}
export function saturatingAdd(lhs, rhs, width, signedness) {
    return saturated(lhs, rhs, width, signedness, 'add');
}
export function saturatingSub(lhs, rhs, width, signedness) {
    return saturated(lhs, rhs, width, signedness, 'sub');
}
export function saturatingMul(lhs, rhs, width, signedness) {
    return saturated(lhs, rhs, width, signedness, 'mul');
}
