import { expect, it } from "vitest";
import { hydroStepCount, parseHydroCase, type HydroControl, type HydroRouting } from "../src/hydro/case";
import { applyLossesMm, resampleRainMm } from "../src/hydro/losses";
import { runHydroNetwork } from "../src/hydro/network";
import { transformExcessMm } from "../src/hydro/transform";

function networkCase(
  routing: HydroRouting,
  control: HydroControl = { start: "2026-01-01T00:00:00Z", end: "2026-01-01T00:30:00Z", timeStepMinutes: 10 },
) {
  const subbasin = {
    kind: "subbasin", areaKm2: 1, hyetograph: "rain",
    loss: { method: "scs-cn", curveNumber: 100 },
    transform: { method: "scs-uh", timeOfConcentrationMinutes: 30 },
    baseflow: { method: "none" },
  };
  return parseHydroCase({
    kind: "event-hydrology", version: 0, name: "Network", provenance: "Synthetic case",
    control,
    hyetographs: [{
      id: "rain", name: "Rain",
      data: { version: 0, source: "Synthetic rain", durationS: 1800, series: [{ t_s: 0, intensity_mm_h: 20 }] },
    }],
    elements: [
      { kind: "outlet", id: "outlet", name: "Outlet" },
      { kind: "reach", id: "main", name: "Main reach", downstream: "outlet", routing },
      { kind: "junction", id: "join", name: "Confluence", downstream: "main" },
      { ...subbasin, id: "lower", name: "Lower basin", downstream: "join" },
      { kind: "reach", id: "lag", name: "Lag reach", downstream: "join", routing: { method: "lag", lagMinutes: 5 } },
      { ...subbasin, id: "upper", name: "Upper basin", downstream: "lag" },
    ],
    scenarios: [{
      id: "alternate", name: "Alternate",
      overrides: [{ element: "main", routing: { method: "lag", lagMinutes: 0 } }],
    }],
  });
}

const subbasinOutflowsM3s = new Map([
  ["upper", [2, 6, 10, 14]],
  ["lower", [1, 3, 5, 7]],
]);

it("routes out-of-order elements through reaches and a confluence and conserves volume to 0.5%", () => {
  const result = runHydroNetwork(networkCase({
    method: "muskingum", k: { value: 10, unit: "minutes" }, x: 0.5, subreaches: 1,
  }), subbasinOutflowsM3s);

  // The first reach shifts by half a step and the main reach shifts by one.
  expect(Object.fromEntries(result.elements)).toEqual({
    upper: { inflowM3s: [0, 0, 0, 0], outflowM3s: [2, 6, 10, 14] },
    lower: { inflowM3s: [0, 0, 0, 0], outflowM3s: [1, 3, 5, 7] },
    lag: { inflowM3s: [2, 6, 10, 14], outflowM3s: [2, 4, 8, 12], storageChangeM3: 3_000 },
    join: { inflowM3s: [3, 7, 13, 19], outflowM3s: [3, 7, 13, 19] },
    main: { inflowM3s: [3, 7, 13, 19], outflowM3s: [3, 3, 7, 13], storageChangeM3: 7_800 },
    outlet: { inflowM3s: [3, 3, 7, 13], outflowM3s: [3, 3, 7, 13] },
  });
  expect(result.elements.get("upper")?.outflowM3s).not.toBe(subbasinOutflowsM3s.get("upper"));
  expect(result.warnings).toEqual([]);

  const outlet = result.elements.get("outlet")!;
  const outletVolumeM3 = (outlet.outflowM3s[0] / 2 + outlet.outflowM3s[1]
    + outlet.outflowM3s[2] + outlet.outflowM3s[3] / 2) * 600;
  const storageChangeM3 = result.elements.get("lag")!.storageChangeM3!
    + result.elements.get("main")!.storageChangeM3!;
  // Trapezoidal volume of the two supplied subbasin outflows is 14,400 + 7,200 m³.
  expect(Math.abs(21_600 - outletVolumeM3 - storageChangeM3) / 21_600).toBeLessThanOrEqual(0.005);
});

it("attaches the originating reach ID to routing warnings", () => {
  const result = runHydroNetwork(networkCase({
    method: "muskingum", k: { value: 30, unit: "minutes" }, x: 0.5, subreaches: 1,
  }), subbasinOutflowsM3s);

  expect(result.warnings).toEqual([{
    elementId: "main", code: "muskingum-stability",
    minTimeStepMinutes: 30, timeStepMinutes: 10, maxTimeStepMinutes: 30,
  }]);
});

it("routes all samples with an hour-only offset and sub-millisecond comma fractions", () => {
  const hydroCase = networkCase({ method: "lag", lagMinutes: 0 }, {
    start: "2026-01-01T03:00:00,0001+03",
    end: "2026-01-01T00:00:00,00028Z",
    timeStepMinutes: 0.000001,
  });

  const result = runHydroNetwork(hydroCase, subbasinOutflowsM3s);

  // The duration is three 60 µs steps. The upper flow stays at 2 m³/s because its lag exceeds the duration.
  expect(result.elements.get("outlet")?.outflowM3s).toEqual([3, 5, 7, 9]);
});

it("matches rain-to-outlet storage to the independently drained outlet tail", () => {
  const stepMinutes = 2;
  const subbasin = { kind: "subbasin", hyetograph: "rain", baseflow: { method: "none" } };
  const input = {
    kind: "event-hydrology", version: 0, name: "Rain-to-outlet event", provenance: "Synthetic case",
    control: { start: "2026-01-01T00:00:00Z", timeStepMinutes: stepMinutes },
    hyetographs: [{
      id: "rain", name: "Rain",
      data: {
        version: 0, source: "Synthetic rain", durationS: 720,
        series: [{ t_s: 0, intensity_mm_h: 120 }, { t_s: 360, intensity_mm_h: 60 }],
      },
    }],
    elements: [
      {
        ...subbasin, id: "upper", name: "Upper basin", areaKm2: 3, downstream: "lag",
        loss: { method: "scs-cn", curveNumber: 90 },
        transform: { method: "scs-uh", timeOfConcentrationMinutes: 30 },
      },
      {
        ...subbasin, id: "lower", name: "Lower basin", areaKm2: 1, downstream: "join",
        loss: { method: "initial-constant", initialLossMm: 2, constantRateMmH: 6 },
        transform: { method: "clark", timeOfConcentrationMinutes: 14, storageCoefficientMinutes: 8 },
      },
      { kind: "reach", id: "lag", name: "Lag reach", downstream: "join", routing: { method: "lag", lagMinutes: 3 } },
      { kind: "junction", id: "join", name: "Confluence", downstream: "main" },
      {
        kind: "reach", id: "main", name: "Main reach", downstream: "outlet",
        routing: { method: "muskingum", k: { value: 4, unit: "minutes" }, x: 0.2, subreaches: 1 },
      },
      { kind: "outlet", id: "outlet", name: "Outlet" },
    ],
    scenarios: [],
  };

  function run(end: string) {
    const hydroCase = parseHydroCase({ ...input, control: { ...input.control, end } });
    const steps = hydroStepCount(hydroCase.control);
    const subbasinFlows = new Map<string, Float64Array>();
    let excessVolumeM3 = 0;
    let reportedStorageM3 = 0;
    for (const element of hydroCase.elements) {
      if (element.kind !== "subbasin") continue;
      const rain = hydroCase.hyetographs.find(({ id }) => id === element.hyetograph)!;
      const rainMm = resampleRainMm(rain.data, steps, stepMinutes);
      const { excessMm, lossesMm } = applyLossesMm(rainMm, stepMinutes, element.loss);
      const transformed = transformExcessMm(excessMm, stepMinutes, element.areaKm2, element.transform);
      expect(transformed.warnings).toEqual([]);
      subbasinFlows.set(element.id, transformed.flowM3s);
      excessVolumeM3 += rainMm.reduce((sum, rain, i) => sum + rain - lossesMm[i], 0) * element.areaKm2 * 1_000;
      reportedStorageM3 += transformed.remainingVolumeM3;
    }

    const network = runHydroNetwork(hydroCase, subbasinFlows);
    expect(network.warnings).toEqual([]);
    for (const { storageChangeM3 } of network.elements.values()) {
      reportedStorageM3 += storageChangeM3 ?? 0;
    }
    return { outletM3s: network.elements.get("outlet")!.outflowM3s, excessVolumeM3, reportedStorageM3 };
  }

  const event = run("2026-01-01T00:24:00Z");
  const drained = run("2026-01-01T06:00:00Z");
  const volumeM3 = (flowM3s: number[]) => flowM3s.slice(1).reduce(
    (sum, flow, i) => sum + (flowM3s[i] + flow) * stepMinutes * 30, 0,
  );
  const drainedTailM3 = volumeM3(drained.outletM3s.slice(event.outletM3s.length - 1));

  expect(volumeM3(drained.outletM3s.slice(-16)) / event.excessVolumeM3).toBeLessThan(1e-9);
  expect(drainedTailM3 / event.excessVolumeM3).toBeGreaterThan(0.05);
  expect(Math.abs((volumeM3(event.outletM3s) + drainedTailM3) / event.excessVolumeM3 - 1))
    .toBeLessThanOrEqual(0.005);
  expect(Math.abs(event.reportedStorageM3 / drainedTailM3 - 1)).toBeLessThanOrEqual(0.005);
});
