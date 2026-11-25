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
