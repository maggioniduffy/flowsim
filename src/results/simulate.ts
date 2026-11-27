import type { State } from "../core/grid";
import { clipToForcing, normalizeOptions } from "../core/scenario";
import { ReferenceSolver } from "../cpu/reference-solver";
import { GpuSolver } from "../gpu/solver";
import type { BuiltScenario } from "../scenario/build";

export interface Frame { h: Float32Array; hu: Float32Array; hv: Float32Array }
export interface RunResult {
  backend: "cpu" | "gpu"; times: number[]; frames: Frame[];
  gpuDepth?: { device: GPUDevice; frames: GPUBuffer[] };
  envelope: { maxH: Float32Array; maxSpeed: Float32Array; maxUnitQ: Float32Array; tMaxH: Float32Array };
  steps: number; snapshotIntervalS: number; intervalGrown: boolean;
}
export interface SimulateOptions {
  backend: "cpu" | "gpu"; device?: GPUDevice; until?: number; snapshotIntervalS: number;
  keepGpuDepth?: boolean; maxFrameBytes?: number; onProgress?: (time: number, until: number) => void; signal?: AbortSignal;
}
export async function simulate(built: BuiltScenario, opts: SimulateOptions): Promise<RunResult> {
  const until = opts.until ?? built.outputTimes[built.outputTimes.length - 1];
  const interval = opts.snapshotIntervalS, budget = opts.maxFrameBytes ?? 256 * 1024 * 1024;
  if (!Number.isFinite(until) || until < 0 || !Number.isFinite(interval) || interval <= 0 || !Number.isFinite(budget) || budget < 0) throw new RangeError("Invalid simulation duration, interval or frame budget");
  const capacity = Math.floor(budget / (built.grid.nx * built.grid.ny * (opts.backend === "gpu" && opts.keepGpuDepth ? 16 : 12)));
  if (capacity < (until === 0 ? 1 : 2)) throw new RangeError("Frame budget cannot hold endpoints");
  // ceil(until / interval) + 1 frames, with the final endpoint included once.
  const multiplier = until === 0 ? 1 : Math.max(1, Math.ceil((until / (capacity - 1)) / interval));
  const effective = interval * multiplier;
  const times = [0];
  for (let k = 1; k < capacity - 1 && k * effective < until * (1 - 1e-9); k++) times.push(k * effective);
  if (until > 0) times.push(until);
  const state: State = { z: built.state.z.slice(), h: built.state.h.slice(), hu: built.state.hu.slice(), hv: built.state.hv.slice() };
  const normalized = normalizeOptions(built.grid, state, built.options);
  const cpuEnvelope = opts.backend === "cpu" ? (() => {
    const n = state.h.length;
    const envelope = { maxH: new Float32Array(n), maxSpeed: new Float32Array(n),
      maxUnitQ: new Float32Array(n), tMaxH: new Float32Array(n) };
    // Compare in full precision so rounding the exported arrays cannot move a maximum.
    const maxima = new Float64Array(n); maxima.fill(-Infinity);
    const speedMax = new Float64Array(n), qMax = new Float64Array(n);
    const update = (s: State, time: number) => {
      for (let i = 0; i < n; i++) {
        const q = Math.hypot(s.hu[i], s.hv[i]);
        if (s.h[i] > maxima[i]) { maxima[i] = s.h[i]; envelope.maxH[i] = s.h[i]; envelope.tMaxH[i] = time; }
        speedMax[i] = Math.max(speedMax[i], s.h[i] > normalized.dryThreshold ? q / s.h[i] : 0);
        qMax[i] = Math.max(qMax[i], q);
        envelope.maxSpeed[i] = speedMax[i]; envelope.maxUnitQ[i] = qMax[i];
      }
    };
    return { envelope, update };
  })() : undefined;
  const checkAbort = () => { if (opts.signal?.aborted) throw new DOMException("aborted", "AbortError"); };
  checkAbort();
  if (opts.backend === "gpu" && !opts.device) throw new Error("GPU device required");
  const solver = opts.backend === "cpu" ? new ReferenceSolver(built.grid, state, built.options) : await GpuSolver.create(opts.device!, built.grid, state, built.options);
  const frames: Frame[] = [];
  const gpuFrames: GPUBuffer[] = [];
  let completed = false;
  let current = state, time = 0, steps = 0, lastYield = performance.now();
  const save = async () => {
    if (solver instanceof GpuSolver && opts.keepGpuDepth) {
      const buffer = opts.device!.createBuffer({ size: built.grid.nx * built.grid.ny * 4,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
      gpuFrames.push(buffer);
      await solver.copyDepthTo(buffer);
      // Initial CPU values must match the solver's f32 representation as well.
    }
    frames.push({ h: Float32Array.from(current.h), hu: Float32Array.from(current.hu), hv: Float32Array.from(current.hv) });
  };
  try {
    checkAbort();
    if (solver instanceof GpuSolver) await solver.enableEnvelope();
    else cpuEnvelope?.update(current, 0);
    await save(); opts.onProgress?.(0, until);
    for (const target of times.slice(1)) {
      while (time < target) {
        checkAbort();
        const dt = clipToForcing(normalized, time, await solver.stableDt(target - time));
        if (!(dt > 0) || time + dt === time) throw new Error("Time step did not advance");
        await solver.step(dt); time += dt; steps++;
        if (solver instanceof ReferenceSolver) { current = solver.state(); cpuEnvelope?.update(current, time); }
        opts.onProgress?.(time, until);
        if (performance.now() - lastYield >= 50) { await new Promise((r) => setTimeout(r, 0)); lastYield = performance.now(); }
      }
      if (solver instanceof GpuSolver) current = await solver.readState();
      await save();
    }
    checkAbort();
    const envelope = solver instanceof GpuSolver ? await solver.readEnvelope() : cpuEnvelope?.envelope;
    if (!envelope) throw new Error("CPU envelope unavailable");
    completed = true;
    return { backend: opts.backend, times, frames, envelope, steps, snapshotIntervalS: effective, intervalGrown: multiplier > 1,
      ...(gpuFrames.length ? { gpuDepth: { device: opts.device!, frames: gpuFrames } } : {}) };
  } finally {
    if (!completed) for (const buffer of gpuFrames) buffer.destroy();
    if (solver instanceof GpuSolver) solver.destroy();
  }
}
