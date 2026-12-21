import { expect, it } from "vitest";
import { parseHyetograph, totalDepthMm } from "../src/core/hyetograph";
import { applyLossesMm, resampleRainMm } from "../src/hydro/losses";

it("integrates each rain block over the simulated window and pads dry intervals", () => {
  const rain = parseHyetograph({
    version: 0, source: "Synthetic rain", durationS: 105,
    series: [{ t_s: 0, intensity_mm_h: 120 }, { t_s: 45, intensity_mm_h: 240 }],
  });
  const truncated = resampleRainMm(rain, 2, 0.5);
  expect(Array.from(truncated)).toEqual([1, 1.5]);
  const full = resampleRainMm(rain, 5, 0.5);
  expect(Array.from(full)).toEqual([1, 1.5, 2, 1, 0]);
  expect(full.reduce((sum, depth) => sum + depth, 0)).toBe(totalDepthMm(rain));
  expect(Array.from(resampleRainMm(rain, 2, 2))).toEqual([5.5, 0]);
});

it("differentiates cumulative curve-number runoff, including the abstraction threshold", () => {
  const rain = [0, 12.7, 25.4, 0, 76.2];
  // NEH-630 ch. 10, eqs. 10-9, 10-10 and 10-12. Tabulate the closed
  // form in inches from cumulative storm depths of P = 0, 0.5, 1.5, 1.5, 4.5.
  const cumulativeInches = [0, 0.5, 1.5, 1.5, 4.5];
  for (const { curveNumber, initialAbstractionRatio, retentionInches } of [
    { curveNumber: 80, initialAbstractionRatio: 0.2, retentionInches: 2.5 },
    { curveNumber: 1000 / 13, initialAbstractionRatio: 0, retentionInches: 3 },
    { curveNumber: 50, initialAbstractionRatio: 0.1, retentionInches: 10 },
  ]) {
    const { excessMm, lossesMm } = applyLossesMm(rain, 30, {
      method: "scs-cn", curveNumber, initialAbstractionRatio,
    });
    let previousInches = 0;
    cumulativeInches.forEach((depthInches, i) => {
      const available = Math.max(0, depthInches - initialAbstractionRatio * retentionInches);
      const runoffInches = available ** 2 / (available + retentionInches);
      const expected = (runoffInches - previousInches) * 25.4;
      if (expected === 0) expect(excessMm[i]).toBe(0);
      else expect(Math.abs(excessMm[i] / expected - 1)).toBeLessThanOrEqual(1e-10);
      expect(lossesMm[i]).toBeGreaterThanOrEqual(0);
      expect(excessMm[i] + lossesMm[i]).toBeCloseTo(rain[i], 12);
      previousInches = runoffInches;
    });
  }
});

it("passes every block through at curve number 100", () => {
  const rain = Object.freeze([0, 1, 7.25, 0]);
  const { excessMm, lossesMm } = applyLossesMm(rain, 5, {
    method: "scs-cn", curveNumber: 100, initialAbstractionRatio: 0.2,
  });
  expect(Array.from(excessMm)).toEqual(rain);
  expect(Array.from(lossesMm)).toEqual([0, 0, 0, 0]);
});

it("fills the initial loss before applying the constant rate, independent of aligned subdivisions", () => {
  const loss = { method: "initial-constant", initialLossMm: 3, constantRateMmH: 4 } as const;
  const coarse = applyLossesMm([1, 4, 1, 0], 30, loss);
  // The second block fills the remaining 2 mm in 15 minutes, leaving 15
  // minutes for constant loss. The third block is weaker than the loss rate.
  expect(Array.from(coarse.excessMm)).toEqual([0, 1, 0, 0]);
  expect(Array.from(coarse.lossesMm)).toEqual([1, 3, 1, 0]);
  const fine = applyLossesMm([0.5, 0.5, 2, 2, 0.5, 0.5, 0, 0], 15, loss);
  expect(Array.from(fine.excessMm)).toEqual([0, 0, 0, 1, 0, 0, 0, 0]);
  expect(Array.from(fine.lossesMm)).toEqual([0.5, 0.5, 2, 1, 0.5, 0.5, 0, 0]);
});
