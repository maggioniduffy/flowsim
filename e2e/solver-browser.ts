import { createState, type Grid, type State } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { GpuSolver } from "../src/gpu/solver";
import { initGpu } from "../src/gpu/device";
import type { SolverOptions } from "../src/core/scenario";
import { basinCase } from "../verification/basins";
import { buildDemo } from "../src/demo/demo-scenario";
import { simulate } from "../src/results/simulate";
import { TIME_OF_MAX_MIN_DEPTH } from "../src/ui/viewer/quantities";

/** Replay the CPU's step limits on the GPU so both simulations take identical steps. */
export async function runDemoTimeOfMaxComparison() {
  const acquired = await initGpu();
  if (!acquired.ok) return { skipReason: `${acquired.reason}: ${String(acquired.detail)}`, count: 0, tiedCells: 0, laterTiesUsed: 0, maxDelta: 0 };
  const cpuStableDt = ReferenceSolver.prototype.stableDt;
  const cpuStep = ReferenceSolver.prototype.step;
  const gpuStableDt = GpuSolver.prototype.stableDt;
  const limits: number[] = [];
  let step = 0;
  try {
    const built = await buildDemo();
    // Cell 89 had 212 tied steps on an exact plateau. Keep every maximizing
    // time in Float64 so neither rounded depths nor gaps introduce false ties.
    const maxima = built.state.h.slice();
    const peakTimes = Array.from(maxima, () => [0]);
    ReferenceSolver.prototype.step = function (dt) {
      cpuStep.call(this, dt);
      const { h } = this.state();
      for (let i = 0; i < h.length; i++) {
        if (h[i] > maxima[i]) {
          maxima[i] = h[i];
          peakTimes[i].length = 0;
        }
        if (h[i] === maxima[i]) peakTimes[i].push(this.time);
      }
    };
    ReferenceSolver.prototype.stableDt = function (maxDt) {
      const dt = cpuStableDt.call(this, maxDt);
      limits.push(dt);
      return dt;
    };
    const cpu = await simulate(built, { backend: 'cpu', snapshotIntervalS: 60 });
    GpuSolver.prototype.stableDt = async function () {
      if (step >= limits.length) throw new Error('GPU requested more steps than CPU');
      return limits[step++];
    };
    const gpu = await simulate(built, { backend: 'gpu', device: acquired.device, snapshotIntervalS: 60 });
    if (step !== limits.length) throw new Error('GPU did not replay every CPU step');
    let count = 0, tiedCells = 0, laterTiesUsed = 0, maxDelta = 0;
    const threshold = Math.fround(TIME_OF_MAX_MIN_DEPTH);
    for (let i = 0; i < built.terrain.active.length; i++) {
      if (built.terrain.active[i] && cpu.envelope.maxH[i] >= threshold && gpu.envelope.maxH[i] >= threshold) {
        count++;
        const gpuTime = gpu.envelope.tMaxH[i];
        let cpuTime = cpu.envelope.tMaxH[i];
        const times = peakTimes[i];
        if (times.length > 1) {
          tiedCells++;
          cpuTime = times.reduce((nearest, time) =>
            Math.abs(time - gpuTime) < Math.abs(nearest - gpuTime) ? time : nearest);
          if (cpuTime !== times[0]) laterTiesUsed++;
        }
        maxDelta = Math.max(maxDelta, Math.abs(cpuTime - gpuTime));
      }
    }
    return { count, tiedCells, laterTiesUsed, maxDelta, skipReason: undefined };
  } finally {
    ReferenceSolver.prototype.stableDt = cpuStableDt;
    ReferenceSolver.prototype.step = cpuStep;
    GpuSolver.prototype.stableDt = gpuStableDt;
    acquired.device.destroy();
  }
}

export async function runLakeRegression() {
  const acquired = await initGpu();
  if (!acquired.ok) throw new Error(`WebGPU unavailable: ${acquired.reason}`);
  const lake = basinCase("lake", true);
  const gpu = await GpuSolver.create(acquired.device, lake.grid, lake.initial, { order: 2 });
  try {
    for (let i = 0; i < 5000; i++) await gpu.step(0.025);
    const state = await gpu.readState();
    let discharge = 0, surfaceError = 0;
    for (let i = 0; i < state.h.length; i++) {
      discharge = Math.max(discharge, Math.hypot(state.hu[i], state.hv[i]));
      if (lake.initial.h[i] > 0) surfaceError = Math.max(surfaceError, Math.abs(state.h[i] + state.z[i] - 1));
    }
    return { discharge, surfaceError };
  } finally {
    gpu.destroy();
    acquired.device.destroy();
  }
}

export async function runElevatedRainRegression() {
  const acquired = await initGpu();
  if (!acquired.ok) throw new Error(`WebGPU unavailable: ${acquired.reason}`);
  const grid = { nx: 8, ny: 4, dx: 1, dy: 1 };
  const initial = createState(grid);
  initial.z.fill(100);
  initial.h.fill(0.01);
  const options: SolverOptions = {
    order: 2,
    rain: { series: [{ time: 0, value: 1e-5 }], factors: Float64Array.from(initial.h, (_, i) => i % 2 ? 1.5 : 0.5) },
  };
  const cpu = new ReferenceSolver(grid, initial, options);
  const gpu = await GpuSolver.create(acquired.device, grid, initial, options);
  try {
    for (let i = 0; i < 200; i++) { cpu.step(0.025); await gpu.step(0.025); }
    const expected = cpu.state();
    const actual = await gpu.readState();
    return {
      cpuDischarge: Math.max(...expected.hu.map(Math.abs)),
      gpuDischarge: Math.max(...actual.hu.map(Math.abs)),
    };
  } finally { gpu.destroy(); acquired.device.destroy(); }
}

const grid: Grid = { nx: 37, ny: 19, dx: 1.3, dy: 0.8 };
const steps = [0.01, 0.014, 0.012, 0.009, 0.015, 0.01, 0.013, 0.011];
type Scenario = {
  name: string;
  initial: (s: State, x: number, y: number, i: number) => void;
  options?: SolverOptions;
};
const scenarios: Scenario[] = [
  {
    name: "segmented outflow",
    initial: (s, _x, _y, i) => {
      s.h[i] = 0.1;
      s.hu[i] = 0.02;
    },
    options: {
      boundaries: { right: { type: "outflow", start: 3, end: 9 } },
    },
  },
  {
    name: "normalDepth",
    initial: (s, _x, _y, i) => { s.h[i] = 0.1; },
    options: {
      manning: Float64Array.from({ length: grid.nx * grid.ny }, (_, i) =>
        i % grid.nx === 0 ? 0.035 : 0.07),
      boundaries: { left: { type: "normalDepth", start: 2, end: 8, slope: 0.001 } },
    },
  },
  {
    name: "criticalDepth",
    initial: (s, _x, _y, i) => { s.h[i] = 0.1; },
    options: {
      boundaries: { top: { type: "criticalDepth", start: 5, end: 11 } },
    },
  },
  {
    name: "smooth moving water over nonflat bed",
    initial: (s, x, y, i) => {
      s.z[i] = 0.08 * Math.sin(x * 0.19) * Math.cos(y * 0.23);
      s.h[i] = 1.2 + 0.12 * Math.sin(x * 0.17) * Math.cos(y * 0.21) - s.z[i];
      s.hu[i] = s.h[i] * (0.15 + 0.03 * Math.cos(y * 0.2));
      s.hv[i] = s.h[i] * (0.06 + 0.02 * Math.sin(x * 0.2));
    },
  },
  {
    name: "lake with shoreline",
    initial: (s, x, y, i) => {
      s.z[i] = 0.2 + 0.055 * x + 0.012 * y;
      s.h[i] = Math.max(0, 1.4 - s.z[i]);
    },
  },
  {
    name: "x dam break",
    initial: (s, x, _y, i) => {
      s.h[i] = x < 18 ? 2 : 0;
    },
  },
  {
    name: "y dam break",
    initial: (s, _x, y, i) => {
      s.h[i] = y < 9 ? 1.8 : 0.3;
    },
  },
  {
    name: "rain",
    initial: (s, _x, _y, i) => {
      s.h[i] = 0.3;
    },
    options: {
      rain: {
        series: [
          { time: 0, value: 0.012 },
          { time: 0.05, value: 0.003 },
        ],
        factors: Float64Array.from(
          { length: grid.nx * grid.ny },
          (_, i) => 0.4 + (i % 7) * 0.1,
        ),
      },
    },
  },
  {
    name: "friction",
    initial: (s, x, y, i) => {
      s.h[i] = 1 + x * 0.002;
      s.hu[i] = i === grid.nx * grid.ny - 1 ? 3 : 0.5;
      s.hv[i] = -0.2 + y * 0.001;
    },
    options: { manning: 0.08 },
  },
  {
    name: "segmented inflow, outflow and walls",
    initial: (s, _x, _y, i) => {
      s.h[i] = 0.6;
    },
    options: {
      boundaries: {
        left: {
          type: "inflow",
          start: 3,
          end: 13,
          hydrograph: [
            { time: 0, value: 0.8 },
            { time: 0.05, value: 0.4 },
          ],
        },
        right: { type: "outflow" },
        top: { type: "wall" },
        bottom: { type: "wall" },
      },
    },
  },
];

export async function runSolverComparison() {
  const acquired = await initGpu();
  if (!acquired.ok)
    return {
      skipReason: `${acquired.reason}: ${String(acquired.detail)}`,
      scenarios: [],
    };
  const results = [];
  let orderDifference: { cpu: number; gpu: number } | undefined;
  let wetDry:
    | {
        before: number;
        cpu: number;
        gpu: number;
        cpuMin: number;
        gpuMin: number;
      }
    | undefined;
  let advance: { time: number; volume: number; minDepth: number } | undefined;
  try {
    for (const scenario of scenarios) {
      const initial = createState(grid);
      for (let y = 0; y < grid.ny; y++)
        for (let x = 0; x < grid.nx; x++) {
          const i = y * grid.nx + x;
          scenario.initial(initial, x, y, i);
        }
      const copy = (): State => ({
        z: initial.z.slice(),
        h: initial.h.slice(),
        hu: initial.hu.slice(),
        hv: initial.hv.slice(),
      });
      const selectedSteps: number[] = [];
      let firstCpu: State | undefined;
      let firstGpu: State | undefined;
      for (const order of [1, 2] as const) {
        const options: SolverOptions = { ...scenario.options, order };
        const cpu = new ReferenceSolver(grid, copy(), options);
        const gpu = await GpuSolver.create(
          acquired.device,
          grid,
          copy(),
          options,
        );
        try {
          const initialCpuDt = cpu.stableDt(10);
          const initialGpuDt = await gpu.stableDt(10);
          for (let index = 0; index < steps.length; index++) {
            const eventCap = cpu.time < 0.05 ? 0.05 - cpu.time : Infinity;
            const dt =
              order === 1
                ? cpu.stableDt(Math.min(steps[index], eventCap))
                : selectedSteps[index];
            if (order === 1) selectedSteps.push(dt);
            cpu.step(dt);
            await gpu.step(dt);
          }
          const cpuDt = cpu.stableDt(10);
          const gpuDt = await gpu.stableDt(10);
          const reference = cpu.state();
          const actual = await gpu.readState();
          if (order === 1) {
            firstCpu = reference;
            firstGpu = actual;
          } else if (scenario.name === "smooth moving water over nonflat bed") {
            orderDifference = {
              cpu: Math.max(
                ...reference.h.map((v, i) => Math.abs(v - firstCpu!.h[i])),
              ),
              gpu: Math.max(
                ...actual.h.map((v, i) => Math.abs(v - firstGpu!.h[i])),
              ),
            };
          }
          const errors = Object.fromEntries(
            (["h", "hu", "hv"] as const).map((field) => {
              let max = 0,
                difference = 0,
                magnitude = 0;
              for (let i = 0; i < reference[field].length; i++) {
                const d = Math.abs(actual[field][i] - reference[field][i]);
                if (!Number.isFinite(d))
                  throw new Error(
                    `${scenario.name}: nonfinite ${field} at ${i}`,
                  );
                max = Math.max(max, d);
                difference += d;
                magnitude += Math.abs(reference[field][i]);
              }
              // Relative error is undefined for near-zero reference momentum.
              return [
                field,
                {
                  max,
                  relativeL1: magnitude > 1e-12 ? difference / magnitude : null,
                  meanAbsolute: difference / reference[field].length,
                },
              ];
            }),
          );
          results.push({
            name: `${scenario.name} (order ${order})`,
            minGpuDepth: Math.min(...actual.h),
            errors,
            cpuDt,
            gpuDt,
            initialCpuDt,
            initialGpuDt,
          });
        } finally {
          gpu.destroy();
        }
      }
    }
    const wetDryGrid: Grid = { nx: 6, ny: 6, dx: 1, dy: 1 };
    const wetDryState = createState(wetDryGrid);
    let seed = 3;
    const random = () =>
      (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < wetDryState.h.length; i++) {
      const h = random() < 0.5 ? 0 : random() ** 3;
      wetDryState.h[i] = h;
      wetDryState.hu[i] = h * (random() * 2 - 1) * 20;
      wetDryState.hv[i] = h * (random() * 2 - 1) * 20;
    }
    const wetDryCopy = (): State => ({
      z: wetDryState.z.slice(),
      h: wetDryState.h.slice(),
      hu: wetDryState.hu.slice(),
      hv: wetDryState.hv.slice(),
    });
    const wetDryCpu = new ReferenceSolver(wetDryGrid, wetDryCopy(), {
      order: 2,
    });
    const wetDryGpu = await GpuSolver.create(
      acquired.device,
      wetDryGrid,
      wetDryCopy(),
      { order: 2 },
    );
    try {
      const dt = wetDryCpu.stableDt(10);
      wetDryCpu.step(dt);
      await wetDryGpu.step(dt);
      const cpu = wetDryCpu.state().h;
      const gpu = (await wetDryGpu.readState()).h;
      wetDry = {
        before: wetDryState.h.reduce((a, b) => a + b, 0),
        cpu: cpu.reduce((a, b) => a + b, 0),
        gpu: gpu.reduce((a, b) => a + b, 0),
        cpuMin: Math.min(...cpu),
        gpuMin: Math.min(...gpu),
      };
    } finally {
      wetDryGpu.destroy();
    }
    const forced = await GpuSolver.create(
      acquired.device,
      grid,
      createState(grid),
      {
        boundaries: {
          left: {
            type: "inflow",
            start: 3,
            end: 13,
            hydrograph: [
              { time: 0, value: 0.8 },
              { time: 0.05, value: 0.4 },
            ],
          },
        },
      },
    );
    try {
      await forced.advance(0.1);
      const state = await forced.readState();
      advance = {
        time: forced.time,
        volume: state.h.reduce((a, b) => a + b, 0) * grid.dx * grid.dy,
        minDepth: Math.min(...state.h),
      };
    } finally {
      forced.destroy();
    }
  } finally {
    acquired.device.destroy();
  }
  return { scenarios: results, advance, orderDifference, wetDry };
}

export async function runDatumRegressions() {
  const acquired = await initGpu();
  if (!acquired.ok) return { skipReason: `${acquired.reason}: ${String(acquired.detail)}`, lakes: [], comparisons: [] };
  const small: Grid = { nx: 16, ny: 8, dx: 1, dy: 1 };
  const lakes: { name: string; order: number; discharge: number; depthError: number; bedError: number }[] = [];
  const comparisons: { order: number; h: number; hu: number; hv: number; relativeL1: number }[] = [];
  try {
    for (const kind of ["lake1000", "lake3500", "valley"] as const) {
      const initial = createState(small);
      // Synthetic test offsets and relief, not site data (sin verificar).
      const datum = kind === "lake3500" ? 3500 : 1000;
      for (let row = 0; row < small.ny; row++) for (let col = 0; col < small.nx; col++) {
        const i = row * small.nx + col;
        const x = col + 0.5 - small.nx / 2, y = row + 0.5 - small.ny / 2;
        const bed = kind === "valley" ? 200 * (y / 3.5) ** 2 : Math.max(0, 1.5 - 0.2 * Math.hypot(x, y));
        const stage = kind === "valley" ? 20 : 1;
        initial.z[i] = datum + bed;
        initial.h[i] = Math.max(0, stage - bed);
      }
      for (const order of [1, 2] as const) {
        const gpu = await GpuSolver.create(acquired.device, small, initial, { order });
        try {
          for (let i = 0; i < 100; i++) await gpu.step(0.025);
          const actual = await gpu.readState();
          let discharge = 0, depthError = 0, bedError = 0;
          for (let i = 0; i < actual.h.length; i++) {
            discharge = Math.max(discharge, Math.hypot(actual.hu[i], actual.hv[i]));
            depthError = Math.max(depthError, Math.abs(actual.h[i] - initial.h[i]));
            bedError = Math.max(bedError, Math.abs(actual.z[i] - initial.z[i]));
          }
          lakes.push({ name: kind, order, discharge, depthError, bedError });
        } finally { gpu.destroy(); }
      }
    }
    // Existing smooth moving-water scenario on a small grid, shifted by a synthetic 1000 m.
    const initial = createState(small);
    for (let y = 0; y < small.ny; y++) for (let x = 0; x < small.nx; x++) {
      const i = y * small.nx + x;
      scenarios[0].initial(initial, x, y, i);
      initial.z[i] += 1000;
    }
    for (const order of [1, 2] as const) {
      const cpu = new ReferenceSolver(small, initial, { order });
      const gpu = await GpuSolver.create(acquired.device, small, initial, { order });
      try {
        for (const dt of steps) { cpu.step(dt); await gpu.step(dt); }
        const reference = cpu.state(), actual = await gpu.readState();
        const errors = { order, h: 0, hu: 0, hv: 0, relativeL1: 0 };
        let difference = 0, magnitude = 0;
        for (const field of ["h", "hu", "hv"] as const) for (let i = 0; i < reference.h.length; i++) {
          const d = Math.abs(actual[field][i] - reference[field][i]);
          errors[field] = Math.max(errors[field], d);
          if (field === "h") { difference += d; magnitude += Math.abs(reference.h[i]); }
        }
        errors.relativeL1 = difference / magnitude;
        comparisons.push(errors);
      } finally { gpu.destroy(); }
    }
  } finally { acquired.device.destroy(); }
  return { lakes, comparisons, skipReason: undefined };
}

export async function runManningComparison() {
  const acquired = await initGpu();
  if (!acquired.ok) return { skipReason: acquired.reason, comparisons: [] };
  const small: Grid = { nx: 16, ny: 8, dx: 1, dy: 1 };
  const initial = createState(small);
  for (let i = 0; i < initial.h.length; i++) {
    initial.h[i] = 1 + 0.05 * Math.sin(i * 0.1);
    initial.hu[i] = 0.3;
    initial.hv[i] = 0.1;
  }
  const manning = Float64Array.from(initial.h, (_, i) =>
    (i + Math.floor(i / small.nx)) % 2 ? 0.1 : 0.01);
  const comparisons = [];
  try {
    for (const order of [1, 2] as const) {
      const copy = (): State => ({ z: initial.z.slice(), h: initial.h.slice(),
        hu: initial.hu.slice(), hv: initial.hv.slice() });
      const cpu = new ReferenceSolver(small, copy(), { order, manning });
      const gpu = await GpuSolver.create(acquired.device, small, copy(),
        { order, manning });
      try {
        for (const dt of steps) { cpu.step(dt); await gpu.step(dt); }
        const reference = cpu.state(), actual = await gpu.readState();
        const errors = { order, h: 0, hu: 0, hv: 0, relativeL1: 0 };
        let difference = 0, magnitude = 0;
        for (const field of ["h", "hu", "hv"] as const) {
          for (let i = 0; i < reference.h.length; i++) {
            const d = Math.abs(actual[field][i] - reference[field][i]);
            errors[field] = Math.max(errors[field], d);
            if (field === "h") {
              difference += d;
              magnitude += Math.abs(reference.h[i]);
            }
          }
        }
        errors.relativeL1 = difference / magnitude;
        comparisons.push(errors);
      } finally { gpu.destroy(); }
    }
  } finally { acquired.device.destroy(); }
  return { comparisons, skipReason: undefined };
}

export async function runEnvelopeComparison() {
  const acquired = await initGpu();
  if (!acquired.ok) return { skipReason: `${acquired.reason}: ${String(acquired.detail)}`, maxH: 0, maxUnitQ: 0, maxSpeed: 0, tMaxH: 0 };
  const small: Grid = { nx: 8, ny: 6, dx: 1, dy: 1 };
  const initial = createState(small);
  for (let i = 0; i < initial.h.length; i++) {
    initial.h[i] = 0.02 + 0.001 * (i % small.nx);
    initial.hu[i] = 0.001;
  }
  const options: SolverOptions = { rain: { series: [{ time: 0, value: 0.001 }], factors: Float64Array.from(initial.h, (_, i) => 0.5 + (i % 5) * 0.2) } };
  const cpu = new ReferenceSolver(small, structuredClone(initial), options);
  const gpu = await GpuSolver.create(acquired.device, small, initial, options);
  const maxH = initial.h.slice(), maxSpeed = new Float64Array(initial.h.length), maxQ = new Float64Array(initial.h.length), times = new Float64Array(initial.h.length);
  const update = () => {
    const state = cpu.state();
    for (let i = 0; i < maxH.length; i++) {
      const q = Math.hypot(state.hu[i], state.hv[i]);
      if (state.h[i] > maxH[i]) { maxH[i] = state.h[i]; times[i] = cpu.time; }
      maxQ[i] = Math.max(maxQ[i], q);
      maxSpeed[i] = Math.max(maxSpeed[i], state.h[i] > 1e-6 ? q / state.h[i] : 0);
    }
  };
  try {
    update();
    await gpu.enableEnvelope();
    while (cpu.time < 1) {
      const dt = cpu.stableDt(Math.min(0.05, 1 - cpu.time));
      cpu.step(dt); update(); await gpu.step(dt);
    }
    const actual = await gpu.readEnvelope();
    const errors = { maxH: 0, maxUnitQ: 0, maxSpeed: 0, tMaxH: 0 };
    for (let i = 0; i < maxH.length; i++) {
      if (maxH[i] > 0.01) {
        errors.maxH = Math.max(errors.maxH, Math.abs(maxH[i] - actual.maxH[i]));
        errors.maxUnitQ = Math.max(errors.maxUnitQ, Math.abs(maxQ[i] - actual.maxUnitQ[i]));
        errors.maxSpeed = Math.max(errors.maxSpeed, Math.abs(maxSpeed[i] - actual.maxSpeed[i]));
        // Exclude cells whose maximum barely changed: near ties make its time unstable.
        if (maxH[i] - initial.h[i] > 1e-4)
          errors.tMaxH = Math.max(errors.tMaxH, Math.abs(times[i] - actual.tMaxH[i]));
      }
    }
    return { ...errors, skipReason: undefined };
  } finally { gpu.destroy(); acquired.device.destroy(); }
}

export async function runDepthFrameComparison() {
  const acquired = await initGpu();
  if (!acquired.ok) return { skipReason: acquired.reason, maxDelta: 0 };
  let buffers: GPUBuffer[] = [];
  try {
    const built = await buildDemo();
    const result = await simulate(built, { backend: 'gpu', device: acquired.device, snapshotIntervalS: 60, keepGpuDepth: true });
    buffers = result.gpuDepth!.frames;
    const index = buffers.length - 1, bytes = result.frames[index].h.byteLength;
    const read = acquired.device.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const encoder = acquired.device.createCommandEncoder();
      encoder.copyBufferToBuffer(buffers[index], 0, read, 0, bytes);
      acquired.device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const depths = new Float32Array(read.getMappedRange());
      let maxDelta = 0;
      for (let i = 0; i < depths.length; i++) maxDelta = Math.max(maxDelta, Math.abs(depths[i] - result.frames[index].h[i]));
      read.unmap();
      return { skipReason: undefined, maxDelta };
    } finally { read.destroy(); }
  } finally { buffers.forEach(buffer => buffer.destroy()); acquired.device.destroy(); }
}
