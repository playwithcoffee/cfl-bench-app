export const LIMIT = { name: 128, key: 256, stores: 16, indexes: 8, batch: 32, valueCharge: 32768, batchCharge: 262144, page: 64, scan: 512, depth: 16, nodes: 4096, transactions: 2 };
export class Invalid extends Error {
    code;
    constructor(code = 'invalid-input') {
        super(code);
        this.code = code;
    }
}
export function record(v, allowed) {
    if (!v || typeof v !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(v)))
        throw new Invalid();
    const out = Object.create(null);
    const ks = Reflect.ownKeys(v);
    if (ks.length > LIMIT.nodes)
        throw new Invalid('limit');
    for (const k of ks) {
        if (typeof k !== 'string' || (allowed && !allowed.includes(k)))
            throw new Invalid();
        const d = Object.getOwnPropertyDescriptor(v, k);
        if (!d || !('value' in d) || !d.enumerable)
            throw new Invalid();
        out[k] = d.value;
    }
    return out;
}
export function array(v, max) {
    if (!Array.isArray(v) || Object.getPrototypeOf(v) !== Array.prototype)
        throw new Invalid();
    if (v.length > max)
        throw new Invalid('limit');
    if (Reflect.ownKeys(v).length !== v.length + 1)
        throw new Invalid();
    const out = [];
    for (let i = 0; i < v.length; i++) {
        const d = Object.getOwnPropertyDescriptor(v, String(i));
        if (!d || !('value' in d) || !d.enumerable)
            throw new Invalid();
        out.push(d.value);
    }
    return out;
}
export function name(v) {
    if (typeof v !== 'string' || !v.length || v.length > LIMIT.name)
        throw new Invalid();
    return v;
}
export function key(v) {
    if (typeof v !== 'string' || !v.length || v.length > LIMIT.key)
        throw new Invalid();
    return v;
}
export function int(v, min, max) {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
        throw new Invalid();
    return v;
}
// Deterministic logical charge: node 8, UTF-16 text 2/code unit, object member name 2/code unit + 8. Not disk or heap bytes.
export function snapshot(v) {
    let charge = 0, nodes = 0;
    const active = new Set();
    function add(n) {
        charge += n;
        if (charge > LIMIT.valueCharge)
            throw new Invalid('limit');
    }
    function walk(v, depth) {
        if (++nodes > LIMIT.nodes || depth > LIMIT.depth)
            throw new Invalid('limit');
        add(8);
        if (v === null || typeof v === 'boolean')
            return v;
        if (typeof v === 'number' && Number.isFinite(v))
            return v;
        if (typeof v === 'string') {
            add(2 * v.length);
            return v;
        }
        if (!v || typeof v !== 'object' || active.has(v))
            throw new Invalid();
        active.add(v);
        try {
            if (Array.isArray(v))
                return array(v, LIMIT.nodes).map(x => walk(x, depth + 1));
            const r = record(v);
            const out = {};
            for (const k of Object.keys(r)) {
                add(8 + 2 * k.length);
                Object.defineProperty(out, k, { value: walk(r[k], depth + 1), enumerable: true, writable: true, configurable: true });
            }
            return out;
        }
        finally {
            active.delete(v);
        }
    }
    return { value: walk(v, 0), charge };
}
