import { describe, expect, it } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import {
  hyetographToRain, parseHyetograph, totalDepthMm,
} from "../src/core/hyetograph";
import { valueAt } from "../src/core/scenario";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { demToGrid } from "../src/terrain/clip";
import type { Dem } from "../src/terrain/dem";

function example() {
  return {
    version: 0, source: "caso sintético", period: "example",
    returnPeriodYears: null, durationS: 3600, verified: false,
    series: [
      { t_s: 0, intensity_mm_h: 20 },
      { t_s: 600, intensity_mm_h: 60 },
    ],
  };
}

describe("hyetograph JSON", () => {
  it("copies and deeply freezes the example", () => {
    const input = example();
    const result = parseHyetograph(input);
    expect(result).toEqual(input);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.series)).toBe(true);
    expect(Object.isFrozen(result.series[0])).toBe(true);
    input.series[0].intensity_mm_h = 99;
    expect(result.series[0].intensity_mm_h).toBe(20);
    expect(totalDepthMm(result)).toBeCloseTo(53.333333333333336, 12);
  });
  it("defaults optional metadata", () => {
    const h = parseHyetograph({
      version: 0, source: "x", durationS: 1,
      series: [{ t_s: 0, intensity_mm_h: 0 }],
    });
    expect([h.period, h.returnPeriodYears, h.verified]).toEqual(["", null,
      false]);
  });
  it("converts blocks and stops rain at the duration", () => {
    const input = example();
    input.series[0].intensity_mm_h = 36;
    const factors = new Float64Array([0, 1]);
    const rain = hyetographToRain(parseHyetograph(input), factors);
    expect(rain.factors).toBe(factors);
    expect(rain.series[0].value).toBe(36 / 3.6e6);
    expect(rain.series.at(-1)).toEqual({ time: 3600, value: 0 });
    for (const [time, expected] of [[0, 36], [599.999, 36], [600, 60],
      [3599, 60], [3600, 0]])
      expect(valueAt(rain.series, time)).toBe(expected / 3.6e6);
  });
  it.each([
    [null, /^\$/],
    [{ ...example(), version: 1 }, /^version/],
    [{ ...example(), source: " " }, /^source/],
    [{ ...example(), source: 2 }, /^source/],
    [{ ...example(), period: null }, /^period/],
    [{ ...example(), returnPeriodYears: 0 }, /^returnPeriodYears/],
    [{ ...example(), returnPeriodYears: Infinity }, /^returnPeriodYears/],
    [{ ...example(), durationS: 0 }, /^durationS/],
    [{ ...example(), durationS: NaN }, /^durationS/],
    [{ ...example(), verified: 1 }, /^verified/],
    [{ ...example(), extra: 1 }, /^extra/],
    [{ ...example(), series: [] }, /^series/],
    [{ ...example(), series: 1 }, /^series/],
    [{ ...example(), series: [null] }, /^series\[0\]/],
    [{ ...example(), series: [{ t_s: 0, intensity_mm_h: 1, x: 1 }] },
      /^series\[0\]\.x/],
    [{ ...example(), series: [{ t_s: 1, intensity_mm_h: 1 }] },
      /^series\[0\]\.t_s/],
    [{ ...example(), series: [{ t_s: NaN, intensity_mm_h: 1 }] },
      /^series\[0\]\.t_s/],
    [{ ...example(), series: [{ t_s: 0, intensity_mm_h: -1 }] },
      /^series\[0\]\.intensity_mm_h/],
    [{ ...example(), series: [{ t_s: 0, intensity_mm_h: Infinity }] },
      /^series\[0\]\.intensity_mm_h/],
    [{ ...example(), series: [example().series[0], example().series[0]] },
      /^series\[1\]\.t_s/],
    [{ ...example(), series: [example().series[0],
      { t_s: 3600, intensity_mm_h: 1 }] }, /^series\[1\]\.t_s/],
  ])("rejects invalid input with a path", (input, path) => {
    try {
      parseHyetograph(input);
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError);
      expect((error as Error).message).toMatch(path);
    }
  });
  it("conserves volume during and after a clipped synthetic storm", () => {
    const dem: Dem = {
      width: 200, height: 200, elevation: new Float64Array(40000).fill(100),
      nodataValue: null, nodataCount: 0,
      crs: { epsg: 4326, kind: "geographic" },
      geotransform: {
        originX: -68.2, originY: -38.9,
        pixelWidth: 0.001, pixelHeight: 0.001,
      },
      rasterType: "area",
      source: { name: "synthetic", attribution: "test",
        period: "caso sintético", verified: false },
    };
    const terrain = demToGrid(dem, { type: "Polygon", coordinates: [[
      [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99],
      [-68.11, -38.99], [-68.11, -39.01],
    ]] }, { cellSize: 200 });
    const h = parseHyetograph({ ...example(), durationS: 20, series: [
      { t_s: 0, intensity_mm_h: 36 }, { t_s: 10, intensity_mm_h: 60 },
    ] });
    const state = createState(terrain.grid);
    state.z.set(terrain.z);
    const solver = new ReferenceSolver(terrain.grid, state, {
      rain: hyetographToRain(h, terrain.rainFactors),
    });
    solver.advance(20);
    const expected = totalDepthMm(h) / 1000 * terrain.activeCount
      * terrain.grid.dx * terrain.grid.dy;
    const volume = totalVolume(state, terrain.grid);
    expect(Math.abs(volume / expected - 1)).toBeLessThan(1e-9);
    solver.advance(10);
    expect(Math.abs(totalVolume(state, terrain.grid) / volume - 1))
      .toBeLessThan(1e-12);
  });
});
