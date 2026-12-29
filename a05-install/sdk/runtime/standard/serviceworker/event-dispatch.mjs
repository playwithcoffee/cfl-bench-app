let installed = false;
export function installEventDispatch(handlers, observe) {
    if (typeof ServiceWorkerGlobalScope === 'undefined' || !(globalThis instanceof ServiceWorkerGlobalScope))
        throw new Error('unsupported-context');
    if (installed)
        throw new Error('response-authority-already-installed');
    // One cooperating entry; cannot detect arbitrary listeners installed outside this module.
    const scope = globalThis;
    const { install, activate, message, fetch } = handlers;
    for (const h of [install, activate, message, fetch, observe])
        if (h !== undefined && typeof h !== 'function')
            throw new Error('invalid-handler');
    let pending = 0;
    const MAX = 4;
    let observer = observe;
    function report(event, outcome) { try {
        const result = observer?.({ event, outcome });
        if (result !== undefined) {
            observer = undefined;
            void Promise.resolve(result).catch(() => { });
        }
    }
    catch { /* no effect on settlement */ } }
    function work(event, run) { if (pending >= MAX) {
        report(event, 'busy');
        return Promise.reject(new Error('event-capacity'));
    } pending++; return Promise.resolve().then(run).then(value => { report(event, 'settled'); return value; }, () => { report(event, 'failed'); throw new Error('handler-failed'); }).finally(() => { pending--; }); }
    const bound = [];
    const attach = (type, listener) => { scope.addEventListener(type, listener); bound.push([type, listener]); };
    try {
        if (install)
            attach('install', ((e) => { if (e.isTrusted)
                e.waitUntil(work('install', install)); }));
        if (activate)
            attach('activate', ((e) => { if (e.isTrusted)
                e.waitUntil(work('activate', activate)); }));
        if (message)
            attach('message', ((e) => {
                if (!e.isTrusted)
                    return; // Narrow bounded text messages only; no arbitrary structured clone retention.
                if (typeof e.data !== 'string' || e.data.length > 4096) {
                    report('message', 'failed');
                    return;
                }
                const data = e.data;
                e.waitUntil(work('message', () => message(data)));
            }));
        if (fetch)
            attach('fetch', ((e) => {
                if (!e.isTrusted)
                    return;
                const r = e.request;
                // Conservative first dispatch: GET, same origin, no navigation or cross-origin proxy. Caller selects route/mode/destination.
                if (r.method !== 'GET' || new URL(r.url).origin !== scope.location.origin || r.mode === 'navigate') {
                    report('fetch', 'passed');
                    return;
                }
                let decision;
                try {
                    decision = fetch(r);
                    if (decision.kind !== 'pass' && (decision.kind !== 'respond' || typeof decision.produce !== 'function'))
                        throw new Error('invalid-disposition');
                }
                catch {
                    e.respondWith(Promise.reject(new Error('selection-failed')));
                    report('fetch', 'failed');
                    return;
                }
                if (decision.kind === 'pass') {
                    report('fetch', 'passed');
                    return;
                }
                const produce = decision.produce;
                e.respondWith(work('fetch', async () => { const response = await produce(); if (!response || ![200, 404, 503].includes(response.status) || typeof response.text !== 'string' || response.text.length > 16384)
                    throw new Error('incompatible-response'); const bytes = new TextEncoder().encode(response.text); if (bytes.byteLength > 16384)
                    throw new Error('response-limit'); return new Response(bytes, { status: response.status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }); }));
            }));
        installed = true;
    }
    catch (err) {
        for (const [type, listener] of bound) {
            try {
                scope.removeEventListener(type, listener);
            }
            catch { }
        }
        throw err;
    }
}
