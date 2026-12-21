import { describe, expect, it } from "vitest";
import {
  HYDRO_RUN_LIMITS, parseHydroCase, resolveHydroScenario, runHydroCase, serializeHydroCase,
} from "../src/hydro";

const basin = {
  kind: "subbasin", id: "basin", name: "Basin", areaKm2: 1, downstream: "reach", hyetograph: "rain",
  loss: { method: "initial-constant", initialLossMm: 1, constantRateMmH: 0 },
  transform: { method: "scs-uh", timeOfConcentrationMinutes: 50 },
  baseflow: { method: "constant", dischargeM3s: 2 },
} as const;
const reach = { kind: "reach", id: "reach", name: "Reach", downstream: "out", routing: { method: "lag", lagMinutes: 60 } };
const outlet = { kind: "outlet", id: "out", name: "Outlet" };
const rain = { version: 0, source: "Synthetic", period: "", durationS: 3600 };
const input = {
  kind: "event-hydrology", version: 0, name: "One hour", provenance: "Hand calculation",
  control: { start: "2026-01-01T00:00Z", end: "2026-01-01T01:00Z", timeStepMinutes: 60 },
  hyetographs: [
    { id: "rain", name: "Rain", data: { ...rain, series: [{ t_s: 0, intensity_mm_h: 2 }] } },
    { id: "wet", name: "Wet", data: { ...rain, series: [{ t_s: 0, intensity_mm_h: 10 }] } },
  ],
  elements: [outlet, reach, basin],
  scenarios: [{ id: "wet", name: "Wet", overrides: [{ element: "basin", hyetograph: "wet",
    loss: { method: "scs-cn", curveNumber: 100 } }] }],
};

describe("event hydrology run", () => {
  it("resolves whole scenario blocks and rejects unknown ids without changing the base", () => {
    const hydroCase = parseHydroCase({ ...input, elements: [outlet, reach, {
      ...basin, loss: { method: "scs-cn", curveNumber: 50, initialAbstractionRatio: 0.1 },
    }] });
    const before = serializeHydroCase(hydroCase);
    const { hydroCase: resolved, scenario } = resolveHydroScenario(hydroCase, "wet");
    expect(scenario).toEqual({ id: "wet", name: "Wet" });
    expect(resolved.elements[2]).toEqual({
      ...hydroCase.elements[2], loss: { method: "scs-cn", curveNumber: 100, initialAbstractionRatio: 0.2 }, hyetograph: "wet",
    });
    expect(resolved.elements.slice(0, 2)).toEqual(hydroCase.elements.slice(0, 2));
    const wet = runHydroCase(hydroCase, "wet").elements.get("basin");
    const base = runHydroCase(hydroCase).elements.get("basin");
    if (wet?.kind !== "subbasin" || base?.kind !== "subbasin") throw new Error("Expected subbasins");
    expect(wet.summary.excessDepthMm).toBe(10);
    expect(base.summary.excessDepthMm).toBe(0);
    expect(serializeHydroCase(hydroCase)).toBe(before);
    expect(() => runHydroCase(hydroCase, "absent")).toThrow(expect.objectContaining({ code: "HYDRO_UNKNOWN_SCENARIO" }));
  });

  it("returns aligned interval depths and instantaneous flows", () => {
    const result = runHydroCase(parseHydroCase(input));
    const upstream = result.elements.get("basin");
    if (upstream?.kind !== "subbasin") throw new Error("Expected subbasin");
    // One hour at 2 mm/h minus 1 mm initial loss leaves 1000 m³ over 1 km².
    // Tp = 30 + 0.6 × 50 = 60 min. Interior UH ordinates at 1, 2, 3 and 4 Tp
    // sum to 1 + 0.28 + 0.055 + 0.011 = 1.346, giving this first sample.
    const directM3s = 1000 / (3600 * 1.346);
    expect(result.scenario).toBeNull();
    expect(result.timesMinutes).toEqual([0, 60]);
    expect([...upstream.rainMm]).toEqual([2]);
    expect([...upstream.lossesMm]).toEqual([1]);
    expect([...upstream.excessMm]).toEqual([1]);
    expect([...upstream.directRunoffM3s][1]).toBeCloseTo(directM3s, 14);
    expect([...upstream.baseflowM3s]).toEqual([2, 2]);
    expect(upstream.outflowM3s[1]).toBeCloseTo(2 + directM3s, 14);
    expect(result.elements.get("reach")?.inflowM3s).toEqual(upstream.outflowM3s);
    expect(result.elements.get("out")?.outflowM3s).toEqual([2, 2]);
  });

  it("summarizes first peaks, dry elements, contributing area and trapezoidal volumes", () => {
    const result = runHydroCase(parseHydroCase(input));
    const upstream = result.elements.get("basin");
    if (upstream?.kind !== "subbasin") throw new Error("Expected subbasin");
    const { summary } = upstream;
    // The first runoff trapezoid is half of (1000 / 1.346) m³.
    const directVolumeM3 = 500 / 1.346;
    expect(summary).toMatchObject({
      timeToPeakMinutes: 60, contributingAreaKm2: 1,
      rainDepthMm: 2, lossDepthMm: 1, excessDepthMm: 1, baseflowVolumeM3: 7200,
    });
    expect(summary.directRunoffVolumeM3).toBeCloseTo(directVolumeM3, 9);
    expect(summary.outflowVolumeM3).toBeCloseTo(7200 + directVolumeM3, 9);
    expect(summary.peakM3s).toBeCloseTo(2 + directVolumeM3 / 1800, 14);
    expect(result.elements.get("out")?.summary).toEqual({
      peakM3s: 2, timeToPeakMinutes: 0, contributingAreaKm2: 1, outflowVolumeM3: 7200,
    });
    const dry = parseHydroCase({ ...input, elements: [outlet, reach, {
      ...basin, loss: { ...basin.loss, initialLossMm: 2 }, baseflow: { method: "none" },
    }] });
    expect(runHydroCase(dry).elements.get("out")?.summary).toMatchObject({ peakM3s: 0, timeToPeakMinutes: null });
  });

  it("closes the outlet balance and reports a numerical imbalance above 0.5 percent", () => {
    const { balance, warnings } = runHydroCase(parseHydroCase(input));
    expect(balance).toMatchObject({ excessVolumeM3: 1000, baseflowVolumeM3: 7200, outletVolumeM3: 7200 });
    expect(balance.reachStorageChangeM3).toBeCloseTo(500 / 1.346, 9);
    expect(balance.transformRemainingVolumeM3).toBeCloseTo(1000 - 500 / 1.346, 9);
    expect(balance.relativeError).toBeLessThan(1e-12);
    expect(warnings).not.toContainEqual(expect.objectContaining({ code: "mass-balance" }));

    // At this extreme K the recursive weights round to -1, 1 and 1,
    // so nonzero integrated storage can no longer be resolved from endpoint flows.
    const unstable = parseHydroCase({ ...input, elements: [outlet, basin, { ...reach,
      routing: { method: "muskingum", k: { value: 1e20, unit: "minutes" }, x: 0.5, subreaches: 1 },
    }] });
    const failed = runHydroCase(unstable);
    expect(failed.balance.relativeError).toBeGreaterThan(0.005);
    expect(failed.warnings).toContainEqual({ code: "mass-balance", relativeError: failed.balance.relativeError });
  });

  it("preserves transform and reach warning evidence and flags remaining event volume", () => {
    const hydroCase = parseHydroCase({ ...input, elements: [outlet, basin, { ...reach,
      routing: { method: "muskingum", k: { value: 60, unit: "hours" }, x: 0.4, subreaches: 2 },
    }] });
    expect(runHydroCase(hydroCase).warnings).toEqual(expect.arrayContaining([
      { elementId: "basin", code: "uh-time-step-too-coarse", stepMinutes: 60, limitMinutes: 15 },
      { elementId: "reach", code: "muskingum-stability", timeStepMinutes: 60, minTimeStepMinutes: 1440, maxTimeStepMinutes: 2160 },
      expect.objectContaining({ code: "event-not-receded" }),
    ]));
  });

  it("accepts the step and weighted-work limits inclusively and rejects the first excess", () => {
    const atStepLimit = (steps: number) => parseHydroCase({ ...input, control: {
      ...input.control, end: new Date(Date.parse(input.control.start) + steps * 60_000).toISOString(), timeStepMinutes: 1,
    } });
    const atWorkLimit = (subreaches: number) => parseHydroCase({ ...input, elements: [outlet, basin, { ...reach,
      routing: { method: "muskingum", k: { value: subreaches, unit: "hours" }, x: 0, subreaches },
    }] });
    expect(runHydroCase(atStepLimit(HYDRO_RUN_LIMITS.maxSteps)).timesMinutes).toHaveLength(HYDRO_RUN_LIMITS.maxSteps + 1);
    const tooManySteps = atStepLimit(HYDRO_RUN_LIMITS.maxSteps + 1);
    expect(() => runHydroCase(parseHydroCase(serializeHydroCase(tooManySteps))))
      .toThrow(expect.objectContaining({ code: "HYDRO_STEP_LIMIT" }));
    expect(runHydroCase(atWorkLimit(HYDRO_RUN_LIMITS.maxWork - 2)).timesMinutes).toHaveLength(2);
    expect(() => runHydroCase(atWorkLimit(HYDRO_RUN_LIMITS.maxWork - 1)))
      .toThrow(expect.objectContaining({ code: "HYDRO_WORK_LIMIT" }));
    const scenarioOverLimit = parseHydroCase({ ...input, scenarios: [{ id: "costly", name: "Costly", overrides: [
      { element: "reach", routing: { method: "muskingum", k: { value: 1, unit: "hours" }, x: 0, subreaches: HYDRO_RUN_LIMITS.maxWork } },
    ] }] });
    expect(runHydroCase(scenarioOverLimit).timesMinutes).toHaveLength(2);
    expect(() => runHydroCase(scenarioOverLimit, "costly")).toThrow(expect.objectContaining({ code: "HYDRO_WORK_LIMIT" }));
  });

  it("runs a 50-element week at one minute and closes its balance", () => {
    const basins = Array.from({ length: 47 }, (_, i) => ({
      ...basin, id: `basin-${i}`, downstream: "junction",
    }));
    const hydroCase = parseHydroCase({ ...input, scenarios: [],
      elements: [outlet, reach, { kind: "junction", id: "junction", name: "Junction", downstream: "reach" }, ...basins],
      control: { ...input.control, end: "2026-01-08T00:00Z", timeStepMinutes: 1 },
    });
    const start = performance.now();
    const result = runHydroCase(hydroCase);
    console.info(`7-day, 50-element run: ${(performance.now() - start).toFixed(1)} ms, relative error ${result.balance.relativeError}`);
    expect(result.elements.size).toBe(50);
    expect(result.timesMinutes).toHaveLength(10081);
    expect(result.elements.get("out")?.summary.contributingAreaKm2).toBe(47);
    expect(result.balance.excessVolumeM3).toBeCloseTo(47_000, 8);
    expect(result.balance.relativeError).toBeLessThanOrEqual(0.005);
    expect(result.warnings).toEqual([]);
  });

  it("runs identically before and after saving and loading base and all scenarios", () => {
    const original = parseHydroCase(input);
    const loaded = parseHydroCase(serializeHydroCase(original));
    for (const scenarioId of [undefined, ...original.scenarios.map(({ id }) => id)]) {
      expect(runHydroCase(loaded, scenarioId)).toEqual(runHydroCase(original, scenarioId));
    }
  });
});
