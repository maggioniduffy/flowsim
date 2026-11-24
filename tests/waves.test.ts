import { describe, expect, it } from "vitest";
import { createState } from "../src/core/grid";
import { waveCase } from "../verification/waves";

describe("dam-break verification", () => {
  it("samples the Ritter fan and measures depth error across all four rows", () => {
    const benchmark = waveCase("ritter", 201);
    const state = createState(benchmark.grid);
    const { profile } = benchmark.evaluate([state], "cpu");
    expect(profile.x[100]).toBeCloseTo(0);
    expect(profile.analytic[0]).toBe(1);
    expect(profile.analytic[100]).toBeCloseTo(4 / 9, 12);
    expect(profile.analytic.at(-1)).toBe(0);
    for (let row = 0; row < benchmark.grid.ny; row++) {
      state.h.set(profile.analytic, row * benchmark.grid.nx);
    }
    expect(benchmark.evaluate([state], "cpu").metrics[0].value).toBe(0);

    state.h[0] += 0.1;
    const result = benchmark.evaluate([state], "cpu");
    const depthSum = profile.analytic.reduce((sum, depth) => sum + depth, 0);
    expect(result.metrics[0].value).toBeCloseTo(0.1 / (4 * depthSum), 12);
    expect(result.profile.numeric).toEqual(profile.analytic);
  });

  it("samples the Stoker plateau and interpolates the shock crossing", () => {
    const benchmark = waveCase("stoker", 256);
    const state = createState(benchmark.grid);
    const { profile } = benchmark.evaluate([state], "cpu");
    const starDepth = 0.5517469269185534;
    const shock = 2.946036443884988;
    expect(profile.analytic[128]).toBeCloseTo(starDepth, 12);
    expect(profile.analytic.at(-1)).toBe(0.25);
    const crossingIndex = profile.x.findIndex((x) => x > shock);
    const rowStart = 2 * benchmark.grid.nx;
    state.h.set(profile.analytic, rowStart);

    // A linear transition through the two cells bracketing the exact shock.
    const level = (starDepth + 0.25) / 2;
    for (const i of [crossingIndex - 1, crossingIndex]) {
      state.h[rowStart + i] = level - (profile.x[i] - shock);
    }
    expect(benchmark.evaluate([state], "cpu").metrics[1].value).toBeCloseTo(0, 12);

    state.h.fill(0.25);
    expect(benchmark.evaluate([state], "cpu").metrics[1].value).toBeNull();
  });
});
