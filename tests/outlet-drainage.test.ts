import { readFileSync } from "node:fs";
import { writeArrayBuffer } from "geotiff";
import { buildScenario } from "../src/scenario/build";
import { describe, expect, it } from "vitest";
import { createState } from "../src/core/grid";
import type { Edge } from "../src/core/scenario";
import { hydrostaticFlux } from "../src/cpu/flux";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { demToGrid } from "../src/terrain/clip";
import { openOutlet } from "../src/terrain/outlet";

const rainRate = 0.00005, storm = 1800, tail = 7200;
const gravity = 9.81;
const dryThreshold = 1e-6; // Match the CPU solver's dry-cell cutoff.
const maxEndDepth = 0.01; // Allow a centimetre of residual water on this coarse grid.
const maxPeakFraction = 0.2; // Require at least 80% recession even for small peaks.
const lengthTolerance = 0.005; // Limit padding effects to half the residual depth budget.
const massDigits = 9; // Match the CPU mass conservation tests' decimal precision.

function channel(edge: Edge, padding: number, order: 1 | 2) {
  const t = demToGrid({
    width: 60, height: 60, elevation: new Float64Array(60 * 60),
    nodataValue: null, nodataCount: 0, crs: { epsg: 4326, kind: "geographic" },
    geotransform: { originX: -68.103, originY: -38.997,
      pixelWidth: 0.0001, pixelHeight: 0.0001 }, rasterType: "area",
    source: { name: "synthetic", attribution: "test", period: "test", verified: false },
  }, { type: "Polygon", coordinates: [[
    [-68.102, -39.002], [-68.098, -39.002], [-68.098, -38.998],
    [-68.102, -38.998], [-68.102, -39.002],
  ]] }, { cellSize: 30 });
  const { nx, ny, dx } = t.grid;
  t.active.fill(0);
  t.rainFactors.fill(0);
  t.z.fill(t.wallElevation);
  const horizontal = edge === "left" || edge === "right";
  const reversed = edge === "right" || edge === "top";
  const cells = Array.from({ length: 6 }, (_, i) => {
    const distance = padding + i;
    const along = reversed ? (horizontal ? nx : ny) - 1 - distance : distance;
    return horizontal ? Math.floor(ny / 2) * nx + along : along * nx + Math.floor(nx / 2);
  });
  for (const [i, k] of cells.entries()) {
    t.active[k] = t.rainFactors[k] = 1;
    t.z[k] = i * dx * 0.001;
  }
  t.activeCount = cells.length;
  const bed = cells.map(k => t.z[k]);
  const outlet = openOutlet(t, undefined, { kind: "normalDepth", slope: 0.001 });
  const terminal = outlet.path.at(-1) ?? outlet.index;
  const start = horizontal ? Math.floor(terminal / nx) : terminal % nx;
  expect(outlet.index).toBe(cells[0]);
  expect(outlet.edge).toBe(edge);
  expect(outlet.path).toHaveLength(padding);
  expect(cells.map(k => t.z[k])).toEqual(bed);
  const state = createState(t.grid);
  state.z.set(t.z);
  const solver = new ReferenceSolver(t.grid, state, {
    order, manning: 0.035, gravity, dryThreshold,
    rain: { factors: t.rainFactors, series: [
      { time: 0, value: rainRate }, { time: storm, value: 0 },
    ] },
    boundaries: { [edge]: { type: "normalDepth", start, end: start + 1, slope: outlet.slope } },
  });
  return { solver, state, outlet, cells, grid: t.grid };
}

function recession(edge: Edge, padding: number, order: 1 | 2) {
  const { solver, state, cells, outlet: { index } } = channel(edge, padding, order);
  let peak = 0;
  while (solver.time < storm + tail) {
    solver.advance(30);
    peak = Math.max(peak, state.h[index]);
    if (solver.time === storm) {
      // Check the approach flow one cell upstream of any edge condition.
      const k = cells[1];
      const speed = Math.hypot(state.hu[k], state.hv[k]) / state.h[k];
      expect(speed).toBeLessThan(Math.sqrt(gravity * state.h[k]));
    }
  }
  return { peak, end: state.h[index] };
}

describe.each([1, 2] as const)("CPU order %i", order => {
  it.each(["left", "right", "bottom", "top"] as const)(
    "a subcritical channel drains after the rain ends toward %s", edge => {
      const { peak, end } = recession(edge, 1, order);
      expect(end, `peak ${peak} m, end ${end} m`).toBeLessThan(maxEndDepth);
      expect(end).toBeLessThan(peak * maxPeakFraction);
    },
  );

  it("drains when the outlet is already on the edge", () => {
    const { peak, end } = recession("right", 0, order);
    expect(end, `peak ${peak} m, end ${end} m`).toBeLessThan(maxEndDepth);
    expect(end).toBeLessThan(peak * maxPeakFraction);
  });

  it("a longer drain changes final outlet depth by less than 5 mm", () => {
    const short = recession("right", 1, order);
    const long = recession("right", 4, order);
    expect(Math.abs(short.end - long.end), JSON.stringify({ short, long }))
      .toBeLessThan(lengthTolerance);
  });
});

it("preserves the active bed and balances stored water plus outlet flux against rain", () => {
  const { solver, state, cells, outlet, grid } = channel("right", 1, 1);
  // Integrate the first-order flux at the catchment face, upstream of the ghost.
  const face = (k: number) => ({
    h: state.h[k], normal: state.hu[k], transverse: state.hv[k], z: state.z[k],
  });
  let outflow = 0;
  for (const until of [storm, storm + tail]) {
    while (solver.time < until) {
      const dt = solver.stableDt(until - solver.time);
      const { flux } = hydrostaticFlux(face(outlet.index), face(outlet.path[0]),
        gravity, dryThreshold);
      outflow += flux[0] * grid.dy * dt;
      solver.step(dt);
    }
  }
  const area = grid.dx * grid.dy;
  const stored = cells.reduce((sum, k) => sum + state.h[k] * area, 0);
  expect(stored + outflow).toBeCloseTo(rainRate * storm * cells.length * area, massDigits);
});

it("drains after rain with the default scenario outlet on a sloping DEM", async () => {
  const input = JSON.parse(readFileSync("schemas/examples/scenario-v1-minimal.json", "utf8"));
  input.terrain.cellSize = 30;
  // Narrow north-south strip with a bed falling toward the southern edge.
  input.terrain.catchment.coordinates = [[
    [-68.10018, -39.0008], [-68.09982, -39.0008], [-68.09982, -38.9992],
    [-68.10018, -38.9992], [-68.10018, -39.0008],
  ]];
  input.storm.durationS = storm;
  input.storm.series = [{ t_s: 0, intensity_mm_h: rainRate * 3_600_000 }];
  const raster = writeArrayBuffer(Float32Array.from({ length: 400 },
    (_, k) => 10 - 0.11 * Math.floor(k / 20)), {
    width: 20, height: 20, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.001, 0.001, 0],
    ModelTiepoint: [0, 0, 0, -68.11, -38.99, 0], GTRasterTypeGeoKey: 1,
  });
  const { grid, state, options, outlet } = await buildScenario(input, async () => raster);
  const solver = new ReferenceSolver(grid, state, options);
  let peak = 0;
  while (solver.time < storm + tail) {
    solver.advance(30);
    peak = Math.max(peak, state.h[outlet.index]);
  }
  const end = state.h[outlet.index];
  expect(peak).toBeGreaterThan(0);
  expect(end, `peak ${peak} m, end ${end} m`).toBeLessThan(maxEndDepth);
  expect(end).toBeLessThan(peak * maxPeakFraction);
  expect(options.boundaries?.[outlet.edge]).toMatchObject({ type: "normalDepth", slope: outlet.slope });
});
