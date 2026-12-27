export class ModuleFailure extends Error {
    code;
    constructor(code) {
        super(code);
        this.code = code;
        this.name = 'ModuleFailure';
    }
}
export function fail(code) { throw new ModuleFailure(code); }
export function integer(n, min, max) {
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max)
        return fail('invalid-input');
    return n;
}
export function snapshot(value, max) {
    if (!(value instanceof Uint8Array) || Object.getPrototypeOf(value) !== Uint8Array.prototype ||
        ['buffer', 'byteOffset', 'byteLength', 'length'].some(k => Object.hasOwn(value, k)) ||
        !(value.buffer instanceof ArrayBuffer) || Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get?.call(value.buffer))
        return fail('invalid-input');
    let view;
    try {
        view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    catch {
        return fail('invalid-input');
    }
    if (view.byteLength > max)
        return fail('resource-limit');
    return new Uint8Array(view);
}
export function signalCheck(signal) {
    if (signal !== undefined && !(signal instanceof AbortSignal))
        fail('invalid-input');
    if (hasAborted(signal))
        fail('cancelled');
}
export function hasAborted(signal) {
    if (!signal)
        return false;
    try {
        return Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted').get.call(signal);
    }
    catch {
        return fail('invalid-input');
    }
}
