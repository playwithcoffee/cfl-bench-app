// Compile in a separate ES2024 + WebWorker context. Reference copy/echo protocol only.
import { copyValue } from './message.mjs';
const scope = self;
let ready = false;
scope.addEventListener('message', (e) => {
    if (!ready) {
        if (e.data !== 'pwasome-worker-start-r1')
            throw new Error('invalid-start');
        ready = true;
        scope.postMessage('pwasome-worker-ready-r1');
        return;
    }
    // Receiver admission is independent of sender; no arbitrary task dispatch or eval.
    scope.postMessage(copyValue(e.data));
});
