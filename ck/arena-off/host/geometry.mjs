// Private fixed-element adapter, selected current Window only. Demand observations,
// no observer, polling, input capture, backing mutation or display scheduling.
export function establishGeometry(instance, host, target) {
    if (!(target instanceof HTMLElement) || target.ownerDocument !== document ||
        !target.isConnected) throw new Error("GEOMETRY_ATTACHMENT_UNAVAILABLE");
    const doc = document;
    const token = 1; // Same private per-instance scope as establishHost.
    if (instance._ck_geo_bind(token) !== 0) throw new Error("GEOMETRY_BIND_REFUSED");
    function scalar(kind, field) {
        const n = instance._ck_geo_read(token, kind, field);
        return Number.isNaN(n) ? null : n;
    }
    function surface(kind) {
        const revision = scalar(kind,0);
        if (!revision) return null;
        const connected = scalar(kind,1) === 1;
        return { revision, connected, drawable: scalar(kind,2) === 1,
            measured: connected ? {
                css: { left: scalar(kind,3), top: scalar(kind,4),
                    width: scalar(kind,5), height: scalar(kind,6) },
                dpr: scalar(kind,7),
                estimatedWidth: scalar(kind,8), estimatedHeight: scalar(kind,9)
            } : null };
    }
    function viewport(kind) {
        const revision = scalar(kind,0);
        if (!revision) return null;
        return { revision, layoutWidth: scalar(kind,1), layoutHeight: scalar(kind,2),
            visual: scalar(kind,3) === 1 ? {
                width: scalar(kind,4), height: scalar(kind,5),
                offsetLeft: scalar(kind,6), offsetTop: scalar(kind,7),
                scale: scalar(kind,8)
            } : null };
    }
    function read() {
        try {
            host.read();
            if (target.ownerDocument !== doc || window.document !== doc)
                throw new Error("GEOMETRY_ATTACHMENT_CHANGED");
            let s;
            if (target.isConnected) {
                const q = target.getBoundingClientRect();
                s = instance._ck_geo_surface(token,1,q.left,q.top,q.width,q.height,
                    window.devicePixelRatio);
            } else s = instance._ck_geo_surface(token,0,0,0,0,0,0);
            if (s !== 0) throw new Error("SURFACE_OBSERVE_REFUSED=" + s);
            const root = doc.documentElement, v = window.visualViewport;
            const status = instance._ck_geo_viewport(token,root.clientWidth,root.clientHeight,
                v ? 1 : 0,v?.width ?? 0,v?.height ?? 0,v?.offsetLeft ?? 0,
                v?.offsetTop ?? 0,v?.scale ?? 0);
            if (status !== 0) throw new Error("VIEWPORT_OBSERVE_REFUSED=" + status);
            const result = { surface: surface(0), viewport: viewport(1) };
            if (!result.surface || !result.viewport) throw new Error("GEOMETRY_UNAVAILABLE");
            return result;
        } catch (error) { host.close(); throw error; }
    }
    function acquire(sr, vr, keep = false) {
        for (const n of [sr,vr]) {
            if (!Number.isInteger(n) || n <= 0 || n > 0xffffffff)
                return 3; // Refuse before WASM integer narrowing.
        }
        if (typeof keep !== "boolean") return 3;
        read(); // Reobserve current native facts before current acquisition.
        return instance._ck_geo_acquire(token,sr,vr,keep ? 1 : 0);
    }
    return Object.freeze({ read, acquire, retained: () => ({
        surface: surface(2), viewport: viewport(3)
    }) });
}
