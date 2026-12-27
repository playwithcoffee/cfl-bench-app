import { fail, integer, snapshot, signalCheck, ModuleFailure } from './private.mjs';
export { ModuleFailure } from './private.mjs';
function provider() {
    if (globalThis.isSecureContext === false || typeof globalThis.crypto === 'undefined')
        return fail('unsupported');
    return globalThis.crypto;
}
export function createCrypto() {
    let active = 0;
    return {
        async digest(algorithm, bytes, signal) {
            signalCheck(signal);
            if (algorithm !== 'SHA-256')
                return fail('invalid-input');
            const c = provider();
            if (!c.subtle || typeof c.subtle.digest !== 'function')
                return fail('unsupported');
            if (active >= 2)
                return fail('busy');
            const input = snapshot(bytes, 1024 * 1024);
            active++;
            try {
                const out = new Uint8Array(await c.subtle.digest('SHA-256', input));
                signalCheck(signal);
                if (out.length !== 32)
                    return fail('native-failure');
                return out;
            }
            catch (e) {
                if (e instanceof ModuleFailure)
                    throw e;
                return fail('native-failure');
            }
            finally {
                active--;
            }
        },
        randomBytes(count) {
            const n = integer(count, 0, 65536), c = provider();
            if (typeof c.getRandomValues !== 'function')
                return fail('unsupported');
            try {
                return c.getRandomValues(new Uint8Array(n));
            }
            catch {
                return fail('native-failure');
            }
        },
        randomUUID() {
            const c = provider();
            if (typeof c.randomUUID !== 'function')
                return fail('unsupported');
            try {
                return c.randomUUID();
            }
            catch {
                return fail('native-failure');
            }
        }
    };
}
