import { expect, it } from "vitest";
import { alternatingBlockStorm, estimateTimeOfConcentration, measureBasin, rationalPeakDischargeM3s } from "../src/hydro";
import { buildDesignStorm, calculateConcentration, calculateRational, createMorphometryController,
  geometryTask, MAX_GEOMETRY_BYTES, type GeometryTask, type GeometryReply } from "../src/results/hydro-tools";

const storm = {
  durations: "5 10 15", years: "10 25", intensities: "60 72\n48 60\n40 50",
  source: "Example IDF", period: "1981–2010", block: "5", total: "15", returnPeriod: "25",
};

it("builds a module-identical storm and rejects extrapolation and untabulated periods", () => {
  const expected = alternatingBlockStorm({
    durationsMinutes: [5, 10, 15], returnPeriodsYears: [10, 25], intensitiesMmH: [[60, 72], [48, 60], [40, 50]],
    source: storm.source, period: storm.period,
  }, 5, 15, 25);
  expect(buildDesignStorm(storm)).toEqual(expected);
  expect(() => buildDesignStorm({ ...storm, total: "20" })).toThrow(expect.objectContaining({ code: "IDF_DURATION_OUT_OF_RANGE" }));
  expect(() => buildDesignStorm({ ...storm, returnPeriod: "20" })).toThrow(expect.objectContaining({ code: "IDF_RETURN_PERIOD_UNAVAILABLE" }));
});

it("keeps separate lengths and passes California measurements in their printed units", () => {
  const results = calculateConcentration({ kirpichLength: "800", kirpichSlope: "0,04", californiaLength: "1",
    californiaRelief: "250", temezLength: "1300", temezSlope: "0.03", flowPathLengthM: "2000",
    meanBasinSlopeMPerM: "0.08", curveNumber: "75" });
  const expected = estimateTimeOfConcentration({
    mainChannelLengthM: 800, channelSlopeMPerM: 0.04, longestWatercourseLengthM: 1609.344,
    basinReliefToOutletM: 76.2, flowPathLengthM: 2000, meanBasinSlopeMPerM: 0.08, curveNumber: 75,
  });
  expect(results.kirpich).toEqual(expected.kirpich);
  expect(results["california-culverts"]).toEqual(expected["california-culverts"]);
  expect(results["nrcs-lag"]).toEqual(expected["nrcs-lag"]);
  expect(results.temez).toEqual(estimateTimeOfConcentration({ mainChannelLengthM: 1300, channelSlopeMPerM: 0.03 }).temez);
  expect(results.giandotti.missingInputs).toContain("mainChannelLengthM");
});

it("exports the independent rational check with its inputs and rejects an invalid coefficient", () => {
  const result = calculateRational({ coefficient: "0.6", intensity: "32", area: "2" });
  expect(result).toEqual({ coefficient: 0.6, intensity: 32, area: 2, peak: rationalPeakDischargeM3s(0.6, 32, 2) });
  expect(() => calculateRational({ coefficient: "1.2", intensity: "32", area: "2" }))
    .toThrow(expect.objectContaining({ code: "RATIONAL_INPUT_INVALID" }));
});

const polygon = { type: "Polygon", coordinates: [[[-70, -38], [-69.99, -38], [-69.99, -37.99], [-70, -38]]] } as const;
const geometry = { ...polygon, coordinates: polygon.coordinates.map(ring => ring.map(([x,y]) => [x,y] as [number, number])) };

it("imports and measures geometry using the core functions", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify({ type: "Feature", properties: { area: 900 }, geometry })).buffer;
  const imported = await geometryTask({ kind: "import", bytes, name: "basin.geojson" });
  if (imported.kind !== "features") throw new Error("Expected features");
  expect(imported.features[0].attributes).toEqual({ area: 900 });
  expect(await geometryTask({ kind: "measure", geometry: imported.features[0].geometry }))
    .toEqual({ kind: "measurement", measurement: { kind: "basin", values: measureBasin(geometry) } });
});

it("checks file size and ignores worker replies after cancellation", async () => {
  const pending: Array<{ task: GeometryTask; signal: AbortSignal; resolve: (reply: GeometryReply) => void }> = [];
  const controller = createMorphometryController((task, signal) =>
    new Promise(resolve => pending.push({ task, signal, resolve })));
  await controller.load({ name: "big.geojson", size: MAX_GEOMETRY_BYTES + 1, arrayBuffer: async () => { throw new Error("read"); } });
  expect(controller.state.issue).toBe("size-limit");
  const loading = controller.load({ name: "one.geojson", size: 1, arrayBuffer: async () => new ArrayBuffer(1) });
  await Promise.resolve();
  controller.cancel();
  expect(pending[0].signal.aborted).toBe(true);
  pending[0].resolve({ kind: "features", features: [{ name: "Late", geometry, attributes: {} }] });
  await loading;
  expect(controller.state.features).toEqual([]);
});

it("measures a bounded DEM window with provenance and rejects missing tiles", async () => {
  const { morphometryDemWindow, outletPosition } = await import("../src/results/hydro-tools");
  const outlet = outletPosition("-69,993", "-37.996")!;
  const dem = {
    width: 6, height: 6, elevation: Float64Array.from({ length: 36 }, (_, i) => 100 + i),
    nodataValue: null, nodataCount: 0, crs: { epsg: 4326, kind: "geographic" as const },
    geotransform: { originX: -70.01, originY: -37.98, pixelWidth: 0.005, pixelHeight: 0.005 },
    rasterType: "area" as const, source: { name: "Test DEM", attribution: "Test", period: "2000", verified: false },
  };
  const request = { kind: "measure" as const, geometry, elevation: { outlet } };
  const bbox = morphometryDemWindow(geometry, outlet);
  expect(bbox.west).toBeLessThan(-70);
  expect(bbox.east).toBeGreaterThan(-69.99);
  expect(bbox.north).toBeGreaterThan(-37.99);
  await expect(geometryTask(request, dem))
    .resolves.toEqual({ kind: "measurement", measurement: { kind: "basin", values: measureBasin(geometry, { dem, outlet }) } });
  await expect(geometryTask(request)).rejects.toMatchObject({ code: "DEM_UNAVAILABLE" });
  await expect(geometryTask(request, { ...dem, missingTiles: ["missing"] }))
    .rejects.toMatchObject({ code: "DEM_UNAVAILABLE" });
  expect(() => outletPosition("-69.9", "")).toThrow(expect.objectContaining({ code: "DEM_OUTLET" }));
});

it("rejects an IDF storm above the simulator block limit before allocating blocks", () => {
  expect(() => buildDesignStorm({
    ...storm, durations: "1 1000000000", years: "25", intensities: "10\n10", block: "1", total: "1000000000",
  })).toThrow(expect.objectContaining({ code: "STORM_BLOCK_LIMIT" }));
});

it("copies measured basin values and only the explicitly chosen channel definition", async () => {
  const { basinConcentrationInputs, channelConcentrationInputs } = await import("../src/results/hydro-tools");
  expect(basinConcentrationInputs({ basinAreaKm2: 2, perimeterM: 500, basinReliefToOutletM: 76.2, issues: [] }))
    .toEqual({ basinAreaKm2: "2", californiaRelief: "250" });
  expect(channelConcentrationInputs({ mainChannelLengthM: 300, channelSlopeMPerM: 0.02, issues: [] }, "temez"))
    .toEqual({ temezLength: "300", temezSlope: "0.02" });
});

it("replaces the fields of each copied group without borrowing values from previous geometry", async () => {
  const { replaceConcentrationGeometry } = await import("../src/results/hydro-tools");
  const draft = { temezSlope: "0.02", californiaLength: "1" };
  replaceConcentrationGeometry(draft, "basin", {
    basinAreaKm2: "2", meanElevationAboveOutletM: "70", californiaRelief: "250", meanBasinSlopeMPerM: "0.06",
  });
  replaceConcentrationGeometry(draft, "kirpich", { kirpichLength: "800", kirpichSlope: "0.05" });
  expect(replaceConcentrationGeometry(draft, "basin", { basinAreaKm2: "3" })).toEqual(["basinAreaKm2"]);
  expect(replaceConcentrationGeometry(draft, "kirpich", { kirpichLength: "950" })).toEqual(["kirpichLength"]);
  expect(draft).toEqual({ basinAreaKm2: "3", kirpichLength: "950", californiaLength: "1", temezSlope: "0.02" });
});
