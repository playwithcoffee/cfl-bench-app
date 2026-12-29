import { LIMIT, Invalid, record, array, name, key, int, snapshot } from './values.mjs';
const failure = (code, effect = 'not-submitted') => ({ kind: 'failure', code, effect });
function code(e) {
    if (e instanceof Invalid)
        return e.code;
    if (e instanceof DOMException) {
        switch (e.name) {
            case 'QuotaExceededError': return 'quota';
            case 'SecurityError':
            case 'NotAllowedError': return 'denied';
            case 'ConstraintError': return 'constraint';
            case 'VersionError': return 'schema-mismatch';
            case 'AbortError': return 'cancelled';
            case 'InvalidStateError': return 'closed';
        }
    }
    return 'native-error';
}
function schema(v) {
    const r = record(v, ['version', 'stores']);
    const version = int(r.version, 1, 2147483647);
    const stores = array(r.stores, LIMIT.stores).map(s => {
        const a = record(s, ['name', 'indexes']);
        const indexes = array(a.indexes, LIMIT.indexes).map(i => {
            const b = record(i, ['name', 'keyPath', 'unique']);
            const keyPath = name(b.keyPath);
            if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(keyPath) || typeof b.unique !== 'boolean')
                throw new Invalid();
            return { name: name(b.name), keyPath, unique: b.unique };
        });
        if (new Set(indexes.map(i => i.name)).size !== indexes.length)
            throw new Invalid();
        return { name: name(a.name), indexes };
    });
    if (!stores.length || new Set(stores.map(s => s.name)).size !== stores.length)
        throw new Invalid();
    return { version, stores };
}
function config(v) {
    const r = record(v, ['name', 'schema', 'allowCreate', 'upgradeFrom']);
    if (typeof r.allowCreate !== 'boolean')
        throw new Invalid();
    const target = schema(r.schema), from = r.upgradeFrom === undefined ? undefined : schema(r.upgradeFrom);
    if (from) {
        if (from.version >= target.version)
            throw new Invalid();
        for (const s of from.stores) {
            const t = target.stores.find(x => x.name === s.name);
            if (!t || s.indexes.some(i => !t.indexes.some(j => j.name === i.name && j.keyPath === i.keyPath && j.unique === i.unique)))
                throw new Invalid('schema-mismatch');
        }
    }
    return { name: name(r.name), schema: target, allowCreate: r.allowCreate, upgradeFrom: from };
}
function sameNames(actual, expected) { return actual.length === expected.length && expected.every(x => actual.contains(x)); }
function checkSchema(db, tx, s) {
    if (!sameNames(db.objectStoreNames, s.stores.map(x => x.name)))
        throw new Invalid('schema-mismatch');
    for (const d of s.stores) {
        const os = tx.objectStore(d.name);
        if (os.keyPath !== null || os.autoIncrement || !sameNames(os.indexNames, d.indexes.map(x => x.name)))
            throw new Invalid('schema-mismatch');
        for (const i of d.indexes) {
            const native = os.index(i.name);
            if (native.keyPath !== i.keyPath || native.unique !== i.unique || native.multiEntry)
                throw new Invalid('schema-mismatch');
        }
    }
}
function checkIndexed(v, d) {
    if (d.indexes.length && v !== null && (typeof v !== 'object' || Array.isArray(v)))
        throw new Invalid();
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        for (const i of d.indexes)
            if (Object.hasOwn(v, i.keyPath))
                key(v[i.keyPath]);
    }
}
// Existing-store index additions require a bounded compatibility scan in the upgrade
// transaction. Native index construction work itself is not a JS resource bound.
function upgrade(db, tx, c, old, bad) {
    const from = c.upgradeFrom;
    if (old === 0) {
        if (!c.allowCreate)
            throw new Invalid('schema-mismatch');
    }
    else {
        if (!from || from.version !== old)
            throw new Invalid('schema-mismatch');
        checkSchema(db, tx, from);
    }
    const pending = [];
    for (const s of c.schema.stores) {
        const existing = db.objectStoreNames.contains(s.name);
        const os = existing ? tx.objectStore(s.name) : db.createObjectStore(s.name);
        const indexes = s.indexes.filter(i => !os.indexNames.contains(i.name));
        if (existing && indexes.length)
            pending.push({ os, def: s, indexes });
        else
            for (const i of indexes)
                os.createIndex(i.name, i.keyPath, { unique: i.unique });
    }
    let remaining = pending.length;
    let scanned = 0;
    if (!remaining) {
        checkSchema(db, tx, c.schema);
        return;
    }
    for (const item of pending) {
        const r = item.os.openCursor();
        r.onerror = () => bad(r.error);
        r.onsuccess = () => {
            try {
                const cur = r.result;
                if (cur) {
                    if (++scanned > LIMIT.scan)
                        throw new Invalid('limit');
                    key(cur.primaryKey);
                    const v = snapshot(cur.value);
                    checkIndexed(v.value, item.def);
                    cur.continue();
                    return;
                }
                for (const i of item.indexes)
                    item.os.createIndex(i.name, i.keyPath, { unique: i.unique });
                if (--remaining === 0)
                    checkSchema(db, tx, c.schema);
            }
            catch (e) {
                bad(e);
            }
        };
    }
}
function immediate(r) { return { result: Promise.resolve(r), state: () => 'settled', abandon() { } }; }
// One pending open or live connection per explicit owner. No global registry.
export function createDatabaseOwner() {
    let occupied = false;
    return { open(input) {
            if (occupied)
                return immediate(failure('busy'));
            // Config reflection may reenter open before native submission.
            occupied = true;
            let c, req;
            try {
                c = config(input);
                if (typeof indexedDB === 'undefined') {
                    occupied = false;
                    return immediate(failure('unsupported'));
                }
                req = indexedDB.open(c.name, c.schema.version);
            }
            catch (e) {
                occupied = false;
                return immediate(failure(code(e)));
            }
            let phase = 'pending', abandoned = false, upgraded = false, upgradeError, upgradeTx, checkTx;
            let resolve;
            const result = new Promise(r => resolve = r);
            function finish(r, release) {
                phase = 'settled';
                if (release)
                    occupied = false;
                resolve(r);
            }
            req.onblocked = () => {
                if (!abandoned)
                    phase = 'blocked';
            };
            req.onupgradeneeded = e => {
                upgradeTx = req.transaction;
                upgradeTx.addEventListener('complete', () => { upgraded = true; });
                upgradeTx.addEventListener('error', e => { const targetErr = e.target?.error; if (targetErr != null)
                    upgradeError ??= code(targetErr); });
                const bad = (err) => {
                    upgradeError = abandoned ? 'cancelled' : code(err);
                    try {
                        upgradeTx.abort();
                    }
                    catch { /* final native outcome remains controlling */ }
                };
                try {
                    if (abandoned)
                        throw new Invalid();
                    upgrade(req.result, upgradeTx, c, e.oldVersion, bad);
                }
                catch (err) {
                    bad(err);
                }
            };
            req.onerror = () => { const c = abandoned ? 'cancelled' : upgradeError ?? code(req.error); const effect = upgraded ? 'completed' : upgradeTx ? 'aborted' : (!abandoned && !upgradeError && req.error instanceof DOMException && req.error.name === 'VersionError') ? 'not-submitted' : 'unknown'; finish(failure(c, effect), true); };
            req.onsuccess = () => {
                const db = req.result;
                if (abandoned) {
                    db.close();
                    finish(failure('cancelled', upgraded ? 'completed' : 'unknown'), true);
                    return;
                }
                let tx;
                try {
                    if (db.version !== c.schema.version || !sameNames(db.objectStoreNames, c.schema.stores.map(s => s.name)))
                        throw new Invalid('schema-mismatch');
                    tx = db.transaction(c.schema.stores.map(s => s.name), 'readonly');
                    checkTx = tx;
                    checkSchema(db, tx, c.schema);
                }
                catch (e) {
                    db.close();
                    finish(failure(code(e), upgraded ? 'completed' : 'unknown'), true);
                    return;
                }
                let changed = false;
                db.onversionchange = () => { changed = true; db.close(); };
                db.onclose = () => { changed = true; };
                tx.onabort = () => { db.close(); finish(failure(abandoned ? 'cancelled' : code(tx.error), upgraded ? 'completed' : 'unknown'), true); };
                tx.oncomplete = () => {
                    if (abandoned || changed) {
                        db.close();
                        finish(failure(abandoned ? 'cancelled' : 'closed', upgraded ? 'completed' : 'unknown'), true);
                        return;
                    }
                    const database = connection(db, c.schema, () => { occupied = false; });
                    finish({ kind: 'opened', database, schemaEffect: upgraded ? 'upgrade-completed' : 'unchanged' }, false);
                };
            };
            return { result, state: () => phase, abandon() {
                    if (phase === 'settled')
                        return;
                    abandoned = true;
                    phase = 'abandoned';
                    if (upgradeTx)
                        try {
                            upgradeTx.abort();
                        }
                        catch { /* too late; await real settlement */ }
                    if (checkTx)
                        try {
                            checkTx.abort();
                        }
                        catch { /* too late; await real settlement */ }
                } };
        } };
}
// Trusted-realm native AbortSignal operations; no caller-owned property or method dispatch.
function admittedSignal(signal) {
    if (signal === undefined)
        return true;
    try {
        Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted').get.call(signal);
        return true;
    }
    catch {
        return false;
    }
}
function signalAborted(signal) {
    return signal !== undefined && Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted').get.call(signal);
}
function connection(db, schema, release) {
    let phase = 'ready', active = 0;
    let closedResolve;
    const closed = new Promise(r => closedResolve = r);
    function settle() {
        if (phase === 'closing' && active === 0) {
            phase = 'closed';
            release();
            closedResolve();
        }
    }
    function close() {
        if (phase === 'ready') {
            phase = 'closing';
            try {
                db.close();
            }
            catch { /* native close failure still settles local ownership */ }
            finally {
                settle();
            }
        }
        return closed.then(() => ({ kind: 'closed', settlement: 'tracked-transactions-settled' }));
    }
    db.onversionchange = () => { void close(); };
    db.onclose = () => { void close(); };
    function store(n) {
        const s = schema.stores.find(s => s.name === n);
        if (!s)
            throw new Invalid();
        return s;
    }
    function scope(v) {
        const a = array(v, LIMIT.stores).map(x => store(x).name);
        if (!a.length || new Set(a).size !== a.length)
            throw new Invalid();
        return a;
    }
    function run(names, mode, signal, work) {
        if (phase !== 'ready')
            return Promise.resolve(failure('closed'));
        if (!admittedSignal(signal))
            return Promise.resolve(failure('invalid-input'));
        if (signalAborted(signal))
            return Promise.resolve(failure('cancelled'));
        if (active >= LIMIT.transactions)
            return Promise.resolve(failure('busy'));
        let tx;
        try {
            tx = db.transaction(names, mode);
        }
        catch (e) {
            return Promise.resolve(failure(code(e)));
        }
        active++;
        return new Promise(resolve => {
            let value, err;
            const bad = (c) => {
                err ??= c;
                try {
                    tx.abort();
                }
                catch { /* await terminal */ }
            };
            // A dispatched event alone does not change the native signal state.
            // Keep listening until terminal settlement, including after synthetic events.
            const abort = () => { if (signalAborted(signal))
                bad('cancelled'); };
            let done = false;
            const finish = (v) => {
                if (done)
                    return;
                done = true;
                try {
                    if (signal)
                        EventTarget.prototype.removeEventListener.call(signal, 'abort', abort);
                }
                finally {
                    active--;
                    settle();
                    resolve(v);
                }
            };
            tx.oncomplete = () => finish(err !== undefined ? failure(err, 'completed') : value !== undefined ? value : failure('native-error', 'completed'));
            tx.onabort = () => finish(failure(err ?? code(tx.error), 'aborted'));
            tx.onerror = e => { const targetErr = e.target?.error; if (targetErr != null)
                err ??= code(targetErr); };
            try {
                if (signal)
                    EventTarget.prototype.addEventListener.call(signal, 'abort', abort);
            }
            catch {
                bad('native-error');
                return;
            }
            if (signalAborted(signal)) {
                abort();
                return;
            }
            try {
                work(tx, v => { value = v; }, bad);
            }
            catch (e) {
                bad(code(e));
            }
        });
    }
    return { state: () => phase, close,
        readBatch(input, ops, signal) {
            let names, requests;
            try {
                names = scope(input);
                requests = array(ops, LIMIT.batch).map(o => {
                    const r = record(o, ['store', 'key']);
                    const n = store(r.store).name;
                    if (!names.includes(n))
                        throw new Invalid();
                    return { store: n, key: key(r.key) };
                });
                if (!requests.length)
                    throw new Invalid();
            }
            catch (e) {
                return Promise.resolve(failure(code(e)));
            }
            return run(names, 'readonly', signal, (tx, ok, bad) => {
                const results = new Array(requests.length);
                let remaining = requests.length, charge = 0;
                requests.forEach((o, i) => {
                    const r = tx.objectStore(o.store).openCursor(IDBKeyRange.only(o.key));
                    r.onsuccess = () => {
                        try {
                            const cur = r.result;
                            if (!cur)
                                results[i] = { kind: 'missing' };
                            else {
                                const v = snapshot(cur.value);
                                checkIndexed(v.value, store(o.store));
                                charge += v.charge;
                                if (charge > LIMIT.batchCharge)
                                    throw new Invalid('limit');
                                results[i] = { kind: 'found', value: v.value };
                            }
                            if (--remaining === 0)
                                ok({ kind: 'read', results });
                        }
                        catch (e) {
                            bad(e instanceof Invalid && e.code === 'limit' ? 'limit' : 'unexpected-value');
                        }
                    };
                });
            });
        },
        writeBatch(input, ops, signal) {
            let names, requests;
            try {
                names = scope(input);
                let charge = 0;
                requests = array(ops, LIMIT.batch).map(o => {
                    const r = record(o, ['kind', 'store', 'key', 'value']);
                    const n = store(r.store).name, k = key(r.key);
                    if (!names.includes(n))
                        throw new Invalid();
                    if (r.kind === 'delete') {
                        if (Object.hasOwn(r, 'value'))
                            throw new Invalid();
                        return { kind: 'delete', store: n, key: k };
                    }
                    if (r.kind !== 'add' && r.kind !== 'put')
                        throw new Invalid();
                    const v = snapshot(r.value);
                    checkIndexed(v.value, store(n));
                    charge += v.charge;
                    if (charge > LIMIT.batchCharge)
                        throw new Invalid('limit');
                    return { kind: r.kind, store: n, key: k, value: v.value };
                });
                if (!requests.length)
                    throw new Invalid();
            }
            catch (e) {
                return Promise.resolve(failure(code(e)));
            }
            return run(names, 'readwrite', signal, (tx, ok) => {
                for (const o of requests) {
                    const s = tx.objectStore(o.store);
                    if (o.kind === 'delete')
                        s.delete(o.key);
                    else if (o.kind === 'add')
                        s.add(o.value, o.key);
                    else
                        s.put(o.value, o.key);
                }
                ok({ kind: 'committed', count: requests.length });
            });
        },
        scanPage(input, signal) {
            let req, range;
            try {
                const r = record(input, ['store', 'index', 'range', 'direction', 'limit', 'after']);
                const d = store(r.store), index = r.index === undefined ? undefined : name(r.index);
                if (index !== undefined && !d.indexes.some(i => i.name === index))
                    throw new Invalid();
                if (r.direction !== 'next' && r.direction !== 'prev')
                    throw new Invalid();
                const parseRange = (x) => {
                    if (x === undefined)
                        return undefined;
                    const a = record(x, ['lower', 'upper', 'lowerOpen', 'upperOpen']);
                    if (a.lowerOpen !== undefined && typeof a.lowerOpen !== 'boolean' || a.upperOpen !== undefined && typeof a.upperOpen !== 'boolean')
                        throw new Invalid();
                    if (a.lower === undefined && a.upper === undefined || a.lower === undefined && a.lowerOpen !== undefined || a.upper === undefined && a.upperOpen !== undefined)
                        throw new Invalid();
                    return { lower: a.lower === undefined ? undefined : key(a.lower), upper: a.upper === undefined ? undefined : key(a.upper), lowerOpen: a.lower === undefined ? undefined : a.lowerOpen === true, upperOpen: a.upper === undefined ? undefined : a.upperOpen === true };
                };
                const rr = parseRange(r.range);
                if (rr)
                    range = rr.lower !== undefined && rr.upper !== undefined ? IDBKeyRange.bound(rr.lower, rr.upper, rr.lowerOpen, rr.upperOpen) : rr.lower !== undefined ? IDBKeyRange.lowerBound(rr.lower, rr.lowerOpen) : IDBKeyRange.upperBound(rr.upper, rr.upperOpen);
                let after;
                if (r.after !== undefined) {
                    const a = record(r.after, ['store', 'index', 'range', 'direction', 'key', 'primaryKey']);
                    if (a.store !== d.name || a.index !== index || a.direction !== r.direction || JSON.stringify(parseRange(a.range)) !== JSON.stringify(rr))
                        throw new Invalid();
                    const k = key(a.key), p = key(a.primaryKey);
                    if ((!index && k !== p) || (range && !range.includes(k)))
                        throw new Invalid();
                    after = { store: d.name, index, range: rr, direction: r.direction, key: k, primaryKey: p };
                }
                req = { store: d.name, index, range: rr, direction: r.direction, limit: int(r.limit, 1, LIMIT.page), after };
            }
            catch (e) {
                return Promise.resolve(failure(e instanceof DOMException && e.name === 'DataError' ? 'invalid-input' : code(e)));
            }
            return run([req.store], 'readonly', signal, (tx, ok, bad) => {
                const os = tx.objectStore(req.store);
                const source = req.index === undefined ? os : os.index(req.index);
                const cursor = source.openCursor(range, req.direction);
                const rows = [];
                let scanned = 0, charge = 0;
                const sign = req.direction === 'next' ? 1 : -1;
                let seeking = !!req.after;
                cursor.onsuccess = () => {
                    try {
                        const c = cursor.result;
                        if (!c) {
                            ok({ kind: 'page', rows });
                            return;
                        }
                        if (++scanned > LIMIT.scan)
                            throw new Invalid('limit');
                        const k = key(c.key), p = key(c.primaryKey);
                        if (seeking && req.after) {
                            const a = req.after, keyCmp = indexedDB.cmp(k, a.key), cmp = keyCmp || indexedDB.cmp(p, a.primaryKey);
                            if (sign * cmp < 0) {
                                if (req.index !== undefined && req.direction === 'next')
                                    c.continuePrimaryKey(a.key, a.primaryKey);
                                else if (sign * keyCmp < 0)
                                    c.continue(a.key);
                                else
                                    c.continue();
                                return;
                            }
                            if (cmp === 0) {
                                c.continue();
                                return;
                            }
                            seeking = false;
                        }
                        if (rows.length === req.limit) {
                            const last = rows[rows.length - 1];
                            ok({ kind: 'page', rows, next: { store: req.store, index: req.index, range: req.range, direction: req.direction, key: last.key, primaryKey: last.primaryKey } });
                            return;
                        }
                        const v = snapshot(c.value);
                        checkIndexed(v.value, store(req.store));
                        charge += v.charge + 2 * (k.length + p.length);
                        if (charge > LIMIT.batchCharge)
                            throw new Invalid('limit');
                        rows.push({ key: k, primaryKey: p, value: v.value });
                        c.continue();
                    }
                    catch (e) {
                        bad(e instanceof Invalid && e.code === 'limit' ? 'limit' : 'unexpected-value');
                    }
                };
            });
        }
    };
}
