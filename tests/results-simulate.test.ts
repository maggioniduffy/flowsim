import { expect, it } from "vitest";
import { fixture } from "./results-geo.test";
import { simulate } from "../src/results/simulate";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { clipToForcing, normalizeOptions } from "../src/core/scenario";

it("records frames and every-step envelope without changing the input", async () => {
  const built = await fixture();
  const before = structuredClone(built.state);
  const result = await simulate(built, { backend: "cpu", until: 7, snapshotIntervalS: 3 });
  expect(result.times).toEqual([0, 3, 6, 7]);
  expect(result.gpuDepth).toBeUndefined();
  expect(built.state).toEqual(before);
  const state = structuredClone(before);
  const solver = new ReferenceSolver(built.grid, state, built.options);
  const options = normalizeOptions(built.grid, state, built.options);
  const maxima = state.h.map((h) => h), speeds = state.h.map(() => 0), qs = state.h.map(() => 0), times = state.h.map(() => 0);
  for (const target of result.times.slice(1)) {
    while (solver.time < target) {
      const dt = clipToForcing(options, solver.time, solver.stableDt(target - solver.time));
      solver.step(dt);
      for (let i = 0; i < state.h.length; i++) {
        const q = Math.hypot(state.hu[i], state.hv[i]);
        if (state.h[i] > maxima[i]) { maxima[i] = state.h[i]; times[i] = solver.time; }
        speeds[i] = Math.max(speeds[i], state.h[i] > options.dryThreshold ? q / state.h[i] : 0);
        qs[i] = Math.max(qs[i], q);
      }
    }
  }
  for (let i = 0; i < state.h.length; i++) {
    expect(result.envelope.maxH[i]).toBeCloseTo(maxima[i], 7);
    expect(result.envelope.maxSpeed[i]).toBeCloseTo(speeds[i], 7);
    expect(result.envelope.maxUnitQ[i]).toBeCloseTo(qs[i], 7);
    expect(result.envelope.tMaxH[i]).toBeCloseTo(times[i], 5);
    for (const f of result.frames) {
      expect(result.envelope.maxH[i]).toBeGreaterThanOrEqual(f.h[i]);
      expect(result.envelope.maxSpeed[i] + 1e-7).toBeGreaterThanOrEqual(f.h[i] > options.dryThreshold ? Math.hypot(f.hu[i], f.hv[i]) / f.h[i] : 0);
      expect(result.envelope.maxUnitQ[i] + 1e-7).toBeGreaterThanOrEqual(Math.hypot(f.hu[i], f.hv[i]));
    }
  }
});

it("grows the interval to fit and honors abort", async () => {
  const built = await fixture();
  const result = await simulate(built, { backend: "cpu", until: 10, snapshotIntervalS: 1, maxFrameBytes: built.grid.nx * built.grid.ny * 12 * 3 });
  expect(result.intervalGrown).toBe(true);
  expect(result.snapshotIntervalS).toBe(5);
  expect(result.times).toEqual([0, 5, 10]);
  const controller = new AbortController(); controller.abort();
  await expect(simulate(built, { backend: "cpu", snapshotIntervalS: 1, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
});

it("keeps frame schedules within capacity and includes the endpoint once", async () => {
  const built = await fixture();
  for (const [until, interval, capacity] of [[0.9, 0.3, 2], [1, 0.1, 4], [1, 0.3, 5], [0, 0.2, 1], [2, 3, 2]]) {
    const result = await simulate(built, { backend: "cpu", until, snapshotIntervalS: interval,
      maxFrameBytes: built.grid.nx * built.grid.ny * 12 * capacity });
    expect(result.times.length).toBeLessThanOrEqual(capacity);
    expect(result.times.at(-1)).toBe(until);
    expect(result.times.filter(t => t === until)).toHaveLength(1);
    for (let i = 1; i < result.times.length; i++) expect(result.times[i]).toBeGreaterThan(result.times[i - 1]);
  }
});
