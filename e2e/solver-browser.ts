import { createState, type Grid, type State } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { GpuSolver } from "../src/gpu/solver";
import shader from "../src/gpu/solver.wgsl?raw";
import { initGpu } from "../src/gpu/device";
import type { SolverOptions } from "../src/core/scenario";

const grid: Grid = { nx: 37, ny: 19, dx: 1.3, dy: 0.8 };
const steps = [0.01, 0.014, 0.012, 0.009, 0.015, 0.01, 0.013, 0.011];
type Scenario = {
  name: string;
  initial: (s: State, x: number, y: number, i: number) => void;
  options?: SolverOptions;
};
const scenarios: Scenario[] = [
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
  const info = await acquired.device
    .createShaderModule({ code: shader })
    .getCompilationInfo();
  const errors = info.messages.filter((message) => message.type === "error");
  if (errors.length)
    throw new Error(
      errors
        .map(
          (message) =>
            `${message.lineNum}:${message.linePos} ${message.message}`,
        )
        .join("\n"),
    );
  const results = [];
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
      const cpu = new ReferenceSolver(grid, copy(), scenario.options);
      const gpu = await GpuSolver.create(
        acquired.device,
        grid,
        copy(),
        scenario.options,
      );
      try {
        const initialCpuDt = cpu.stableDt(10);
        const initialGpuDt = await gpu.stableDt(10);
        for (const cap of steps) {
          const eventCap = cpu.time < 0.05 ? 0.05 - cpu.time : Infinity;
          const dt = cpu.stableDt(Math.min(cap, eventCap));
          cpu.step(dt);
          await gpu.step(dt);
        }
        const cpuDt = cpu.stableDt(10);
        const gpuDt = await gpu.stableDt(10);
        const reference = cpu.state();
        const actual = await gpu.readState();
        const errors = Object.fromEntries(
          (["h", "hu", "hv"] as const).map((field) => {
            let max = 0,
              difference = 0,
              magnitude = 0;
            for (let i = 0; i < reference[field].length; i++) {
              const d = Math.abs(actual[field][i] - reference[field][i]);
              if (!Number.isFinite(d))
                throw new Error(`${scenario.name}: nonfinite ${field} at ${i}`);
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
          name: scenario.name,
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
  return { scenarios: results, advance };
}
