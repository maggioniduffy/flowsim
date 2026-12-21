import { expect, it } from "vitest";
import { routeHydrograph } from "../src/hydro/routing";

it("holds the initial flow before time zero and interpolates a fractional lag", () => {
  const inflowM3s = [2, 6, 10, 14];
  const result = routeHydrograph({ method: "lag", lagMinutes: 15 }, inflowM3s, 10);

  expect(result.outflowM3s).toEqual([2, 2, 4, 8]);
  expect(inflowM3s).toEqual([2, 6, 10, 14]);
  // The sampled inflow and outflow are 14,400 and 6,600 m³ respectively.
  expect(result.storageChangeM3).toBe(7_800);
  expect(result.warnings).toEqual([]);
});

it("matches the published three-subreach Muskingum example at table precision", () => {
  // PennDOT Publication 584 (2015), ch. 7, Table 7.21, metric columns,
  // time 0–10,000 s, using the exact 1,000 s travel time per subreach:
  // https://www.pa.gov/content/dam/copapwp-pagov/en/penndot/documents/public/pubsforms/publications/pub-584/june%202022-change%201.pdf
  const inflowM3s = [0, 200, 400, 300, 200, 100, 0, 0, 0, 0, 0];
  const expectedM3s = [0, 2.46, 23.82, 94.34, 201.32, 265.70, 248.52, 183.38, 106.13, 47.23, 18];
  const result = routeHydrograph(
    { method: "muskingum", k: { value: 3_000 / 3_600, unit: "hours" }, x: 0.2, subreaches: 3 },
    inflowM3s,
    1_000 / 60,
  );

  expect(result.outflowM3s).toHaveLength(expectedM3s.length);
  for (const [i, expected] of expectedM3s.entries()) {
    expect(Math.abs(result.outflowM3s[i] - expected)).toBeLessThanOrEqual(0.005);
  }
  expect(result.warnings).toEqual([]);
});

it("conserves Muskingum volume to 0.1% with nonzero initial steady flow", () => {
  // With X = 0.5 and K/subreaches = Δt, each subreach shifts by one whole step.
  const result = routeHydrograph(
    { method: "muskingum", k: { value: 20, unit: "minutes" }, x: 0.5, subreaches: 2 },
    [3, 9, 7, 5],
    10,
  );

  expect(result.outflowM3s).toEqual([3, 3, 3, 9]);
  expect(result.storageChangeM3).toBe(4_800);
  expect(result.warnings).toEqual([]);
  // Trapezoidal volumes of the input and this exact two-step shift.
  expect(Math.abs(12_000 - 7_200 - result.storageChangeM3) / 12_000).toBeLessThanOrEqual(0.001);
});

it("flags both stability bounds per subreach and retains a computed negative flow", () => {
  const routing = { method: "muskingum", k: { value: 20, unit: "minutes" }, x: 0.5, subreaches: 1 } as const;
  const shortStep = routeHydrograph(routing, [0, 6], 10);
  const longStep = routeHydrograph({ ...routing, subreaches: 2 }, [0, 6], 15);

  expect(shortStep.warnings).toEqual([{
    code: "muskingum-stability", minTimeStepMinutes: 20, timeStepMinutes: 10, maxTimeStepMinutes: 20,
  }]);
  expect(longStep.warnings).toEqual([{
    code: "muskingum-stability", minTimeStepMinutes: 10, timeStepMinutes: 15, maxTimeStepMinutes: 10,
  }]);
  expect(shortStep.outflowM3s).toEqual([0, -2]);
  expect(longStep.outflowM3s[1]).toBeCloseTo(0.24, 12);
});

it("tolerates hour conversion roundoff at a stability bound", () => {
  // Converting 31/60 hours to minutes gives 31.000000000000004 in floating point.
  const routing = { method: "muskingum", k: { value: 31 / 60, unit: "hours" }, x: 0.5, subreaches: 1 } as const;

  expect(routeHydrograph(routing, [2, 6], 31).warnings).toEqual([]);
  expect(routeHydrograph(routing, [2, 6], 31 * (1 - 2e-9)).warnings).toHaveLength(1);
  expect(routeHydrograph(routing, [2, 6], 31 * (1 + 2e-9)).warnings).toHaveLength(1);
});
