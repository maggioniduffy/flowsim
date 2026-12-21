import type { Grid, State } from "../core/grid";
import {
  adaptiveDt,
  clipToForcing,
  normalizeOptions,
  manningAt,
  valueAt,
  type Edge,
  type NormalizedOptions,
  type SolverOptions,
} from "../core/scenario";
import stepShader from "./solver.wgsl?raw";
import reduceShader from "./reduce.wgsl?raw";
import secondShader from "./second-order.wgsl?raw";
import commonShader from "./common.wgsl?raw";
import envelopeShader from "./envelope.wgsl?raw";
import depthCopyShader from "./depth-copy.wgsl?raw";

const boundaryCodes = {
  wall: 0, outflow: 1, inflow: 2, normalDepth: 3, criticalDepth: 4,
};

/** Float32 first-order finite-volume implementation. Calls are serialized in submission order. */
export class GpuSolver {
  private depthCopyPipeline: GPUComputePipeline | undefined;
  private current = 0;
  private elapsed = 0;
  private destroyed = false;
  private failure: Error | undefined;
  private pending: Promise<unknown> = Promise.resolve();
  private envelope: { buffer: GPUBuffer; params: GPUBuffer; update: GPUComputePipeline } | undefined;
  private constructor(
    private readonly device: GPUDevice,
    private readonly grid: Grid,
    private readonly options: NormalizedOptions,
    private readonly states: GPUBuffer[],
    private readonly auxiliary: GPUBuffer,
    private readonly params: GPUBuffer,
    private readonly stepPipeline: GPUComputePipeline,
    private readonly reducePipeline: GPUComputePipeline,
    private readonly secondPipelines: GPUComputePipeline[] | undefined,
    private readonly draining: GPUBuffer | undefined,
    private readonly bed: Float64Array,
  ) {
    void device.lost.then((info) => {
      if (!this.destroyed)
        this.failure = new Error(
          `GPU device lost: ${info.message || info.reason}`,
        );
    });
  }
  get time(): number {
    return this.elapsed;
  }
  static async create(
    device: GPUDevice,
    grid: Grid,
    state: State,
    options: SolverOptions = {},
  ): Promise<GpuSolver> {
    const normalized = normalizeOptions(grid, state, options);
    const bytes = grid.nx * grid.ny * 16;
    if (
      bytes > device.limits.maxStorageBufferBindingSize ||
      bytes > device.limits.maxBufferSize ||
      Math.ceil((grid.nx * grid.ny) / 64) >
        device.limits.maxComputeWorkgroupsPerDimension
    )
      throw new RangeError("Grid exceeds GPU buffer or dispatch limits");
    const buffers: GPUBuffer[] = [];
    const buffer = (size: number, usage: GPUBufferUsageFlags) => {
      const b = device.createBuffer({ size, usage });
      buffers.push(b);
      return b;
    };
    device.pushErrorScope("validation");
    let scopeOpen = true;
    try {
      const states = [
        buffer(
          bytes,
          GPUBufferUsage.STORAGE |
            GPUBufferUsage.COPY_DST |
            GPUBufferUsage.COPY_SRC,
        ),
        buffer(
          bytes,
          GPUBufferUsage.STORAGE |
            GPUBufferUsage.COPY_DST |
            GPUBufferUsage.COPY_SRC,
        ),
      ];
      if (normalized.order === 2)
        states.push(
          buffer(
            bytes,
            GPUBufferUsage.STORAGE |
              GPUBufferUsage.COPY_DST |
              GPUBufferUsage.COPY_SRC,
          ),
        );
      const draining =
        normalized.order === 2
          ? buffer(grid.nx * grid.ny * 4, GPUBufferUsage.STORAGE)
          : undefined;
      const auxiliary = buffer(
        bytes,
        GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      );
      const params = buffer(
        96,
        GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      );
      const packed = new Float32Array(grid.nx * grid.ny * 4),
        aux = new Float32Array(packed.length);
      let datum = Infinity;
      for (const bed of state.z) datum = Math.min(datum, bed);
      for (let i = 0; i < state.h.length; i++) {
        const shiftedBed = state.z[i] - datum;
        const surface = state.h[i] + state.z[i] - datum;
        const surfaceOffset = normalized.order === 2 && state.h[i] > 0
          ? surface - Math.fround(surface)
          : 0;
        packed.set([state.h[i], state.hu[i], state.hv[i], surfaceOffset], i * 4);
        aux.set(
          [
            shiftedBed,
            manningAt(normalized, i),
            normalized.rain?.factors?.[i] ?? 1,
            normalized.order === 2 ? surface : 0,
          ],
          i * 4,
        );
      }
      device.queue.writeBuffer(states[0], 0, packed);
      device.queue.writeBuffer(auxiliary, 0, aux);
      const stepPipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: {
          module: device.createShaderModule({
            code: commonShader + stepShader,
          }),
          entryPoint: "step",
        },
      });
      const reducePipeline = await device.createComputePipelineAsync({
        layout: "auto",
        compute: {
          module: device.createShaderModule({ code: reduceShader }),
          entryPoint: "main",
        },
      });
      let secondPipelines: GPUComputePipeline[] | undefined;
      if (normalized.order === 2) {
        const module = device.createShaderModule({
          code: commonShader + secondShader,
        });
        secondPipelines = await Promise.all(
          ["friction", "rk1", "rk2", "drain"].map((entryPoint) =>
            device.createComputePipelineAsync({
              layout: "auto",
              compute: { module, entryPoint },
            }),
          ),
        );
      }
      const error = await device.popErrorScope();
      scopeOpen = false;
      if (error) throw new Error(`GPU initialization failed: ${error.message}`);
      return new GpuSolver(
        device,
        { ...grid },
        normalized,
        states,
        auxiliary,
        params,
        stepPipeline,
        reducePipeline,
        secondPipelines,
        draining,
        state.z.slice(),
      );
    } catch (error) {
      if (scopeOpen) await device.popErrorScope();
      for (const b of buffers) b.destroy();
      throw error;
    }
  }
  private serial<T>(action: () => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      if (this.destroyed) throw new Error("GPU solver is destroyed");
      if (this.failure) throw this.failure;
      return action();
    });
    this.pending = result.catch(() => undefined);
    return result;
  }
  private async runStep(dt: number): Promise<void> {
    if (!Number.isFinite(dt) || dt < 0)
      throw new RangeError("Time step must be finite and nonnegative");
    if (clipToForcing(this.options, this.elapsed, dt) < dt)
      throw new RangeError("Time step crosses a forcing change");
    let remaining = dt;
    while (remaining > 0) {
      const part = remaining;
      if (!(part > 0)) throw new Error("Time step cannot advance at this time");
      const raw = new ArrayBuffer(96),
        u = new Uint32Array(raw),
        f = new Float32Array(raw);
      u[0] = this.grid.nx;
      u[1] = this.grid.ny;
      f[2] = this.grid.dx;
      f[3] = this.grid.dy;
      f[4] = part;
      f[5] = this.options.gravity;
      f[6] = this.options.dryThreshold;
      f[7] = this.options.rain
        ? valueAt(this.options.rain.series, this.elapsed)
        : 0;
      const edges: Edge[] = ["left", "right", "bottom", "top"];
      edges.forEach((edge, i) => {
        const b = this.options.boundaries[edge];
        const j = 8 + 4 * i;
        f[j] = boundaryCodes[b.type];
        if (b.type !== "wall") {
          f[j + 1] = b.start ?? 0;
          f[j + 2] = b.end ?? (i < 2 ? this.grid.ny : this.grid.nx);
        }
        if (b.type === "normalDepth") f[j + 3] = b.slope;
        if (b.type === "inflow") {
          f[j + 3] =
            valueAt(b.hydrograph, this.elapsed) /
            ((b.end - b.start) * (i < 2 ? this.grid.dy : this.grid.dx));
        }
      });
      this.device.queue.writeBuffer(this.params, 0, raw);
      const encoder = this.device.createCommandEncoder();
      let next: number;
      if (this.secondPipelines) {
        const original = this.current;
        const work = (original + 1) % 3;
        const stage = (original + 2) % 3;
        const dispatch = (
          pipeline: GPUComputePipeline,
          input: number,
          output: number,
          base?: number,
        ) => {
          const entries: GPUBindGroupEntry[] = [
            { binding: 0, resource: { buffer: this.states[input] } },
            { binding: 2, resource: { buffer: this.auxiliary } },
            { binding: 3, resource: { buffer: this.params } },
          ];
          if (pipeline !== this.secondPipelines![3]) entries.push({ binding: 1, resource: { buffer: this.states[output] } });
          if (pipeline !== this.secondPipelines![0])
            entries.push({ binding: 5, resource: { buffer: this.draining! } });
          if (base !== undefined)
            entries.push({
              binding: 4,
              resource: { buffer: this.states[base] },
            });
          const group = this.device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries,
          });
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
          pass.dispatchWorkgroups(
            Math.ceil((this.grid.nx * this.grid.ny) / 64),
          );
          pass.end();
        };
        dispatch(this.secondPipelines[0], original, work);
        dispatch(this.secondPipelines[3], work, stage);
        dispatch(this.secondPipelines[1], work, stage);
        dispatch(this.secondPipelines[3], stage, original);
        dispatch(this.secondPipelines[2], stage, original, work);
        dispatch(this.secondPipelines[0], original, stage);
        next = stage;
      } else {
        next = 1 - this.current;
        const group = this.device.createBindGroup({
          layout: this.stepPipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.states[this.current] } },
            { binding: 1, resource: { buffer: this.states[next] } },
            { binding: 2, resource: { buffer: this.auxiliary } },
            { binding: 3, resource: { buffer: this.params } },
          ],
        });
        const pass = encoder.beginComputePass();
        pass.setPipeline(this.stepPipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(Math.ceil((this.grid.nx * this.grid.ny) / 64));
        pass.end();
      }
      if (this.envelope) this.dispatchEnvelope(encoder, this.envelope.update, next, this.elapsed + part, this.envelope);
      this.device.queue.submit([encoder.finish()]);
      await this.device.queue.onSubmittedWorkDone();
      if (this.failure) throw this.failure;
      this.current = next;
      this.elapsed += part;
      remaining -= part;
    }
  }
  step(dt: number): Promise<void> {
    return this.serial(() => this.runStep(dt));
  }
  private async maxSpeed(): Promise<number> {
    const temps: GPUBuffer[] = [];
    const make = (size: number, usage: GPUBufferUsageFlags) => {
      const b = this.device.createBuffer({ size, usage });
      temps.push(b);
      return b;
    };
    try {
      let count = this.grid.nx * this.grid.ny,
        input = this.states[this.current],
        mode = 0;
      const encoder = this.device.createCommandEncoder();
      do {
        const groups = Math.ceil(count / 64);
        const output = make(
          groups * 4,
          GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        );
        const param = make(
          16,
          GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        );
        const raw = new ArrayBuffer(16);
        const u = new Uint32Array(raw);
        const f = new Float32Array(raw);
        u[0] = count;
        u[1] = mode;
        f[2] = this.options.gravity;
        f[3] = this.options.dryThreshold;
        this.device.queue.writeBuffer(param, 0, raw);
        const group = this.device.createBindGroup({
          layout: this.reducePipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: input } },
            { binding: 1, resource: { buffer: output } },
            { binding: 2, resource: { buffer: param } },
          ],
        });
        const pass = encoder.beginComputePass();
        pass.setPipeline(this.reducePipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(groups);
        pass.end();
        input = output;
        count = groups;
        mode = 1;
      } while (count > 1);
      const read = make(4, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
      encoder.copyBufferToBuffer(input, 0, read, 0, 4);
      this.device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const speed = new Float32Array(read.getMappedRange())[0];
      read.unmap();
      if (this.failure) throw this.failure;
      return speed;
    } finally {
      for (const b of temps) b.destroy();
    }
  }
  private async computeStableDt(maxDt: number): Promise<number> {
    if (!(maxDt > 0)) throw new RangeError("maxDt must be positive");
    const speed = await this.maxSpeed();
    return adaptiveDt(this.grid, this.options, this.elapsed, speed, maxDt);
  }
  stableDt(maxDt = Infinity): Promise<number> {
    return this.serial(() => this.computeStableDt(maxDt));
  }
  advance(duration: number): Promise<void> {
    return this.serial(async () => {
      if (!Number.isFinite(duration) || duration < 0)
        throw new RangeError("Duration must be finite and nonnegative");
      const end = this.elapsed + duration;
      if (!Number.isFinite(end))
        throw new RangeError("End time must be finite");
      while (this.elapsed < end) {
        const dt = clipToForcing(
          this.options,
          this.elapsed,
          await this.computeStableDt(end - this.elapsed),
        );
        if (!(dt > 0) || this.elapsed + dt === this.elapsed)
          throw new Error("Time step too small to advance");
        await this.runStep(dt);
      }
    });
  }
  private dispatchEnvelope(
    encoder: GPUCommandEncoder, pipeline: GPUComputePipeline, state: number, time: number,
    envelope: { buffer: GPUBuffer; params: GPUBuffer },
  ): void {
    const raw = new ArrayBuffer(16);
    const u = new Uint32Array(raw), f = new Float32Array(raw);
    u[0] = this.grid.nx; u[1] = this.grid.ny;
    f[2] = this.options.dryThreshold;
    // f32 time has approximately 1e-7 relative error, adequate for tMaxH display.
    f[3] = time;
    this.device.queue.writeBuffer(envelope.params, 0, raw);
    const group = this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.states[state] } },
        { binding: 1, resource: { buffer: envelope.buffer } },
        { binding: 2, resource: { buffer: envelope.params } },
      ],
    });
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(this.grid.nx * this.grid.ny / 64));
    pass.end();
  }
  /** Track maxima from the current state and time; call before stepping to include the whole run. */
  enableEnvelope(): Promise<void> {
    return this.serial(async () => {
      if (this.envelope) return;
      const buffer = this.device.createBuffer({ size: this.grid.nx * this.grid.ny * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      let params: GPUBuffer | undefined;
      try {
        params = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const module = this.device.createShaderModule({ code: envelopeShader });
        const [initialize, update] = await Promise.all(["initialize", "update"].map((entryPoint) =>
          this.device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } })));
        const envelope = { buffer, params, update };
        const encoder = this.device.createCommandEncoder();
        this.dispatchEnvelope(encoder, initialize, this.current, this.elapsed, envelope);
        this.device.queue.submit([encoder.finish()]);
        await this.device.queue.onSubmittedWorkDone();
        if (this.failure) throw this.failure;
        this.envelope = envelope;
      } catch (error) {
        buffer.destroy(); params?.destroy(); throw error;
      }
    });
  }
  readEnvelope(): Promise<{ maxH: Float32Array; maxSpeed: Float32Array; maxUnitQ: Float32Array; tMaxH: Float32Array }> {
    return this.serial(async () => {
      if (!this.envelope) throw new Error("GPU envelope is not enabled");
      const n = this.grid.nx * this.grid.ny, bytes = n * 16;
      const read = this.device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      try {
        const encoder = this.device.createCommandEncoder();
        encoder.copyBufferToBuffer(this.envelope.buffer, 0, read, 0, bytes);
        this.device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const packed = new Float32Array(read.getMappedRange());
        const result = { maxH: new Float32Array(n), maxSpeed: new Float32Array(n), maxUnitQ: new Float32Array(n), tMaxH: new Float32Array(n) };
        for (let i = 0; i < n; i++) {
          result.maxH[i] = packed[4 * i]; result.maxSpeed[i] = packed[4 * i + 1];
          result.maxUnitQ[i] = packed[4 * i + 2]; result.tMaxH[i] = packed[4 * i + 3];
        }
        read.unmap();
        if (this.failure) throw this.failure;
        return result;
      } finally { read.destroy(); }
    });
  }
  /** Copy the current depth into a caller-owned storage buffer. */
  copyDepthTo(dst: GPUBuffer): Promise<void> {
    return this.serial(async () => {
      if (dst.size !== this.grid.nx * this.grid.ny * 4) throw new RangeError("Invalid depth buffer size");
      this.depthCopyPipeline ??= await this.device.createComputePipelineAsync({ layout: "auto",
        compute: { module: this.device.createShaderModule({ code: depthCopyShader }), entryPoint: "main" } });
      const group = this.device.createBindGroup({ layout: this.depthCopyPipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: this.states[this.current] } },
        { binding: 1, resource: { buffer: dst } },
      ] });
      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.depthCopyPipeline); pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(this.grid.nx * this.grid.ny / 64)); pass.end();
      this.device.queue.submit([encoder.finish()]);
      await this.device.queue.onSubmittedWorkDone();
      if (this.failure) throw this.failure;
    });
  }
  readState(): Promise<State> {
    return this.serial(async () => {
      const bytes = this.grid.nx * this.grid.ny * 16;
      const read = this.device.createBuffer({
        size: bytes,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      try {
        const encoder = this.device.createCommandEncoder();
        encoder.copyBufferToBuffer(
          this.states[this.current],
          0,
          read,
          0,
          bytes,
        );
        this.device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const packed = new Float32Array(read.getMappedRange());
        const state: State = {
          z: new Float64Array(this.grid.nx * this.grid.ny),
          h: new Float64Array(this.grid.nx * this.grid.ny),
          hu: new Float64Array(this.grid.nx * this.grid.ny),
          hv: new Float64Array(this.grid.nx * this.grid.ny),
        };
        for (let i = 0; i < state.h.length; i++) {
          state.h[i] = packed[4 * i];
          state.hu[i] = packed[4 * i + 1];
          state.hv[i] = packed[4 * i + 2];
        }
        read.unmap();
        state.z.set(this.bed);
        if (this.failure) throw this.failure;
        return state;
      } finally {
        read.destroy();
      }
    });
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    void this.pending.finally(() => {
      for (const b of [...this.states, this.auxiliary, this.params])
        b.destroy();
      this.draining?.destroy();
      this.envelope?.buffer.destroy();
      this.envelope?.params.destroy();
    });
  }
}
