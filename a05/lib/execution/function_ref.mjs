// A plain invocation deliberately supplies no receiver. Bind methods before passing.
export function functionRef(fn) {
    if (typeof fn !== 'function')
        throw new TypeError();
    return (...args) => fn(...args);
}
