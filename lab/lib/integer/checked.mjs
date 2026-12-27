/**
 * W2 checked add/sub/mul, CF-FN-0001/0002/0003.
 * Source: ChaplinFoundationLibrary 976535d6915c7cfe05a36e558be43b15dd565843
 * include/chaplin/foundation/v0/integer/checked_arithmetic.hpp.
 *
 * bigint values are exact, with explicit original width and signedness.
 * Refuses invalid operands or unrepresentable mathematical result.
 */
import { integerBounds, validIntegerOperands, } from './domain.mjs';
function checked(lhs, rhs, width, signedness, operation) {
    const bounds = integerBounds(width, signedness);
    if (!bounds || !validIntegerOperands(lhs, rhs, bounds))
        return undefined;
    const result = operation === 'add' ? lhs + rhs :
        operation === 'sub' ? lhs - rhs : lhs * rhs;
    return result < bounds.min || result > bounds.max ? undefined : result;
}
export function checkedAdd(lhs, rhs, width, signedness) {
    return checked(lhs, rhs, width, signedness, 'add');
}
export function checkedSub(lhs, rhs, width, signedness) {
    return checked(lhs, rhs, width, signedness, 'sub');
}
export function checkedMul(lhs, rhs, width, signedness) {
    return checked(lhs, rhs, width, signedness, 'mul');
}
