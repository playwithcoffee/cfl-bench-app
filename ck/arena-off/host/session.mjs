// Private Window adapter for one selected instance and document.
export function establishHost(instance, owner = globalThis.window, onClosed = null) {
    // Only the selected current Window is supported, not a foreign realm.
    if (typeof window === "undefined" || typeof document === "undefined" ||
        owner !== window || owner.document !== document ||
        typeof document.hasFocus !== "function" ||
        typeof owner.addEventListener !== "function" ||
        typeof owner.removeEventListener !== "function") {
        throw new Error("HOST_WINDOW_PROFILE_UNAVAILABLE");
    }
    const doc = document;
    const capture = () => {
        if (owner.document !== doc) throw new Error("HOST_DOCUMENT_CHANGED");
        const visibility = doc.visibilityState;
        const focus = doc.hasFocus();
        return [visibility === "visible" ? 1 : visibility === "hidden" ? 2 : 0,
            focus === true ? 1 : focus === false ? 2 : 0];
    };
    const token = instance._ck_host_open(...capture());
    if (token !== 1) throw new Error("HOST_ESTABLISH_REFUSED");
    let live = true;
    function close() {
        if (!live) return false;
        live = false;
        // Gate the C++ owner before disposing the native registration.
        try {
            return instance._ck_host_close(token) === 0;
        } finally {
            // Private direct composition cleanup after the parent gate.
            try { onClosed?.(); }
            finally { owner.removeEventListener("pagehide", onPageHide); }
        }
    }
    // This first profile ends at observed pagehide; retained restoration is not admitted.
    function onPageHide(event) { if (event.isTrusted) close(); }
    try {
        owner.addEventListener("pagehide", onPageHide, { passive: true });
    } catch (error) {
        close();
        throw error;
    }
    function read() {
        if (!live) throw new Error("HOST_CLOSED");
        try {
            const status = instance._ck_host_observe(token, ...capture());
            if (status !== 0) throw new Error("HOST_OBSERVE_REFUSED=" + status);
            // Same-turn scalar reads; no pointer or borrowed view escapes.
            const revision = instance._ck_host_revision(token) >>> 0;
            const packed = instance._ck_host_facts(token) >>> 0;
            if (revision === 0 || packed > 10 || packed % 4 > 2)
                throw new Error("HOST_SNAPSHOT_INVALID");
            return { revision, visibility: Math.floor(packed / 4), focus: packed % 4 };
        } catch (error) {
            close();
            throw error;
        }
    }
    return Object.freeze({ read, close });
}
