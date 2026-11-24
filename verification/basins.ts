import { createState, totalVolume, type Grid } from "../src/core/grid";
import type { CaseDefinition, Profile } from "./types";

const gravity = 9.81;
const dryThreshold = 1e-6;
const basinGrid = { nx: 16, ny: 8, dx: 1, dy: 1 };

function coordinate(index: number, count: number, spacing: number): number {
  return (index + 0.5 - count / 2) * spacing;
}

function depthProfile(
  grid: Grid,
  numeric: Float64Array,
  analytic: Float64Array,
): Profile {
  const rowStart = Math.floor(grid.ny / 2) * grid.nx;
  const rowEnd = rowStart + grid.nx;
  return {
    axis: "x",
    quantity: "h",
    unit: "m",
    x: Array.from({ length: grid.nx }, (_, col) =>
      coordinate(col, grid.nx, grid.dx),
    ),
    numeric: Array.from(numeric.subarray(rowStart, rowEnd)),
    analytic: Array.from(analytic.subarray(rowStart, rowEnd)),
  };
}

function lakeCase(full: boolean): CaseDefinition {
  const grid = { ...basinGrid };
  const initial = createState(grid);
  const stage = 1;
  for (let row = 0; row < grid.ny; row++) {
    const y = coordinate(row, grid.ny, grid.dy);
    for (let col = 0; col < grid.nx; col++) {
      const x = coordinate(col, grid.nx, grid.dx);
      const index = row * grid.nx + col;
      initial.z[index] = Math.max(0, 1.5 - 0.2 * Math.hypot(x, y));
      initial.h[index] = Math.max(0, stage - initial.z[index]);
    }
  }

  const fixedSteps = { count: full ? 10_000 : 100, dt: 0.025 };
  return {
    id: "lake",
    grid,
    initial,
    fixedSteps,
    times: [fixedSteps.count * fixedSteps.dt],
    evaluate([sample], backend) {
      let surfaceError = 0;
      let discharge = 0;
      for (let i = 0; i < sample.h.length; i++) {
        const residual =
          initial.h[i] > 0 ? sample.h[i] + sample.z[i] - stage : sample.h[i];
        surfaceError = Math.max(
          surfaceError,
          Math.abs(residual),
          Math.abs(sample.h[i] - initial.h[i]),
        );
        discharge = Math.max(discharge, Math.hypot(sample.hu[i], sample.hv[i]));
      }
      const tolerance = backend === "cpu" ? 1e-12 : 1e-6;
      return {
        metrics: [
          { id: "surface-error", value: surfaceError, tolerance, unit: "m" },
          { id: "discharge", value: discharge, tolerance, unit: "m²/s" },
        ],
        profile: depthProfile(grid, sample.h, initial.h),
      };
    },
  };
}

function rainCase(): CaseDefinition {
  const grid = { ...basinGrid };
  const initial = createState(grid);
  initial.h.fill(1);
  const factors = Float64Array.from(initial.h, (_, i) =>
    i % grid.nx % 2 === 0 ? 0.5 : 1.5,
  );
  const times = [1, 2];
  const initialVolume = grid.nx * grid.ny * grid.dx * grid.dy;
  // There are equally many columns of each factor, so their mean is one.
  const addedVolume = times.map(
    (time) =>
      initialVolume * (0.01 * Math.min(time, 1) + 0.02 * Math.max(0, time - 1)),
  );
  return {
    id: "rain",
    grid,
    initial,
    options: {
      rain: {
        series: [
          { time: 0, value: 0.01 },
          { time: 1, value: 0.02 },
        ],
        factors,
      },
    },
    times,
    evaluate(samples, backend) {
      const volumes = samples.map((sample) => totalVolume(sample, grid));
      return {
        metrics: [
          {
            id: "mass-error",
            value:
              Math.abs(volumes[1] - initialVolume - addedVolume[1]) / initialVolume,
            tolerance: backend === "cpu" ? 1e-10 : 1e-5,
            unit: "fraction",
          },
        ],
        profile: {
          axis: "time",
          quantity: "volume",
          unit: "m³",
          x: [0, ...times],
          numeric: [initialVolume, ...volumes],
          analytic: [
            initialVolume,
            ...addedVolume.map((volume) => initialVolume + volume),
          ],
        },
      };
    },
  };
}

const omega = Math.sqrt(2 * gravity);
const amplitude = 0.25;

// The wet disk translates with C while the planar free surface has slope 2C.
// Its pressure gradient gives C'' = -2g C (Thacker 1981).
function thackerMotion(time: number) {
  const cosine = Math.cos(omega * time);
  const sine = Math.sin(omega * time);
  return {
    cx: amplitude * cosine,
    cy: amplitude * sine,
    u: -amplitude * omega * sine,
    v: amplitude * omega * cosine,
  };
}

function thackerDepths(grid: Grid, time: number): Float64Array {
  const { cx, cy } = thackerMotion(time);
  const depths = new Float64Array(grid.nx * grid.ny);
  for (let row = 0; row < grid.ny; row++) {
    const y = coordinate(row, grid.ny, grid.dy);
    for (let col = 0; col < grid.nx; col++) {
      const x = coordinate(col, grid.nx, grid.dx);
      depths[row * grid.nx + col] = Math.max(
        0,
        1 - (x - cx) ** 2 - (y - cy) ** 2,
      );
    }
  }
  return depths;
}

function thackerCase(full: boolean): CaseDefinition {
  const cells = full ? 256 : 32;
  const grid = { nx: cells, ny: cells, dx: 3 / cells, dy: 3 / cells };
  const initial = createState(grid);
  initial.h = thackerDepths(grid, 0);
  const velocity = thackerMotion(0);
  for (let row = 0; row < grid.ny; row++) {
    const y = coordinate(row, grid.ny, grid.dy);
    for (let col = 0; col < grid.nx; col++) {
      const x = coordinate(col, grid.nx, grid.dx);
      const i = row * grid.nx + col;
      initial.z[i] = x * x + y * y;
      initial.hu[i] = initial.h[i] * velocity.u;
      initial.hv[i] = initial.h[i] * velocity.v;
    }
  }

  const period = 2 * Math.PI / omega;
  const times = Array.from({ length: 16 }, (_, i) => (period * (i + 1)) / 16);
  return {
    id: "thacker",
    grid,
    initial,
    times,
    evaluate(samples) {
      let depthError = 0;
      let depthWeight = 0;
      let velocityError = 0;
      let velocityWeight = 0;
      for (const [step, sample] of samples.entries()) {
        const expected = thackerDepths(grid, times[step]);
        const { u, v } = thackerMotion(times[step]);
        const speed = Math.hypot(u, v);
        for (let i = 0; i < sample.h.length; i++) {
          const h = expected[i];
          depthError += Math.abs(sample.h[i] - h);
          depthWeight += h;
          if (h > 0) {
            const wet = sample.h[i] > dryThreshold;
            const numericU = wet ? sample.hu[i] / sample.h[i] : 0;
            const numericV = wet ? sample.hv[i] / sample.h[i] : 0;
            velocityError += h * Math.hypot(numericU - u, numericV - v);
            velocityWeight += h * speed;
          }
        }
      }
      const final = samples[samples.length - 1];
      return {
        metrics: [
          {
            id: "depth-l1",
            value: depthError / depthWeight,
            tolerance: 0.05,
            unit: "fraction",
          },
          {
            id: "velocity-l1",
            value: velocityError / velocityWeight,
            tolerance: 0.05,
            unit: "fraction",
          },
        ],
        profile: depthProfile(grid, final.h, thackerDepths(grid, period)),
      };
    },
  };
}

export function basinCase(
  id: "lake" | "rain" | "thacker",
  full: boolean,
): CaseDefinition {
  switch (id) {
    case "lake":
      return lakeCase(full);
    case "rain":
      return rainCase();
    case "thacker":
      return thackerCase(full);
  }
}
