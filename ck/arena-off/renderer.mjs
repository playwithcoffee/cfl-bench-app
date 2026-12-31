// Private game renderer: optional native WebGPU with graceful Canvas2D fallback,
// HTMLCanvasElement context-mode exclusivity handling, and leak-free partial-init cleanup.
// Not the installed Kernel presentation API.

function replaceLockedCanvas(canvas, opts) {
  if (typeof opts?.createReplacementCanvas === 'function') {
    const fresh = opts.createReplacementCanvas(canvas);
    if (!fresh) return null;
    if (canvas?.parentNode && typeof canvas.parentNode.replaceChild === 'function' && fresh.parentNode !== canvas.parentNode) {
      canvas.parentNode.replaceChild(fresh, canvas);
    }
    return fresh;
  }
  const parent = canvas?.parentNode;
  if (!parent || typeof parent.replaceChild !== 'function') return null;
  const doc = canvas?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') return null;
  const fresh = doc.createElement('canvas');
  if (canvas.id) fresh.id = canvas.id;
  if (canvas.className) fresh.className = canvas.className;
  if (typeof canvas.tabIndex === 'number') fresh.tabIndex = canvas.tabIndex;
  fresh.width = canvas.width || 320;
  fresh.height = canvas.height || 240;
  if (canvas.style?.cssText && fresh.style) fresh.style.cssText = canvas.style.cssText;
  if (typeof canvas.getAttribute === 'function' && typeof fresh.setAttribute === 'function') {
    for (const attr of ['aria-label', 'role']) {
      const val = canvas.getAttribute(attr);
      if (val !== null) fresh.setAttribute(attr, val);
    }
  }
  parent.replaceChild(fresh, canvas);
  return fresh;
}

export async function createRenderer(canvas, opts = {}) {
  const need = (ok, n) => {
    if (!ok) throw Error(n);
  };
  const requireGpu = Boolean(opts?.requireGpu);
  const makeError = (code, reason, cause) => {
    const err = Error(code);
    err.gpuReason = reason;
    if (cause !== undefined) err.cause = cause;
    return err;
  };

  let device = null;
  let context = null;
  let webgpuContextAcquired = false;
  let configured = false;
  let vertices = null;
  let read = null;
  let closed = false;
  let fault = null;
  let frames = 0;

  const cleanupPartial = () => {
    if (read) {
      try { read.destroy?.(); } catch {}
      read = null;
    }
    if (vertices) {
      try { vertices.destroy?.(); } catch {}
      vertices = null;
    }
    if (configured && context) {
      try { context.unconfigure?.(); } catch {}
      configured = false;
    }
    if (device) {
      try { device.destroy?.(); } catch {}
      device = null;
    }
    closed = true;
  };

  const failOrFallback = async (reason, requireCode, cause) => {
    cleanupPartial();
    if (requireGpu) throw makeError(requireCode, reason, cause);
    let targetCanvas = canvas;
    let canvasReplaced = false;
    if (webgpuContextAcquired) {
      // Per HTML Living Standard, once getContext('webgpu') succeeds on a canvas,
      // that canvas is permanently locked to WebGPU mode and getContext('2d') returns null.
      // Replace the locked canvas with a fresh unlocked element before acquiring Canvas2D.
      const replacement = replaceLockedCanvas(canvas, opts);
      if (!replacement) {
        throw makeError('CANVAS_CONTEXT_LOCKED', reason, cause);
      }
      targetCanvas = replacement;
      canvasReplaced = true;
    }
    const {software} = await import('./fallback.mjs');
    return software(targetCanvas, {gpuReason: reason, canvasReplaced});
  };

  const gpu = globalThis.navigator?.gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return failOrFallback('webgpu_unavailable', 'WEBGPU_REQUIRED_UNAVAILABLE');
  }

  let adapter;
  try {
    adapter = await gpu.requestAdapter();
  } catch (err) {
    return failOrFallback('adapter_error', 'ADAPTER', err);
  }
  if (!adapter || typeof adapter.requestDevice !== 'function') {
    return failOrFallback('adapter_null', 'ADAPTER');
  }

  try {
    device = await adapter.requestDevice();
  } catch (err) {
    return failOrFallback('device_error', 'DEVICE_ERROR', err);
  }
  if (!device) {
    return failOrFallback('device_error', 'DEVICE_ERROR');
  }

  let format;
  try {
    device.addEventListener?.('uncapturederror', e => {
      fault = e?.error?.message ?? String(e?.error ?? 'uncapturederror');
    });
    if (device.lost && typeof device.lost.then === 'function') {
      device.lost.then(
        x => { if (!closed) fault = x?.reason ?? 'lost'; },
        () => { if (!closed) fault = 'lost'; }
      );
    }
    format = typeof gpu.getPreferredCanvasFormat === 'function' ? gpu.getPreferredCanvasFormat() : null;
    if (!['rgba8unorm', 'bgra8unorm'].includes(format)) {
      return failOrFallback('context_unavailable', 'CANVAS_FORMAT');
    }
  } catch (err) {
    return failOrFallback('context_unavailable', 'CANVAS_FORMAT', err);
  }

  // Defer canvas.getContext('webgpu') until shader, pipeline, and buffers succeed
  // so pre-context partial GPU init failures never lock the HTMLCanvasElement.
  let pipeline;
  const data = new Float32Array(58 * 6 * 6);
  try {
    const shader = device.createShaderModule({
      code: `
 struct O {@builtin(position) pos:vec4f,@location(0) color:vec4f};
 @vertex fn vs(@location(0) p:vec2f,@location(1) c:vec4f)->O {var o:O;o.pos=vec4f(p,0,1);o.color=c;return o;}
 @fragment fn fs(o:O)->@location(0) vec4f{return o.color;}`,
    });
    pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module: shader,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 24,
            attributes: [
              {shaderLocation: 0, offset: 0, format: 'float32x2'},
              {shaderLocation: 1, offset: 8, format: 'float32x4'},
            ],
          },
        ],
      },
      fragment: {module: shader, entryPoint: 'fs', targets: [{format}]},
      primitive: {topology: 'triangle-list'},
    });
    vertices = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    read = device.createBuffer({
      size: 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
  } catch (err) {
    return failOrFallback('init_error', 'INIT_ERROR', err);
  }

  try {
    context = canvas?.getContext?.('webgpu') ?? null;
    if (!context) {
      return failOrFallback('context_unavailable', 'CANVAS_FORMAT');
    }
    webgpuContextAcquired = true;
    canvas.width = 320;
    canvas.height = 240;
    context.configure({
      device,
      format,
      alphaMode: 'opaque',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    configured = true;
  } catch (err) {
    return failOrFallback('init_error', 'INIT_ERROR', err);
  }

  const coins = [1, 3, 23, 44, 40];
  const walls = [10, 18, 29, 37];

  async function draw(s, witness = false) {
    need(!closed && !fault && frames < 100, 'RENDER_LIMIT_OR_FAULT');
    let n = 0;
    const rect = (x, y, w, h, c) => {
      for (const [u, v] of [[x, y], [x + w, y], [x, y + h], [x, y + h], [x + w, y], [x + w, y + h]]) {
        need(n + 6 <= data.length, 'VERTEX_LIMIT');
        data.set([u / 160 - 1, 1 - v / 120, ...c], n);
        n += 6;
      }
    };
    for (let y = 0; y < 6; y++) for (let x = 0; x < 8; x++) rect(x * 40 + 1, y * 40 + 1, 38, 38, [0.07, 0.13, 0.20, 1]);
    for (const p of walls) rect((p % 8) * 40 + 3, Math.floor(p / 8) * 40 + 3, 34, 34, [0.35, 0.42, 0.50, 1]);
    coins.forEach((p, i) => {
      if (!(s.coins & (1 << i))) rect((p % 8) * 40 + 14, Math.floor(p / 8) * 40 + 14, 12, 12, [1, 0.8, 0, 1]);
    });
    rect(s.x * 40 + 9, s.y * 40 + 9, 22, 22, [0, 1, 1, 1]);
    device.queue.writeBuffer(vertices, 0, data, 0, n);
    const texture = context.getCurrentTexture();
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {view: texture.createView(), clearValue: {r: 0.03, g: 0.05, b: 0.08, a: 1}, loadOp: 'clear', storeOp: 'store'},
      ],
    });
    pass.setPipeline(pipeline);
    pass.setVertexBuffer(0, vertices);
    pass.draw(n / 6);
    pass.end();
    if (witness) {
      encoder.copyTextureToBuffer({texture, origin: [s.x * 40 + 20, s.y * 40 + 20, 0]}, {buffer: read}, {width: 1, height: 1});
    }
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    ++frames;
    let pixel = null;
    if (witness) {
      await read.mapAsync(GPUMapMode.READ);
      try {
        const off = 0;
        pixel = Array.from(new Uint8Array(read.getMappedRange(), off, 4));
      } finally {
        read.unmap();
      }
      need(JSON.stringify(pixel) === JSON.stringify(format === 'bgra8unorm' ? [255, 255, 0, 255] : [0, 255, 255, 255]), 'PLAYER_PIXEL');
    }
    need(!fault, 'GPU_ERROR');
    return {
      frame: frames,
      vertices: n / 6,
      format,
      backend: 'webgpu',
      gpuStatus: 'webgpu',
      gpuReason: null,
      canvasReplaced: false,
      pixel,
      width: 320,
      height: 240,
    };
  }

  async function close() {
    need(!closed, 'RENDER_CLOSED');
    await device.queue.onSubmittedWorkDone();
    closed = true;
    vertices.destroy();
    vertices = null;
    read.destroy();
    read = null;
    context.unconfigure();
    configured = false;
    device.destroy();
    device = null;
    return {
      frames,
      vertexBytes: data.byteLength,
      readbackBytes: 4,
      logicalRetired: true,
      physicalReclaim: 'not_established',
      fault,
      backend: 'webgpu',
      gpuStatus: 'webgpu',
      gpuReason: null,
      canvasReplaced: false,
    };
  }

  return {draw, close, canvas, backend: 'webgpu', gpuStatus: 'webgpu', gpuReason: null, canvasReplaced: false};
}
