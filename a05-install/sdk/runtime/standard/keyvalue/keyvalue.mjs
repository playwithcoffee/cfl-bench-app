const MAX_KEY = 256, MAX_VALUE = 16384, MAX_SCAN = 1024, MAX_RESULTS = 128, MAX_CHARGE = 262144;
const fail = (code) => ({ kind: 'failure', code });
function nativeFailure(e) {
    if (e instanceof DOMException) {
        if (e.name === 'QuotaExceededError')
            return fail('quota');
        if (e.name === 'SecurityError' || e.name === 'NotAllowedError')
            return fail('denied');
    }
    return fail('native-error');
}
function validKey(k) { return typeof k === 'string' && k.length > 0 && k.length <= MAX_KEY; }
export function createKeyValue(config) {
    let profile, namespace;
    try {
        if (!config || ![Object.prototype, null].includes(Object.getPrototypeOf(config)) || Reflect.ownKeys(config).length !== 2)
            return fail('invalid-input');
        const p = Object.getOwnPropertyDescriptor(config, 'profile'), n = Object.getOwnPropertyDescriptor(config, 'namespace');
        if (!p || !n || !('value' in p) || !('value' in n) || !p.enumerable || !n.enumerable)
            return fail('invalid-input');
        if (!['memory-text', 'local-text', 'session-text'].includes(p.value) || typeof n.value !== 'string' || !n.value.length || n.value.length > 128)
            return fail('invalid-input');
        profile = p.value;
        namespace = n.value;
    }
    catch {
        return fail('invalid-input');
    }
    // Length framing is reversible even for arbitrary UTF-16 and delimiters.
    const prefix = `pwasome.kv.v1:${namespace.length}:${namespace}:`;
    let storage;
    const mem = new Map();
    let charge = 0;
    if (profile !== 'memory-text') {
        const host = globalThis;
        if (host.window !== globalThis)
            return fail('unsupported');
        try {
            storage = profile === 'local-text' ? host.localStorage : host.sessionStorage;
            if (!storage)
                return fail('unsupported');
        }
        catch (e) {
            return nativeFailure(e);
        }
    }
    return { kind: 'ready', store: {
            get(key) {
                if (!validKey(key))
                    return fail('invalid-input');
                try {
                    const v = storage ? storage.getItem(prefix + key) : mem.get(key);
                    return v == null ? { kind: 'missing' } : v.length > MAX_VALUE ? fail('limit') : { kind: 'found', text: v };
                }
                catch (e) {
                    return nativeFailure(e);
                }
            },
            set(key, text) {
                if (!validKey(key) || typeof text !== 'string')
                    return fail('invalid-input');
                if (text.length > MAX_VALUE)
                    return fail('limit');
                try {
                    if (storage)
                        storage.setItem(prefix + key, text);
                    else {
                        const old = mem.get(key);
                        const next = charge + (old === undefined ? key.length : -old.length) + text.length;
                        if (next > MAX_CHARGE || (old === undefined && mem.size >= MAX_RESULTS))
                            return fail('quota');
                        mem.set(key, text);
                        charge = next;
                    }
                    return { kind: 'stored' };
                }
                catch (e) {
                    return nativeFailure(e);
                }
            },
            remove(key) {
                if (!validKey(key))
                    return fail('invalid-input');
                try {
                    if (storage)
                        storage.removeItem(prefix + key);
                    else {
                        const old = mem.get(key);
                        if (old !== undefined) {
                            mem.delete(key);
                            charge -= key.length + old.length;
                        }
                    }
                    return { kind: 'removed' };
                }
                catch (e) {
                    return nativeFailure(e);
                }
            },
            listKeys() {
                try {
                    if (!storage)
                        return { kind: 'keys', keys: [...mem.keys()], consistency: 'observed' };
                    const keys = new Set();
                    let i = 0;
                    for (; i < MAX_SCAN && i < storage.length; i++) {
                        const k = storage.key(i);
                        if (k?.startsWith(prefix)) {
                            // Reject foreign oversized suffixes before allocating a substring.
                            const length = k.length - prefix.length;
                            if (length < 1 || length > MAX_KEY)
                                return fail('limit');
                            const name = k.slice(prefix.length);
                            keys.add(name);
                            if (keys.size > MAX_RESULTS)
                                return fail('limit');
                        }
                    }
                    if (i < storage.length)
                        return fail('limit');
                    return { kind: 'keys', keys: [...keys], consistency: 'observed' };
                }
                catch (e) {
                    return nativeFailure(e);
                }
            }
        } };
}
