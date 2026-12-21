import { expect, it } from "vitest";
import { addBaseflowM3s, transformExcessMm } from "../src/hydro/transform";

// NEH-630 ch. 16, Table 16-1, sampled at 0.1 Tp. At untabulated points
// the expected value is the midpoint of the two neighboring ordinates.
// https://directives.nrcs.usda.gov/sites/default/files2/1712930620/7303.pdf
const tableAtTenths = [
  0, .030, .100, .190, .310, .470, .660, .820, .930, .990,
  1, .990, .930, .860, .780, .680, .560, .460, .390, .330,
  .280, .2435, .207, .177, .147, .127, .107, .092, .077, .066,
  .055, .0475, .040, .0345, .029, .025, .021, .018, .015, .013,
  .011, .0098, .0086, .0074, .0062, .005, .004, .003, .002, .001, 0,
];

const scs = { method: "scs-uh", timeOfConcentrationMinutes: 19, lagRatio: 0.5 } as const;

function trapezoidM3(flowM3s: Float64Array, stepMinutes: number): number {
  return flowM3s.slice(1).reduce((sum, q, i) =>
    sum + 30 * stepMinutes * (q + flowM3s[i]), 0);
}

it("matches the published unit hydrograph ordinates and interpolates between them", () => {
  // A one-minute block and 9.5-minute lag place Tp at exactly 10 minutes.
  const result = transformExcessMm([1, ...Array<number>(50).fill(0)], 1, 1, scs);
  expect(result.flowM3s).toHaveLength(52);
  const peakM3s = 1000 * (result.normalizationFactorPerSecond ?? NaN);
  expect(peakM3s).toBeGreaterThan(0);
  const maxError = Math.max(...tableAtTenths.map((expected, i) =>
    Math.abs(result.flowM3s[i] / peakM3s - expected)));
  expect(maxError).toBeLessThanOrEqual(1e-3);
  expect(result.flowM3s[51]).toBe(0);
});

it("normalizes a unit excess and accounts for the unsimulated tail of shifted pulses", () => {
  const full = transformExcessMm([1, ...Array<number>(49).fill(0)], 1, 2, scs);
  const fullVolume = trapezoidM3(full.flowM3s, 1);
  expect(Math.abs(fullVolume / 2000 - 1)).toBeLessThanOrEqual(0.001);
  expect(full.remainingVolumeM3).toBeCloseTo(0, 10);

  const partial = transformExcessMm([1, 0, 2, 0], 1, 2, scs);
  expect(partial.normalizationFactorPerSecond).toBe(full.normalizationFactorPerSecond);
  // Sum the independent table's block-shifted ordinates at minutes 0–4.
  const relativeFlow = [0, 0.030, 0.100, 0.250, 0.510];
  const peak = 2000 / (60 * tableAtTenths.reduce((sum, q) => sum + q, 0));
  relativeFlow.forEach((q, i) => expect(partial.flowM3s[i]).toBeCloseTo(q * peak, 12));
  expect(partial.remainingVolumeM3).toBeCloseTo(6000 - 60 * peak * 0.635, 10);
});

it("warns only above a block duration of one quarter of the time to peak", () => {
  const atLimit = { method: "scs-uh", timeOfConcentrationMinutes: 7, lagRatio: 0.5 } as const;
  expect(transformExcessMm([1], 1, 1, atLimit).warnings).toEqual([]);
  expect(transformExcessMm([1], 2, 1, atLimit).warnings.map(({ code }) => code))
    .toEqual(["uh-time-step-too-coarse"]);
});

it("translates a uniform block through both branches of the time-area curve", () => {
  const result = transformExcessMm([1, 0, 0, 0, 0], 1, 1, {
    method: "clark", timeOfConcentrationMinutes: 4, storageCoefficientMinutes: 1,
  });
  // With Tc = 4 steps, the integrated cumulative fractions at the first
  // two boundaries are sqrt(2)/20 and (8 - sqrt(2))/20. Reflection gives
  // the last two boundaries, and the fifth boundary completes translation.
  const first = Math.SQRT2 / 20;
  const second = 0.4 - first;
  const arrived = [0, first, second, 1 - second, 1 - first, 1];
  expect(result.flowM3s).toHaveLength(6);
  expect(result.flowM3s[0]).toBe(0);
  const gain = 1 - Math.exp(-1);
  for (let i = 1; i < arrived.length; i++) {
    const translated = (result.flowM3s[i] - result.flowM3s[i - 1] * Math.exp(-1)) / gain;
    expect(translated * 60 / 1000).toBeCloseTo(arrived[i] - arrived[i - 1], 12);
  }
});

it("matches the reservoir closed form under constant inflow when Tc is shorter than a step", () => {
  const result = transformExcessMm([1, 1, 1, 1, 1], 1, 1, {
    method: "clark", timeOfConcentrationMinutes: 0.5, storageCoefficientMinutes: 2,
  });
  // The mean travel delay is Tc/2 by symmetry. Thus the first interval
  // receives 3/4 of its block and every later interval receives a full unit.
  const constantInflow = 1000 / 60;
  const firstOutflow = 0.75 * constantInflow * (1 - Math.exp(-0.5));
  for (let i = 1; i <= 5; i++) {
    const expected = constantInflow + (firstOutflow - constantInflow) * Math.exp(-(i - 1) / 2);
    expect(Math.abs(result.flowM3s[i] / expected - 1)).toBeLessThanOrEqual(1e-6);
  }
  expect(result.remainingVolumeM3).toBeGreaterThan(250);
  expect(result.remainingVolumeM3 + trapezoidM3(result.flowM3s, 1)).toBeCloseTo(5000, 10);
});

it("adds constant base flow at every sample and returns an independent copy for none", () => {
  const direct = Object.freeze([0, 2, 1]);
  const copied = addBaseflowM3s(direct, { method: "none" });
  expect(Array.from(copied)).toEqual(direct);
  copied[0] = 10;
  expect(direct[0]).toBe(0);
  const total = addBaseflowM3s(direct, { method: "constant", dischargeM3s: 0.5 });
  expect(Array.from(total)).toEqual([0.5, 2.5, 1.5]);
});
