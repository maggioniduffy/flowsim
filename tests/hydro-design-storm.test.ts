import { expect, it } from "vitest";
import { totalDepthMm } from "../src/core/hyetograph";
import { alternatingBlockStorm, interpolateIdfIntensityMmH, rationalPeakDischargeM3s } from "../src/hydro/design-storm";

const idf = {
  durationsMinutes: [10, 20, 30, 40, 50],
  returnPeriodsYears: [2, 10],
  // The 10-year column gives depths of 20, 22, 34, 38 and 46 mm.
  intensitiesMmH: [[60, 120], [33, 66], [34, 68], [28.5, 57], [27.6, 55.2]],
  source: "Synthetic IDF",
  period: "Synthetic case",
};

it("interpolates log intensity against log duration and preserves tabulated values", () => {
  // At the geometric mean duration the log-log intensity is the geometric mean.
  const durationMinutes = Math.sqrt(10 * 20);
  expect(interpolateIdfIntensityMmH(idf, durationMinutes, 10)).toBeCloseTo(Math.sqrt(120 * 66), 12);
  expect(interpolateIdfIntensityMmH(idf, 20, 2)).toBe(33);
  expect(interpolateIdfIntensityMmH(idf, 50, 10)).toBe(55.2);
});

it("rejects extrapolation on either side of the IDF duration range", () => {
  for (const duration of [9, 51]) {
    expect(() => interpolateIdfIntensityMmH(idf, duration, 10))
      .toThrow(expect.objectContaining({ code: "IDF_DURATION_OUT_OF_RANGE" }));
  }
  expect(() => alternatingBlockStorm(idf, 5, 40, 10))
    .toThrow(expect.objectContaining({ code: "IDF_DURATION_OUT_OF_RANGE" }));
});

it("rejects interpolation between return periods", () => {
  expect(() => interpolateIdfIntensityMmH(idf, 20, 5))
    .toThrow(expect.objectContaining({ code: "IDF_RETURN_PERIOD_UNAVAILABLE" }));
});

it.each([
  [40, 38, 1, [4, 20, 12, 2]],
  [50, 46, 2, [2, 8, 20, 12, 4]],
] as const)("conserves the %i-minute storm depth of %i mm and places the peak at index %i",
  (duration, totalDepth, peakIndex, expectedDepths) => {
    // Depth increments [20, 2, 12, 4, 8] require sorting before placement.
    const result = alternatingBlockStorm(idf, 10, duration, 10);
    expect(result.blockDepthsMm).toHaveLength(expectedDepths.length);
    expectedDepths.forEach((depth, index) => {
      expect(result.blockDepthsMm[index]).toBeCloseTo(depth, 12);
    });
    expect(result.blockDepthsMm.indexOf(Math.max(...result.blockDepthsMm))).toBe(peakIndex);
    expect(result.blockDepthsMm.reduce((sum, depth) => sum + depth, 0)).toBeCloseTo(totalDepth, 12);
    expect(totalDepthMm(result.hyetograph)).toBeCloseTo(totalDepth, 12);
    expect(result.hyetograph).toMatchObject({
      version: 0, source: idf.source, period: idf.period, returnPeriodYears: 10,
      durationS: duration * 60, verified: false,
    });
    expect(Object.isFrozen(result.hyetograph.series)).toBe(true);
    expect(result.hyetograph.series.map((point) => point.t_s))
      .toEqual(expectedDepths.map((_, index) => index * 600));
  });

it("requires a whole number of storm blocks", () => {
  expect(() => alternatingBlockStorm(idf, 10, 35, 10))
    .toThrow(expect.objectContaining({ code: "STORM_BLOCK_COUNT" }));
});

it("rejects a decrease in cumulative IDF depth, including between block durations", () => {
  const decreasing = {
    ...idf,
    intensitiesMmH: [[60, 120], [33, 59], ...idf.intensitiesMmH.slice(2)],
  };
  expect(() => alternatingBlockStorm(decreasing, 25, 50, 10))
    .toThrow(expect.objectContaining({ code: "IDF_DECREASING_DEPTH" }));
});

it("matches the rational peak flow in hectares within 1e-9 relative", () => {
  // HDS-2 eq. 6.10: 0.6 × 90 mm/h × 20 ha / 360 = 3 m³/s.
  expect(Math.abs(rationalPeakDischargeM3s(0.6, 90, 0.2) - 3) / 3).toBeLessThanOrEqual(1e-9);
});

it("requires a rational runoff coefficient greater than zero and at most one", () => {
  for (const coefficient of [0, 1.01]) {
    expect(() => rationalPeakDischargeM3s(coefficient, 90, 0.2)).toThrow(RangeError);
  }
  expect(rationalPeakDischargeM3s(1, 90, 0.2)).toBe(5);
});
