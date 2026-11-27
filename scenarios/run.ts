import type { Grid, State } from "../src/core/grid";
import { clipToForcing, normalizeOptions, type SolverOptions }
  from "../src/core/scenario";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { GpuSolver } from "../src/gpu/solver";

/** Aggregate state at one output time. */
export interface RunSnapshot {
  time: number; volume: number; rainVolume: number;
  maxDepth: number; wetCells: number; minDepth: number; finite: boolean;
}
/** Differences between the reference and GPU states. */
export interface Comparison {
  time: number; maxAbsH: number; maxAbsHu: number; maxAbsHv: number;
  relativeL1H: number;
}
type Input = { grid: Grid; state: State; options: SolverOptions;
  outputTimes: number[] };
type OutputState = { time: number; h: Float64Array; hu: Float64Array;
  hv: Float64Array };
function copy(state: State, time: number): OutputState {
  return { time, h: state.h.slice(), hu: state.hu.slice(),
    hv: state.hv.slice() };
}
function snapshot(input: Input, state: State, time: number): RunSnapshot {
  const { grid, options } = input;
  const series = options.rain?.series ?? [];
  const depth = series.reduce((sum, p, i) => sum + p.value *
    Math.max(0, Math.min(time, series[i + 1]?.time ?? time) - p.time), 0);
  const factors = options.rain?.factors;
  const area = (factors ? factors.reduce((a, b) => a + b, 0) :
    grid.nx * grid.ny) * grid.dx * grid.dy;
  let volume = 0, maxDepth = -Infinity, minDepth = Infinity, wetCells = 0;
  let finite = true;
  for (let i = 0; i < state.h.length; i++) {
    const h = state.h[i];
    volume += h * grid.dx * grid.dy;
    maxDepth = Math.max(maxDepth, h);
    minDepth = Math.min(minDepth, h);
    if (h > 0.01) wetCells++;
    if (![h, state.hu[i], state.hv[i]].every(Number.isFinite)) finite = false;
  }
  return { time, volume, rainVolume: depth * area, maxDepth, minDepth,
    wetCells, finite };
}
/** Run the reference solver and retain the exact steps and output states. */
export function runCpu(input: Input, until = input.outputTimes.at(-1)!) {
  if (!Number.isFinite(until) || until < 0)
    throw new RangeError("until must be finite and nonnegative");
  const times = input.outputTimes.filter((t) => t <= until);
  if (times.at(-1) !== until) times.push(until);
  const initial = { z: input.state.z.slice(), h: input.state.h.slice(),
    hu: input.state.hu.slice(), hv: input.state.hv.slice() };
  const solver = new ReferenceSolver(input.grid, initial, input.options);
  const options = normalizeOptions(input.grid, initial, input.options);
  const snapshots: RunSnapshot[] = [], states: OutputState[] = [];
  const dts: number[] = [];
  for (const target of times) {
    while (solver.time < target) {
      const dt = clipToForcing(options, solver.time,
        solver.stableDt(target - solver.time));
      if (!(dt > 0) || solver.time + dt === solver.time)
        throw new Error("Time step did not advance");
      solver.step(dt);
      dts.push(dt);
    }
    snapshots.push(snapshot(input, solver.state(), target));
    states.push(copy(solver.state(), target));
  }
  return { snapshots, dts, states };
}
/** Replay reference time steps on the GPU. */
export async function runGpu(input: Input, dts: number[], device: GPUDevice,
  outputTimes = input.outputTimes) {
  const solver = await GpuSolver.create(device, input.grid, input.state,
    input.options);
  const snapshots: RunSnapshot[] = [], states: OutputState[] = [];
  let step = 0;
  try {
    for (const target of outputTimes) {
      while (solver.time < target && step < dts.length)
        await solver.step(dts[step++]);
      if (Math.abs(solver.time - target) > 1e-8 * Math.max(1, target))
        throw new Error("GPU steps do not reach output time");
      const state = await solver.readState();
      snapshots.push(snapshot(input, state, target));
      states.push(copy(state, target));
    }
    return { snapshots, states };
  } finally {
    solver.destroy();
  }
}
/** Compare the depth and momentum fields at each output time. */
export function compare(cpu: OutputState[], gpu: OutputState[]): Comparison[] {
  if (cpu.length !== gpu.length) throw new Error("State count mismatch");
  return cpu.map((a, index) => {
    const b = gpu[index];
    if (a.time !== b.time || a.h.length !== b.h.length)
      throw new Error("State shape mismatch");
    let maxAbsH = 0, maxAbsHu = 0, maxAbsHv = 0, diff = 0, total = 0;
    for (let i = 0; i < a.h.length; i++) {
      const dh = Math.abs(a.h[i] - b.h[i]);
      maxAbsH = Math.max(maxAbsH, dh);
      maxAbsHu = Math.max(maxAbsHu, Math.abs(a.hu[i] - b.hu[i]));
      maxAbsHv = Math.max(maxAbsHv, Math.abs(a.hv[i] - b.hv[i]));
      diff += dh;
      total += Math.abs(a.h[i]);
    }
    return { time: a.time, maxAbsH, maxAbsHu, maxAbsHv,
      relativeL1H: total === 0 ? (diff === 0 ? 0 : Infinity) : diff / total };
  });
}

/** Compare stored volumes against the CPU and normalize by cumulative rain. */
export function volumeComparisons(cpu: RunSnapshot[], other: RunSnapshot[]) {
  if (cpu.length !== other.length) throw new Error("Snapshot count mismatch");
  return cpu.map((reference, i) => {
    if (reference.time !== other[i].time) throw new Error("Snapshot time mismatch");
    const deltaVolume = other[i].volume - reference.volume;
    return { time: reference.time, volume: other[i].volume, deltaVolume,
      relativeToRain: reference.rainVolume === 0 ? null :
        deltaVolume / reference.rainVolume };
  });
}

/** Summarize closed-basin storage relative to cumulative rainfall. */
export function closedBasinReport(cpu: RunSnapshot[], gpu: RunSnapshot[] | null) {
  const balances = (snapshots: RunSnapshot[]) => snapshots.map((s) => {
    const residual = s.volume - s.rainVolume;
    return { time: s.time, volume: s.volume, rainVolume: s.rainVolume,
      residual, relativeToRain: s.rainVolume === 0 ? null : residual / s.rainVolume };
  });
  const cpuBalances = balances(cpu);
  const comparisons = gpu ? volumeComparisons(cpu, gpu) : null;
  return { cpu: cpuBalances, gpu: gpu && comparisons ? balances(gpu).map((s, i) =>
    ({ ...s, deltaVolume: comparisons[i].deltaVolume })) : null };
}

/** Build a rain-free restart while preserving the original terrain. */
export function outflowProbeInput(input: Input, restart: OutputState, closed: boolean): Input {
  return { ...input, state: { z: input.state.z, h: restart.h.slice(),
    hu: restart.hu.slice(), hv: restart.hv.slice() }, options: { ...input.options,
    rain: input.options.rain && { ...input.options.rain,
      series: input.options.rain.series.map((p) => ({ ...p, value: 0 })) },
    boundaries: closed ? {} : input.options.boundaries } };
}

/** Generate or replay the open CPU steps, sampling after 0, 1, 10 and 100 steps. */
export function runOutflowProbeCpu(input: Input, replay?: number[]) {
  const initial = { z: input.state.z.slice(), h: input.state.h.slice(),
    hu: input.state.hu.slice(), hv: input.state.hv.slice() };
  const solver = new ReferenceSolver(input.grid, initial, input.options);
  const options = normalizeOptions(input.grid, initial, input.options);
  const snapshots: RunSnapshot[] = [], dts: number[] = [];
  for (let step = 0; step <= 100; step++) {
    if ([0, 1, 10, 100].includes(step))
      snapshots.push(snapshot(input, solver.state(), solver.time));
    if (step === 100) break;
    const dt = replay ? replay[step] : clipToForcing(options, solver.time, solver.stableDt(Infinity));
    if (!(dt > 0) || !Number.isFinite(dt) || solver.time + dt === solver.time)
      throw new Error("Time step did not advance");
    solver.step(dt);
    dts.push(dt);
  }
  return { snapshots, dts };
}

/** Compare open and closed storage on the shared probe timeline. */
export function outflowProbeReport(cpuOpen: RunSnapshot[], cpuClosed: RunSnapshot[],
  gpuOpen: RunSnapshot[] | null, gpuClosed: RunSnapshot[] | null) {
  const steps = [0, 1, 10, 100];
  for (const snapshots of [cpuClosed, gpuOpen, gpuClosed]) {
    if (snapshots && (snapshots.length !== cpuOpen.length ||
      snapshots.some((s, i) => s.time !== cpuOpen[i].time)))
      throw new Error("Snapshot timeline mismatch");
  }
  return cpuOpen.map((open, i) => {
    const cpuOutflow = cpuClosed[i].volume - open.volume;
    const gpuOutflow = gpuOpen && gpuClosed ? gpuClosed[i].volume - gpuOpen[i].volume : null;
    const outflowDifference = gpuOutflow === null ? null : gpuOutflow - cpuOutflow;
    return { steps: steps[i], time: open.time, cpuOutflow, gpuOutflow,
      outflowDifference, relativeDifference: outflowDifference === null || cpuOutflow === 0 ?
        null : outflowDifference / cpuOutflow,
      gpuClosedResidual: gpuClosed ? gpuClosed[i].volume - gpuClosed[0].volume : null };
  });
}

/** Restart at the first output at or after storm end and perturb wet depths. */
export function sensitivityEnsemble(input: Input, baseline: OutputState[],
  stormEnd: number, epsilons = [1e-7, 1e-6, 1e-5]) {
  const start = baseline.findIndex((s) => s.time >= stormEnd);
  if (start < 0) return [];
  const restart = baseline[start];
  const baselineSnapshots = baseline.map((s) => snapshot(input,
    { z: input.state.z, h: s.h, hu: s.hu, hv: s.hv }, s.time));
  return epsilons.map((epsilon) => {
    const state = { z: input.state.z.slice(), h: restart.h.slice(),
      hu: restart.hu.slice(), hv: restart.hv.slice() };
    let wetCells = 0;
    for (let i = 0; i < state.h.length; i++)
      if (state.h[i] > 0) { state.h[i] += epsilon; wetCells++; }
    const addedVolume = epsilon * wetCells * input.grid.dx * input.grid.dy;
    const solver = new ReferenceSolver(input.grid, state,
      { ...input.options, rain: undefined });
    solver.time = restart.time;
    const states: OutputState[] = [];
    const snapshots = baselineSnapshots.slice(0, start);
    snapshots.push(snapshot(input, state, restart.time));
    for (const target of baseline.slice(start + 1)) {
      solver.advance(target.time - solver.time);
      states.push(copy(state, target.time));
      snapshots.push(snapshot(input, state, target.time));
    }
    return { epsilon, restartTime: restart.time, addedVolume,
      volumes: volumeComparisons(baselineSnapshots, snapshots),
      comparisons: compare(baseline.slice(start + 1), states) };
  });
}
