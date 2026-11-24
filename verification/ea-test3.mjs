import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { cpus, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const data = JSON.parse(
  await readFile(new URL("ea-test3-data.json", import.meta.url), "utf8"),
);
const grid = { nx: 60, ny: 20, dx: 5, dy: 5 };
const cfl = 0.4;
const gravity = 9.81;
const manning = 0.01;
const dryThresholdM = 1e-6;
const forcingIntervalSeconds = 0.25;
const sampleIntervalSeconds = 2;
const endSeconds = 900;
const crestXM = 200;
const gauges = [{ x: 150, y: 50 }, { x: 250, y: 50 }];

function makeHydrograph(knots) {
  const hydrograph = [];
  for (let i = 0; i < knots.length - 1; i++) {
    const [start, startQ] = knots[i];
    const [end, endQ] = knots[i + 1];
    const slope = (endQ - startQ) / (end - start);
    const interval = slope === 0 ? end - start : forcingIntervalSeconds;
    for (let time = start; time < end; time += interval) {
      hydrograph.push({ time, value: startQ + slope * (time + interval / 2 - start) });
    }
  }
  return hydrograph;
}

function gaugeSample(state, { x, y }) {
  // Both supplied gauge coordinates lie halfway between adjacent cell centres.
  const i = x / grid.dx;
  const j = y / grid.dy;
  const indices = [
    (j - 1) * grid.nx + i - 1,
    (j - 1) * grid.nx + i,
    j * grid.nx + i - 1,
    j * grid.nx + i,
  ];
  const mean = (values) => indices.reduce((sum, index) => sum + values[index], 0) / 4;
  const depthM = mean(state.h);
  const wet = depthM > dryThresholdM;
  return {
    depthM,
    waterLevelM: wet ? mean(state.z) + depthM : null,
    speedMPerS: wet ? Math.hypot(mean(state.hu), mean(state.hv)) / depthM : null,
  };
}

const vite = await createServer({
  root,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: "custom",
});
try {
  const { createState, totalVolume } = await vite.ssrLoadModule("/src/core/grid.ts");
  const { normalizeOptions, clipToForcing } = await vite.ssrLoadModule("/src/core/scenario.ts");
  const { ReferenceSolver } = await vite.ssrLoadModule("/src/cpu/reference-solver.ts");
  const hydrograph = makeHydrograph(data.dischargeSecondsAndM3PerS);
  const prescribedVolumeM3 = data.dischargeSecondsAndM3PerS.slice(1)
    .reduce((volume, [end, endQ], i) => {
      const [start, startQ] = data.dischargeSecondsAndM3PerS[i];
      return volume + (end - start) * (startQ + endQ) / 2;
    }, 0);
  const runs = [];
  for (const order of [1, 2]) {
    const state = createState(grid);
    for (let row = 0; row < grid.ny; row++) state.z.set(data.bedElevationM, row * grid.nx);
    const options = {
      order, cfl, gravity, manning, dryThreshold: dryThresholdM,
      boundaries: { left: { type: "inflow", start: 0, end: grid.ny, hydrograph } },
    };
    const solver = new ReferenceSolver(grid, state, options);
    const normalized = normalizeOptions(grid, state, options);
    const samples = [];
    let minStepSeconds = Infinity;
    let maxStepSeconds = 0;
    let steps = 0;
    const started = performance.now();
    for (let timeSeconds = 0; timeSeconds <= endSeconds; timeSeconds += sampleIntervalSeconds) {
      while (solver.time < timeSeconds) {
        const dt = clipToForcing(normalized, solver.time, solver.stableDt(timeSeconds - solver.time));
        if (!(dt > 0) || solver.time + dt === solver.time) {
          throw new Error(`Invalid CPU order ${order} time step at ${solver.time} s`);
        }
        solver.step(dt);
        steps++;
        minStepSeconds = Math.min(minStepSeconds, dt);
        maxStepSeconds = Math.max(maxStepSeconds, dt);
      }
      samples.push({ timeSeconds, gauges: gauges.map((gauge) => gaugeSample(state, gauge)) });
    }
    const elapsedSeconds = (performance.now() - started) / 1000;
    const retainedVolumeM3 = totalVolume(state, grid);
    const waterBeyondCrestM3 = state.h.reduce((volume, depth, index) => {
      const cellXM = (index % grid.nx + 0.5) * grid.dx;
      return cellXM > crestXM ? volume + depth * grid.dx * grid.dy : volume;
    }, 0);
    const firstWetDownstreamSeconds = samples.find(({ gauges: [, downstream] }) =>
      downstream.waterLevelM !== null)?.timeSeconds ?? null;
    runs.push({
      order,
      scheme: order === 1 ? "Hydrostatic HLLC with forward Euler" : "Hydrostatic HLLC with MUSCL and SSP-RK2",
      steps,
      minStepSeconds,
      maxStepSeconds,
      elapsedSeconds,
      retainedVolumeM3,
      volumeResidualM3: retainedVolumeM3 - prescribedVolumeM3,
      waterBeyondCrestM3,
      firstWetDownstreamSeconds,
      downstreamWetAtEnd: samples.at(-1).gauges[1].waterLevelM !== null,
      samples,
    });
  }
  const report = {
    benchmark: "Environment Agency Test 3 — Momentum conservation over a small obstruction",
    backend: "cpu",
    commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    date: new Date().toISOString(),
    hardware: { processor: cpus()[0]?.model, nominalObservedMHz: cpus()[0]?.speed, memoryBytes: totalmem() },
    grid,
    cfl,
    gravityMPerS2: gravity,
    manning,
    dryThresholdM,
    forcingIntervalSeconds,
    sampleIntervalSeconds,
    endSeconds,
    crestXM,
    prescribedVolumeM3,
    sourceArchiveUrl: data.sourceArchiveUrl,
    attribution: data.attribution,
    licenseUrl: data.licenseUrl,
    gauges,
    expectedBehavior: "The EA specification expects some inflow to overtop the obstruction and settle in the downstream depression.",
    runs,
  };
  console.log(JSON.stringify(report, (_key, value) => {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new Error("Non-finite numeric benchmark output");
    }
    return value;
  }, 2));
} finally {
  await vite.close();
}
