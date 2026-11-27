import shader from '../../gpu/depth-overlay.wgsl?raw';
import type { RGB } from './colormap';

type Point = [number, number];
export function cornersToClip(corners: Point[], project: (point: Point) => number[], width: number, height: number): Float32Array {
  return Float32Array.from(corners.flatMap(point => {
    const [x, y] = project(point);
    return [2 * x / width - 1, 1 - 2 * y / height];
  }));
}
export function packDepthUniforms(nx: number, ny: number, max: number, dry: number, stops: RGB[]): ArrayBuffer {
  const raw = new ArrayBuffer(144), u = new Uint32Array(raw), f = new Float32Array(raw);
  u[0] = nx; u[1] = ny; f[2] = max; f[3] = dry;
  stops.forEach((rgb, i) => { f.set([...rgb.map(v => v / 255), 1], 4 + i * 4); });
  return raw;
}

export class GpuDepthOverlay {
  readonly canvas = document.createElement('canvas');
  private context: GPUCanvasContext;
  private pipeline: GPURenderPipeline;
  private mask: GPUBuffer;
  private uniforms: GPUBuffer;
  private disposed = false;
  private probeRequested = false;
  private probeResult: Promise<number> | undefined;
  constructor(private device: GPUDevice, parent: HTMLElement, active: Uint8Array, private onLost: (validationError?: string) => void) {
    this.canvas.className = 'gpu-depth-overlay';
    this.canvas.setAttribute('aria-hidden', 'true');
    const context = this.canvas.getContext('webgpu');
    if (!context) throw new Error('WebGPU canvas unavailable');
    this.context = context;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'premultiplied', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    device.pushErrorScope('validation');
    let module: GPUShaderModule;
    try {
      module = device.createShaderModule({ code: shader });
      this.pipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vertex' },
        fragment: { module, entryPoint: 'fragment', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
    } finally { this.checkValidation(device.popErrorScope()); }
    void module.getCompilationInfo().then(info => {
      const error = info.messages.find(message => message.type === 'error');
      if (error) this.fail(error.message);
    }).catch(error => this.fail(String(error)));
    this.mask = device.createBuffer({ size: active.length * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.mask, 0, Uint32Array.from(active));
    this.uniforms = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    parent.append(this.canvas);
    void device.lost.then(info => {
      console.warn('GPU depth overlay: device lost:', info.reason, info.message);
      if (!this.disposed) this.onLost();
    });
  }
  private fail(message: string): void {
    if (this.disposed) return;
    console.warn('GPU depth overlay validation failed:', message);
    this.onLost(message);
  }
  private checkValidation(result: Promise<GPUError | null>): void {
    void result.then(error => { if (error) this.fail(error.message); }).catch(error => this.fail(String(error)));
  }
  draw(frame: GPUBuffer, corners: Point[], project: (p: Point) => number[], nx: number, ny: number,
    max: number, dry: number, stops: RGB[]): void {
    const width = this.canvas.parentElement?.clientWidth ?? 0, height = this.canvas.parentElement?.clientHeight ?? 0;
    if (!width || !height || this.disposed) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    const raw = packDepthUniforms(nx, ny, max, dry, stops), f = new Float32Array(raw);
    const clip = cornersToClip(corners, project, width, height);
    for (let i = 0; i < 4; i++) f.set(clip.subarray(i * 2, i * 2 + 2), 20 + i * 4);
    this.device.queue.writeBuffer(this.uniforms, 0, raw);
    this.device.pushErrorScope('validation');
    let group: GPUBindGroup;
    try {
      group = this.device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: frame } }, { binding: 1, resource: { buffer: this.mask } },
        { binding: 2, resource: { buffer: this.uniforms } },
      ] });
    } finally { this.checkValidation(this.device.popErrorScope()); }
    this.device.pushErrorScope('validation');
    try {
      const encoder = this.device.createCommandEncoder();
      const texture = this.context.getCurrentTexture();
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(this.pipeline); pass.setBindGroup(0, group); pass.draw(6); pass.end();
      if (this.probeRequested) {
        const stride = Math.ceil(w * 4 / 256) * 256;
        const read = this.device.createBuffer({ size: stride * h, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        encoder.copyTextureToBuffer({ texture }, { buffer: read, bytesPerRow: stride }, { width: w, height: h });
        this.probeResult = Promise.resolve().then(async () => {
          try {
            await read.mapAsync(GPUMapMode.READ);
            const pixels = new Uint8Array(read.getMappedRange());
            let count = 0;
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (pixels[y * stride + x * 4 + 3]) count++;
            read.unmap(); return count;
          } finally { read.destroy(); }
        });
      }
      this.device.queue.submit([encoder.finish()]);
    } finally { this.checkValidation(this.device.popErrorScope()); }
    this.canvas.style.display = '';
    (this.canvas as HTMLCanvasElement & { probeDepth: () => Promise<number> }).probeDepth = () => {
      this.probeRequested = true;
      try { this.draw(frame, corners, project, nx, ny, max, dry, stops); return this.probeResult!; }
      finally { this.probeRequested = false; }
    };
  }
  hide(): void { this.canvas.style.display = 'none'; }
  destroy(): void { this.disposed = true; this.mask.destroy(); this.uniforms.destroy(); this.context.unconfigure(); this.canvas.remove(); }
}
