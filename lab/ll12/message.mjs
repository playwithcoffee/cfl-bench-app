import { fail, snapshot } from './private.mjs';
// Tree only: reject repeated container identities as well as cycles, getters and sparse arrays.
// Charge node overhead 8, UTF-16 units * 2 for text/keys, plus bytes. Not serialized size.
export function copyValue(value) {
    const seen = new Set();
    let nodes = 0, charge = 0;
    function add(n) { if (n > 65536 - charge)
        fail('resource-limit'); charge += n; }
    function visit(v, depth) {
        if (depth > 8 || ++nodes > 1024)
            fail('resource-limit');
        add(8);
        if (v === null || typeof v === 'boolean')
            return v;
        if (typeof v === 'number') {
            if (!Number.isFinite(v))
                fail('invalid-input');
            return v;
        }
        if (typeof v === 'string') {
            if (v.length > 8192)
                fail('resource-limit');
            add(v.length * 2);
            return v;
        }
        if (typeof v !== 'object' || v === null)
            return fail('invalid-input');
        if (seen.has(v))
            fail('invalid-input');
        seen.add(v);
        if (v instanceof Uint8Array) {
            const b = snapshot(v, 65536 - charge);
            if (Reflect.ownKeys(v).length !== b.length)
                fail('invalid-input');
            add(b.length);
            return b;
        }
        const proto = Object.getPrototypeOf(v);
        if (Array.isArray(v)) {
            if (proto !== Array.prototype || v.length > 1024 || Reflect.ownKeys(v).length !== v.length + 1)
                fail('invalid-input');
            const out = [];
            for (let i = 0; i < v.length; i++) {
                const d = Object.getOwnPropertyDescriptor(v, String(i));
                if (!d || !('value' in d) || !d.enumerable)
                    return fail('invalid-input');
                out.push(visit(d.value, depth + 1));
            }
            return out;
        }
        if (proto !== Object.prototype && proto !== null)
            return fail('invalid-input');
        const keys = Reflect.ownKeys(v);
        if (keys.length > 1024)
            fail('resource-limit');
        const out = Object.create(null);
        for (const k of keys) {
            if (typeof k !== 'string' || k.length > 256 || k === '__proto__' || k === 'constructor' || k === 'prototype')
                return fail('invalid-input');
            const d = Object.getOwnPropertyDescriptor(v, k);
            if (!d || !('value' in d) || !d.enumerable)
                return fail('invalid-input');
            add(k.length * 2);
            out[k] = visit(d.value, depth + 1);
        }
        return out;
    }
    return visit(value, 0);
}
