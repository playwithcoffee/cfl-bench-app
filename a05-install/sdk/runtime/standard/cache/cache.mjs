const fail = (code) => ({ kind: 'failure', code });
const integer = (v, min, max) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const validKey = (v) => typeof v === 'string' && v.length > 0 && v.length <= 256;
// Inspect internal slots without consulting caller-defined buffer properties.
const typedTag = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const bufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const resizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get;
function fixedBytes(value) {
    try {
        if (!ArrayBuffer.isView(value) || Object.getPrototypeOf(value) !== Uint8Array.prototype ||
            typedTag.call(value) !== 'Uint8Array' ||
            ['buffer', 'byteLength', 'byteOffset'].some(k => Object.hasOwn(value, k)))
            return false;
        const buffer = value.buffer;
        if (!(buffer instanceof ArrayBuffer))
            return false;
        bufferLength.call(buffer); // Reject shared backing even with a changed prototype.
        return !resizable?.call(buffer);
    }
    catch {
        return false;
    }
}
// Private clock seam for module-local controlled-clock tests, not public entry export.
export function createWithClock(config, clock) {
    const snapshot = Object.create(null);
    try {
        if (!config || ![Object.prototype, null].includes(Object.getPrototypeOf(config)))
            return fail('invalid-input');
        for (const k of Reflect.ownKeys(config)) {
            if (typeof k !== 'string' || !['ttlMs', 'maxEntries', 'maxEntryBytes', 'maxChargedBytes'].includes(k))
                return fail('invalid-input');
            const d = Object.getOwnPropertyDescriptor(config, k);
            if (!d || !('value' in d) || !d.enumerable)
                return fail('invalid-input');
            snapshot[k] = d.value;
        }
    }
    catch {
        return fail('invalid-input');
    }
    const { ttlMs, maxEntries = 128, maxEntryBytes = 65536, maxChargedBytes = 524288 } = snapshot;
    if (!integer(ttlMs, 1, 86400000) || !integer(maxEntries, 1, 128) || !integer(maxEntryBytes, 0, 65536) || !integer(maxChargedBytes, 1, 524288))
        return fail('invalid-input');
    let state = new Map(), last = -Infinity;
    function now() {
        const t = clock();
        if (!Number.isFinite(t) || t < 0 || t < last || t > Number.MAX_SAFE_INTEGER - 86400000)
            throw Error('clock');
        last = t;
        return t;
    }
    function prune(t) {
        for (const [k, e] of state)
            if (t >= e.expires)
                state.delete(k);
    }
    function charge(m) {
        let n = 0;
        for (const e of m.values())
            n += e.charge;
        return n;
    }
    return { kind: 'ready', cache: {
            get(key) {
                if (!validKey(key))
                    return fail('invalid-input');
                let t;
                try {
                    t = now();
                }
                catch {
                    return fail('clock-failure');
                }
                prune(t);
                const e = state.get(key);
                if (!e)
                    return { kind: 'miss' };
                try {
                    const bytes = new Uint8Array(e.bytes);
                    state.delete(key);
                    state.set(key, e);
                    return { kind: 'hit', bytes, remainingMs: e.expires - t };
                }
                catch {
                    return fail('copy-failure');
                }
            },
            put(key, bytes, ttl = ttlMs) {
                if (!validKey(key) || !integer(ttl, 1, 86400000))
                    return fail('invalid-input');
                let copy;
                try {
                    if (!fixedBytes(bytes))
                        return fail('invalid-input');
                    const c = 2 * key.length + bytes.byteLength + 32;
                    if (bytes.byteLength > maxEntryBytes || c > maxChargedBytes)
                        return fail('limit');
                    copy = new Uint8Array(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
                }
                catch {
                    return fail('copy-failure');
                }
                let t;
                try {
                    t = now();
                }
                catch {
                    return fail('clock-failure');
                }
                try {
                    const next = new Map();
                    for (const [k, e] of state)
                        if (k !== key && t < e.expires)
                            next.set(k, e);
                    const e = { bytes: copy, expires: t + ttl, charge: 2 * key.length + copy.byteLength + 32 };
                    let n = charge(next);
                    while (next.size >= maxEntries || n + e.charge > maxChargedBytes) {
                        const k = next.keys().next().value;
                        if (k === undefined)
                            return fail('limit');
                        n -= next.get(k).charge;
                        next.delete(k);
                    }
                    next.set(key, e);
                    state = next;
                    return { kind: 'stored' };
                }
                catch {
                    return fail('copy-failure');
                }
            },
            invalidate(key) {
                if (!validKey(key))
                    return fail('invalid-input');
                state.delete(key);
                return { kind: 'invalidated' };
            }, clear() { state.clear(); return { kind: 'cleared' }; },
            inspect() {
                try {
                    prune(now());
                    return { kind: 'snapshot', entries: state.size, chargedBytes: charge(state) };
                }
                catch {
                    return fail('clock-failure');
                }
            }
        } };
}
