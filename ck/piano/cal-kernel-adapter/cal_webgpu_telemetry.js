// K6: Streams CAL 64-byte AvTelemetrySlot snapshots into a live WebGPU uniform buffer
// with automatic Canvas2D fallback (including canvas-node swap if WebGPU locks the canvas).

const WGSL_SHADER = `
struct AvUniforms {
  bands: vec4<f32>,
  info:  vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: AvUniforms;

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4<f32> {
  var pos = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 3.0, -1.0),
    vec2<f32>(-1.0,  3.0)
  );
  return vec4<f32>(pos[vi], 0.0, 1.0);
}

@fragment
fn fs_main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  let w = max(u.info.z, 1.0);
  let h = max(u.info.w, 1.0);
  let uv = vec2<f32>(fragCoord.x / w, fragCoord.y / h);
  let slot = uv.x * 4.0;
  let cellX = fract(slot);
  let idx = u32(clamp(floor(slot), 0.0, 3.0));

  var amp: f32 = u.bands.x;
  if (idx == 1u) { amp = u.bands.y; }
  else if (idx == 2u) { amp = u.bands.z; }
  else if (idx == 3u) { amp = u.bands.w; }

  let lifted = sqrt(sqrt(max(amp, 0.0))) * 1.15;
  let level = clamp(lifted, 0.06, 0.96);
  let inBar = (cellX >= 0.08) && (cellX <= 0.92) && ((1.0 - uv.y) <= level);

  let beatPulse = 0.15 + 0.25 * (1.0 - fract(u.info.x));
  let bg = vec3<f32>(0.09, 0.11, 0.16);
  let fg = vec3<f32>(0.22 + 0.65 * uv.x, 0.50 + beatPulse, 0.95 - 0.45 * uv.x);
  return vec4<f32>(select(bg, fg, inBar), 1.0);
}
`;

export class CalWebGpuTelemetryRenderer {
  constructor(canvas) {
    this._canvas = canvas;
    this._device = null;
    this._context = null;
    this._pipeline = null;
    this._uniformBuf = null;
    this._bindGroup = null;
    this._uniformData = new Float32Array(8);
    this._mode = "uninitialized";
    this._ctx2d = null;
  }

  _releaseGpu() {
    this._uniformBuf?.destroy(); this._context?.unconfigure(); this._device?.destroy();
    this._uniformBuf = this._context = this._device = this._pipeline = this._bindGroup = null;
  }
  dispose() { this._releaseGpu(); this._ctx2d = null; this._mode = "disposed"; }
  _switchToCanvas2d(reason) {
    this._releaseGpu();
    if (reason) console.warn("[CAL WebGPU] Falling back to Canvas2D:", reason);
    this._mode = "canvas2d-fallback";
    this._device = null;
    this._context = null;
    this._pipeline = null;
    // If canvas was already locked to webgpu, replace it with a clean clone
    let ctx = this._canvas.getContext("2d");
    if (!ctx && this._canvas.parentNode) {
      const fresh = this._canvas.cloneNode(false);
      this._canvas.parentNode.replaceChild(fresh, this._canvas);
      this._canvas = fresh;
      ctx = this._canvas.getContext("2d");
    }
    this._ctx2d = ctx;
  }

  async init() {
    if (typeof navigator !== "undefined" && navigator.gpu) {
      try {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) {
          const device = await adapter.requestDevice();
          this._device = device;
          const format = navigator.gpu.getPreferredCanvasFormat();

          const module = device.createShaderModule({ code: WGSL_SHADER });
          if (typeof module.getCompilationInfo === "function") {
            const compInfo = await module.getCompilationInfo();
            for (const m of compInfo.messages) {
              if (m.type === "error") throw new Error(`WGSL line ${m.lineNum}: ${m.message}`);
            }
          }

          const pipeline = await device.createRenderPipelineAsync({
            layout: "auto",
            vertex: { module, entryPoint: "vs_main" },
            fragment: { module, entryPoint: "fs_main", targets: [{ format }] },
            primitive: { topology: "triangle-list" },
          });

          const context = this._canvas.getContext("webgpu");
          if (!context) throw new Error("Failed to acquire webgpu context");
          this._context = context;
          context.configure({ device, format, alphaMode: "opaque" });

          this._device = device;
          this._context = context;
          this._pipeline = pipeline;
          this._uniformBuf = device.createBuffer({
            size: 32,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
          });
          this._bindGroup = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: this._uniformBuf } }],
          });
          this._mode = "webgpu";
          return this._mode;
        }
      } catch (err) {
        this._switchToCanvas2d(err);
        return this._mode;
      }
    }
    this._switchToCanvas2d("navigator.gpu unavailable");
    return this._mode;
  }

  get mode() { return this._mode; }

  render(telemetry) {
    if (this._mode === "disposed") return;
    if (this._mode === "webgpu" && this._device && this._context && this._pipeline) {
      try {
        const u = this._uniformData;
        u[0] = telemetry.bands[0] || 0;
        u[1] = telemetry.bands[1] || 0;
        u[2] = telemetry.bands[2] || 0;
        u[3] = telemetry.bands[3] || 0;
        u[4] = telemetry.beat || 0;
        u[5] = telemetry.bpm || 120;
        u[6] = this._canvas.width;
        u[7] = this._canvas.height;
        this._device.queue.writeBuffer(this._uniformBuf, 0, u);

        const enc = this._device.createCommandEncoder();
        const pass = enc.beginRenderPass({
          colorAttachments: [{
            view: this._context.getCurrentTexture().createView(),
            clearValue: { r: 0.09, g: 0.11, b: 0.16, a: 1.0 },
            loadOp: "clear",
            storeOp: "store",
          }],
        });
        pass.setPipeline(this._pipeline);
        pass.setBindGroup(0, this._bindGroup);
        pass.draw(3, 1, 0, 0);
        pass.end();
        this._device.queue.submit([enc.finish()]);
        return;
      } catch (err) {
        this._switchToCanvas2d(err);
      }
    }

    const ctx = this._ctx2d || this._canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#171c29";
    ctx.fillRect(0, 0, this._canvas.width, this._canvas.height);
    for (let i = 0; i < 4; i++) {
      const amp = telemetry.bands[i] || 0;
      const h = Math.max(8, Math.min(this._canvas.height - 16, Math.pow(Math.max(amp, 0), 0.25) * this._canvas.height));
      ctx.fillStyle = "#4cc9f0";
      ctx.fillRect(24 + i * 140, this._canvas.height - h - 8, 100, h);
    }
  }
}