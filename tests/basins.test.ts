import { describe, expect, it } from "vitest";
import { createState } from "../src/core/grid";
import { basinCase } from "../verification/basins";

describe("basin benchmark definitions", () => {
  it("measures emerged-cell depth and discharge separately at lake at rest", () => {
    const lake = basinCase("lake", true);
    const emerged = lake.initial.h.findIndex((depth) => depth === 0);
    const wet = lake.initial.h.findIndex((depth) => depth > 0);
    expect(lake.fixedSteps).toEqual({ count: 10_000, dt: 0.025 });
    expect(lake.times).toEqual([250]);
    expect(lake.initial.z[emerged]).toBeGreaterThan(1);
    const sample = structuredClone(lake.initial);
    sample.h[emerged] = 0.125;
    sample.h[wet] += 0.0625;
    sample.hu[wet] = 3;
    sample.hv[wet] = 4;
    const { metrics, profile } = lake.evaluate([sample], "cpu");
    expect(metrics.find(({ id }) => id === "surface-error")?.value).toBe(0.125);
    expect(metrics.find(({ id }) => id === "discharge")?.value).toBe(5);
    expect(profile.x).toHaveLength(16);
    expect(profile.x[0]).toBe(-7.5);
  });

  it("integrates rain with two rates and alternating column factors", () => {
    const rain = basinCase("rain", false);
    expect(rain.options?.rain?.factors?.slice(0, 4)).toEqual(
      Float64Array.of(0.5, 1.5, 0.5, 1.5),
    );
    const samples = [0.01, 0.03].map((depth) => {
      const sample = structuredClone(rain.initial);
      sample.h = Float64Array.from(
        sample.h,
        (h, i) => h + depth * (i % 2 === 0 ? 0.5 : 1.5),
      );
      return sample;
    });
    const { metrics, profile } = rain.evaluate(samples, "cpu");
    expect(metrics[0].value).toBeLessThan(1e-14);
    expect(profile.x).toEqual([0, 1, 2]);
    expect(profile.analytic).toEqual([128, 129.28, 131.84]);
  });

  it("includes missed wet cells in the Thacker velocity error", () => {
    const thacker = basinCase("thacker", false);
    const { grid, initial, times } = thacker;
    expect(grid).toEqual({ nx: 32, ny: 32, dx: 3 / 32, dy: 3 / 32 });
    expect(times).toHaveLength(16);
    expect(times[15]).toBeCloseTo(2 * Math.PI / Math.sqrt(2 * 9.81), 14);
    expect(times[0]).toBe(times[15] / 16);
    const firstWet = initial.h.findIndex((h) => h > 0);
    expect(Math.abs(initial.hu[firstWet])).toBe(0);
    expect(initial.hv[firstWet] / initial.h[firstWet]).toBeCloseTo(
      0.25 * Math.sqrt(2 * 9.81),
      14,
    );
    const dry = createState(grid);
    const { metrics } = thacker.evaluate(times.map(() => dry), "cpu");
    expect(metrics.map(({ value }) => value)).toEqual([1, 1]);
  });
});
