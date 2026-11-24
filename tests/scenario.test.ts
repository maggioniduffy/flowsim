import { describe, expect, it } from "vitest";
import { createState } from "../src/core/grid";
import {
  adaptiveDt,
  boundaryAt,
  clipToForcing,
  normalizeOptions,
  valueAt,
} from "../src/core/scenario";

const grid = { nx: 3, ny: 2, dx: 2, dy: 1 };
describe("scenario validation and forcing", () => {
  it("validates state and provides defaults", () => {
    const state = createState(grid);
    expect(normalizeOptions(grid, state)).toMatchObject({
      gravity: 9.81,
      dryThreshold: 1e-6,
      cfl: 0.5,
      manning: 0,
    });
    state.h[0] = -1;
    expect(() => normalizeOptions(grid, state)).toThrow();
    expect(() =>
      normalizeOptions({ ...grid, dx: 0 }, createState(grid)),
    ).toThrow();
    expect(() =>
      normalizeOptions(grid, createState(grid), { cfl: 0.51 }),
    ).toThrow();
  });
  it("validates factors, hydrographs and segments", () => {
    const state = createState(grid);
    expect(() =>
      normalizeOptions(grid, state, {
        rain: { series: [{ time: 0, value: 1 }], factors: new Float64Array(2) },
      }),
    ).toThrow();
    expect(() =>
      normalizeOptions(grid, state, {
        rain: { series: [{ time: 1, value: 1 }] },
      }),
    ).toThrow();
    expect(() =>
      normalizeOptions(grid, state, {
        boundaries: {
          left: {
            type: "inflow",
            start: 0,
            end: 3,
            hydrograph: [{ time: 0, value: 1 }],
          },
        },
      }),
    ).toThrow();
    expect(() =>
      normalizeOptions(grid, state, {
        rain: {
          series: [
            { time: 0, value: 1 },
            { time: 0, value: 2 },
          ],
        },
      }),
    ).toThrow();
  });
  it("clips at forcing changes and identifies the active edge segment", () => {
    const options = normalizeOptions(grid, createState(grid), {
      rain: {
        series: [
          { time: 0, value: 1 },
          { time: 3, value: 2 },
        ],
      },
      boundaries: {
        top: {
          type: "inflow",
          start: 1,
          end: 3,
          hydrograph: [
            { time: 0, value: 4 },
            { time: 2, value: 5 },
          ],
        },
      },
    });
    expect(clipToForcing(options, 1, 4)).toBe(1);
    expect(clipToForcing(options, 2, 4)).toBe(1);
    expect(valueAt(options.rain!.series, 3)).toBe(2);
    expect(boundaryAt(options, "top", 0).type).toBe("wall");
    expect(boundaryAt(options, "top", 1).type).toBe("inflow");
    expect(boundaryAt(options, "left", 0).type).toBe("wall");
  });
});

describe("forcing snapshots and time precision", () => {
  it("preserves the requested timestep without a future breakpoint, including infinity", () => {
    const options = normalizeOptions(grid, createState(grid));
    expect(clipToForcing(options, 1, 0.1)).toBe(0.1);
    expect(clipToForcing(options, 1, Infinity)).toBe(Infinity);
  });
  it("lands on the earliest breakpoint and handles infinite requested steps", () => {
    const options = normalizeOptions(grid, createState(grid), {
      rain: {
        series: [
          { time: 0, value: 0 },
          { time: 2, value: 1 },
        ],
      },
    });
    expect(clipToForcing(options, 1, Infinity)).toBe(1);
    expect(clipToForcing(options, 1, 1)).toBe(1);
  });
  it("copies caller-owned rainfall, factors, boundaries and hydrographs", () => {
    const rain = {
      series: [{ time: 0, value: 1 }],
      factors: new Float64Array(6).fill(1),
    };
    const inlet = {
      type: "inflow" as const,
      start: 0,
      end: 1,
      hydrograph: [{ time: 0, value: 2 }],
    };
    const options = normalizeOptions(grid, createState(grid), {
      rain,
      boundaries: { left: inlet },
    });
    rain.series[0].value = 9;
    rain.factors[0] = 9;
    inlet.start = 1;
    inlet.hydrograph[0].value = 9;
    expect(options.rain?.series[0].value).toBe(1);
    expect(options.rain?.factors?.[0]).toBe(1);
    expect(options.boundaries.left).toEqual({
      type: "inflow",
      start: 0,
      end: 1,
      hydrograph: [{ time: 0, value: 2 }],
    });
  });
});

it("applies shared dry inlet and maximum rain factor limits", () => {
  const factors = new Float64Array([1, 2, 0, 0, 0, 0]);
  const options = normalizeOptions(grid, createState(grid), {
    rain: { series: [{ time: 0, value: 0.5 }], factors },
    boundaries: {
      left: {
        type: "inflow",
        start: 0,
        end: 1,
        hydrograph: [{ time: 0, value: 2 }],
      },
    },
  });
  const rainLimit = Math.cbrt(0.5 ** 2 / 9.81);
  const inletLimit = 0.5 / (2 * Math.sqrt(9.81 * Math.cbrt(4 / 9.81)));
  expect(options.maxRainFactor).toBe(2);
  expect(adaptiveDt(grid, options, 0, 0, Infinity)).toBeCloseTo(
    Math.min(rainLimit, inletLimit),
  );
  expect(adaptiveDt(grid, options, 0, 0, 0.01)).toBe(0.01);
});
