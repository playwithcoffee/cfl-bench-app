// Shared Canvas2D fallback renderer for GPU-optional Arena profiles.
// Preserves the draw/close/witness contract without requiring WebGPU.
export function software(canvas, opts = {}) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) throw Error('CANVAS_UNAVAILABLE');
  const gpuReason = opts?.gpuReason ?? 'webgpu_unavailable';
  const gpuStatus = 'fallback_canvas2d';
  const backend = 'canvas2d';
  const canvasReplaced = Boolean(opts?.canvasReplaced);
  canvas.width = 320;
  canvas.height = 240;
  let frames = 0;
  let closed = false;

  async function draw(s, witness = false) {
    if (closed || frames >= 100) throw Error('RENDER_LIMIT');
    const rect = (x, y, n, c) => {
      ctx.fillStyle = c;
      ctx.fillRect(x, y, n, n);
    };
    ctx.fillStyle = '#080d14';
    ctx.fillRect(0, 0, 320, 240);
    for (let p = 0; p < 48; p++) rect((p % 8) * 40 + 1, Math.floor(p / 8) * 40 + 1, 38, '#122133');
    for (const p of [10, 18, 29, 37]) rect((p % 8) * 40 + 3, Math.floor(p / 8) * 40 + 3, 34, '#596b80');
    [1, 3, 23, 44, 40].forEach((p, i) => {
      if (!(s.coins & (1 << i))) rect((p % 8) * 40 + 14, Math.floor(p / 8) * 40 + 14, 12, '#fc0');
    });
    rect(s.x * 40 + 9, s.y * 40 + 9, 22, '#0ff');
    const pixel = witness ? Array.from(ctx.getImageData(s.x * 40 + 20, s.y * 40 + 20, 1, 1).data) : null;
    if (witness && pixel.join() !== '0,255,255,255') throw Error('PLAYER_PIXEL');
    return {
      frame: ++frames,
      format: 'canvas2d',
      backend,
      gpuStatus,
      gpuReason,
      canvasReplaced,
      width: 320,
      height: 240,
      pixel,
    };
  }

  async function close() {
    if (closed) throw Error('RENDER_CLOSED');
    closed = true;
    return {
      frames,
      logicalRetired: true,
      fault: null,
      format: 'canvas2d',
      backend,
      gpuStatus,
      gpuReason,
      canvasReplaced,
    };
  }

  return {draw, close, canvas, backend, gpuStatus, gpuReason, canvasReplaced};
}
