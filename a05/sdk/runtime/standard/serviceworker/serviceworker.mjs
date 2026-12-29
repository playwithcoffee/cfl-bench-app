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
function windowContainer() { if (typeof window === 'undefined' || window !== globalThis || !window.isSecureContext || !navigator.serviceWorker)
    throw new Error('unsupported-context'); return navigator.serviceWorker; }
function descriptor(d) {
    function url(s) { if (typeof s !== 'string' || s.length > 2048 || !s.startsWith('https://') || /[\u0000-\u0020\u007f?#\\]/.test(s) || s.split('/')[2]?.includes('@'))
        throw new Error('invalid-url'); const u = new URL(s); if (u.origin !== location.origin || u.username || u.password || /%(?:2f|5c)/i.test(u.pathname))
        throw new Error('wrong-origin-or-path'); return u; }
    const script = url(d.scriptUrl), scope = url(d.scopeUrl);
    const directory = new URL('.', script).pathname;
    if (scope.pathname === '/' || !scope.pathname.endsWith('/') || !scope.pathname.startsWith(directory) || script.pathname.endsWith('/'))
        throw new Error('scope-not-admitted');
    if (typeof d.revision !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(d.revision))
        throw new Error('invalid-revision');
    const cache = d.updateViaCache ?? 'none';
    if (!['none', 'imports', 'all'].includes(cache))
        throw new Error('invalid-cache-policy');
    return { scriptUrl: script.href, scopeUrl: scope.href, revision: d.revision, updateViaCache: cache };
}
/** Application explicitly admits deployment descriptor and exclusive cooperating registrar. No URL equality version proof. */
export function createRegistrationOwner(d) {
    const container = windowContainer(), cfg = descriptor(d);
    let released = false, busy = false, waitBusy = false, subBusy = false, readBusy = false;
    const releases = new Set();
    const worker = (w) => w ? { scriptUrl: w.scriptURL, state: w.state } : null;
    const snapshot = (r) => ({ scope: r.scope, installing: worker(r.installing), waiting: worker(r.waiting), active: worker(r.active), controller: worker(container.controller), expectedRevision: cfg.revision, versionEvidence: 'not-established' });
    function matches(r) { const workers = [r.installing, r.waiting, r.active].filter(w => w !== null); return r.scope === cfg.scopeUrl && r.updateViaCache === cfg.updateViaCache && workers.length > 0 && workers.every(w => w.scriptURL === cfg.scriptUrl); }
    async function read() { if (readBusy)
        throw new Error('read-busy'); readBusy = true; try {
        const r = await container.getRegistration(cfg.scopeUrl);
        if (!r || r.scope !== cfg.scopeUrl)
            return { kind: 'absent' };
        return matches(r) ? { kind: 'present', registration: r, observation: snapshot(r) } : { kind: 'conflict' };
    }
    finally {
        readBusy = false;
    } }
    async function inspectRegistration() { if (released)
        throw new Error('released'); if (busy || readBusy)
        throw new Error('busy'); try {
        return await read();
    }
    catch {
        throw new Error('native-rejection');
    } }
    function failure(code, invoked = false) { return { kind: 'failure', code, invoked, effect: invoked ? 'unknown' : 'not-invoked' }; }
    async function mutate(action) {
        if (released)
            return failure('released');
        if (busy || readBusy)
            return failure('busy');
        busy = true;
        let invoked = false;
        let nativeResult;
        try {
            const current = await read();
            if (released)
                return failure('released');
            if (current.kind === 'conflict' || (action !== 'register' && current.kind !== 'present'))
                return failure('conflict');
            if (action === 'register' && current.kind === 'present')
                return { kind: 'observed', result: current, invoked: false };
            invoked = true;
            if (action === 'register')
                await container.register(cfg.scriptUrl, { scope: cfg.scopeUrl, type: 'module', updateViaCache: cfg.updateViaCache });
            else if (current.kind === 'present') {
                if (action === 'update')
                    await current.registration.update();
                else
                    nativeResult = await current.registration.unregister();
            }
            try {
                return { kind: 'observed', result: await read(), invoked: true, ...(nativeResult === undefined ? {} : { nativeResult }) };
            }
            catch {
                return { ...failure('readback-failure', true), ...(nativeResult === undefined ? {} : { nativeResult }) };
            }
        }
        catch {
            return failure('native-rejection', invoked);
        }
        finally {
            busy = false;
        }
    }
    function observeController() { if (released)
        throw new Error('released'); return worker(container.controller); }
    function listen(r, handler) {
        let live = true;
        const workers = new Set();
        const update = () => { if (!live)
            return; const current = new Set([r.installing, r.waiting, r.active].filter(w => w !== null)); for (const w of workers)
            if (!current.has(w)) {
                w.removeEventListener('statechange', update);
                workers.delete(w);
            } for (const w of current)
            if (!workers.has(w)) {
                workers.add(w);
                w.addEventListener('statechange', update);
            } handler(); };
        r.addEventListener('updatefound', update);
        container.addEventListener('controllerchange', update);
        const stop = () => { if (!live)
            return; live = false; r.removeEventListener('updatefound', update); container.removeEventListener('controllerchange', update); for (const w of workers)
            w.removeEventListener('statechange', update); workers.clear(); releases.delete(stop); };
        releases.add(stop);
        try {
            update();
        }
        catch (e) {
            stop();
            throw e;
        }
        return stop;
    }
    async function observeLifecycle(handler) {
        if (released || subBusy || typeof handler !== 'function')
            throw new Error('subscription-unavailable');
        subBusy = true;
        let live = true, stop;
        const unsubscribe = () => { if (!live)
            return; live = false; releases.delete(unsubscribe); try {
            stop?.();
        }
        finally {
            subBusy = false;
        } };
        releases.add(unsubscribe);
        try {
            const result = await inspectRegistration();
            if (released || !live || result.kind !== 'present')
                throw new Error('registration-unavailable');
            let first = true;
            stop = listen(result.registration, () => { if (first) {
                first = false;
                return;
            } if (!live)
                return; try {
                const value = handler(snapshot(result.registration));
                if (value !== undefined) {
                    unsubscribe();
                    void Promise.resolve(value).catch(() => { });
                }
            }
            catch { /* isolated */ } });
            if (!live)
                stop();
            return { unsubscribe };
        }
        catch (e) {
            unsubscribe();
            throw e;
        }
    }
    function wait(ms, signal, control) {
        if (!Number.isInteger(ms) || ms < 1 || ms > 30000)
            throw new Error('invalid-deadline');
        if (!admittedSignal(signal))
            throw new Error('invalid-signal');
        if (released)
            return Promise.resolve({ kind: 'unsettled', code: 'released' });
        if (waitBusy || busy || readBusy)
            return Promise.resolve({ kind: 'unsettled', code: 'busy' });
        if (signalAborted(signal))
            return Promise.resolve({ kind: 'unsettled', code: 'caller-abort' });
        waitBusy = true;
        return new Promise(resolve => {
            let done = false, stop;
            const finish = (v) => { if (done)
                return; done = true; waitBusy = false; clearTimeout(timer); try {
                if (signal)
                    EventTarget.prototype.removeEventListener.call(signal, 'abort', abort);
            }
            finally {
                releases.delete(release);
                try {
                    stop?.();
                }
                finally {
                    resolve(v);
                }
            } };
            const release = () => finish({ kind: 'unsettled', code: 'released' });
            const abort = () => { if (signalAborted(signal))
                finish({ kind: 'unsettled', code: 'caller-abort' }); };
            const timer = window.setTimeout(() => finish({ kind: 'unsettled', code: 'deadline' }), ms);
            releases.add(release);
            try {
                if (signal)
                    EventTarget.prototype.addEventListener.call(signal, 'abort', abort);
            }
            catch {
                finish({ kind: 'unsettled', code: 'native-rejection' });
                return;
            }
            if (signalAborted(signal)) {
                abort();
                return;
            }
            read().then(v => { if (done)
                return; if (v.kind !== 'present') {
                finish({ kind: 'unsettled', code: 'conflict' });
                return;
            } const r = v.registration; stop = listen(r, () => { if (!matches(r)) {
                finish({ kind: 'unsettled', code: 'conflict' });
                return;
            } if (r.active?.state === 'activated' && (!control || container.controller === r.active))
                finish({ kind: 'active', observation: snapshot(r) }); }); if (done)
                stop(); }).catch(() => finish({ kind: 'unsettled', code: 'native-rejection' }));
        });
    }
    return Object.freeze({ inspectRegistration, register: () => mutate('register'), requestUpdate: () => mutate('update'), unregister: () => mutate('unregister'), observeController, observeLifecycle, awaitActive: (ms, s) => wait(ms, s, false), awaitController: (ms, s) => wait(ms, s, true), releaseReference() { released = true; for (const stop of releases)
            stop(); } });
}
