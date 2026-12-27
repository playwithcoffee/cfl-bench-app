import { fail, integer, signalCheck, hasAborted } from './private.mjs';
import { copyValue } from './message.mjs';
export { ModuleFailure } from './private.mjs';
// The deployment owner may declare exactly one trusted static same-origin module asset
// at factory creation; default is the module-local reference worker. No per-start URL.
// Deployment tooling must separately pin the asset and its import closure.
export function createWorkers(declaredAsset = new URL('./worker-entry.mjs', import.meta.url)) {
    if (!(declaredAsset instanceof URL))
        return fail('invalid-input');
    const asset = new URL(declaredAsset.href);
    if (asset.username || asset.password || asset.search || asset.hash || !asset.pathname.endsWith('.mjs'))
        return fail('invalid-input');
    let active = 0;
    return { start(options) {
            const signal = options?.signal;
            signalCheck(signal);
            const timeout = integer(options?.startupMs ?? 5000, 1, 30000);
            if (typeof Worker !== 'function' || typeof location === 'undefined')
                return fail('unsupported');
            if (asset.origin !== location.origin || !['https:', 'http:'].includes(asset.protocol))
                return fail('unsupported');
            if (active >= 2)
                return fail('busy');
            let native;
            try {
                native = new Worker(asset, { type: 'module' });
            }
            catch {
                return fail('native-failure');
            }
            active++;
            let state = 'starting', submitted = 0, received = 0, observerErrors = 0;
            let observer;
            let resolveReady;
            const ready = new Promise(resolve => { resolveReady = resolve; });
            const count = (n) => Math.min(n + 1, Number.MAX_SAFE_INTEGER);
            function notify(sub, event) { try {
                const fn = sub.fn;
                const result = fn(event);
                if (result !== undefined) {
                    observerErrors = count(observerErrors);
                    if (observer === sub)
                        observer = undefined;
                    void Promise.resolve(result).catch(() => { });
                }
            }
            catch {
                observerErrors = count(observerErrors);
            } }
            function publish(event) { if (observer)
                notify(observer, event); }
            function clearStartup() { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
            function retire(code) {
                if (state === 'retired' || state === 'failed')
                    return;
                state = code === 'failed' ? 'failed' : 'retired';
                clearStartup();
                resolveReady({ kind: 'failure', code, effects: 'unknown' });
                native.removeEventListener('message', message);
                native.removeEventListener('error', error);
                native.removeEventListener('messageerror', messageError);
                observer = undefined;
                try {
                    native.terminate();
                }
                finally {
                    active--;
                }
            }
            function fault(code) {
                if (state === 'starting' || state === 'ready') {
                    // Retire before notifying user; a reentrant callback cannot submit to the failed worker.
                    const sub = observer;
                    retire('failed');
                    if (sub)
                        notify(sub, { kind: 'error', code });
                }
            }
            function error(e) { e.preventDefault(); fault('worker-error'); }
            function messageError() { fault('messageerror'); }
            function message(e) {
                if (state === 'starting') {
                    if (e.data === 'pwasome-worker-ready-r1') {
                        state = 'ready';
                        clearStartup();
                        resolveReady({ kind: 'ready' });
                    }
                    else
                        fault('invalid-message');
                    return;
                }
                if (state !== 'ready')
                    return;
                let value;
                try {
                    value = copyValue(e.data);
                }
                catch {
                    fault('invalid-message');
                    return;
                }
                received = count(received);
                publish({ kind: 'message', value });
            }
            const abort = () => { if (state === 'starting' && hasAborted(signal))
                retire('cancelled'); };
            const timer = setTimeout(() => { if (state === 'starting')
                retire('timeout'); }, timeout);
            native.addEventListener('message', message);
            native.addEventListener('error', error);
            native.addEventListener('messageerror', messageError);
            signal?.addEventListener('abort', abort);
            // Explicit handshake: worker acknowledges compatible host protocol, not merely construction.
            try {
                native.postMessage('pwasome-worker-start-r1');
            }
            catch {
                retire('failed');
            }
            return {
                awaitReady: () => ready,
                postCopy(value) { if (state !== 'ready')
                    return fail('invalid-state'); const data = copyValue(value); try {
                    native.postMessage(data);
                }
                catch {
                    return fail('native-failure');
                } submitted = count(submitted); return 'submitted'; },
                subscribe(fn) { if (state !== 'ready' && state !== 'starting')
                    return fail('invalid-state'); if (typeof fn !== 'function')
                    return fail('invalid-input'); if (observer)
                    return fail('busy'); const sub = { fn }; observer = sub; let live = true; return () => { if (live) {
                    live = false;
                    if (observer === sub)
                        observer = undefined;
                } }; },
                inspect: () => ({ state, submitted, received, observerErrors }),
                terminate() { retire('retired'); if (state === 'failed')
                    state = 'retired'; return 'retired'; }
            };
        } };
}
