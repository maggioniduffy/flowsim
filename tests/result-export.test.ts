import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";
import { writeArrayBuffer } from "geotiff";
import { beforeAll, expect, it } from "vitest";
import { exportResult, readSideFile } from "../src/results/export";
import { cellCentre } from "../src/results/geo";
import { pointSeries } from "../src/results/sample";
import { simulate, type RunResult } from "../src/results/simulate";
import { buildScenario, type BuiltScenario } from "../src/scenario/build";

const meta = {
  solverVersion: "0.0.0",
  commit: "synthetic-test",
  createdAt: "2026-01-01T00:00:00.000Z",
  verificationReport: { schemaVersion: 1, commitSha: "synthetic-test" },
  synthetic: true,
} as const;

let built: BuiltScenario;
let run: RunResult;

function loadRaster(elevation = new Float32Array(400).fill(10)) {
  return writeArrayBuffer(elevation, {
    width: 20, height: 20, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.01, 0.01, 0],
    ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
  });
}

beforeAll(async () => {
  built = await buildScenario({
    version: 0,
    name: "Synthetic export test",
    terrain: {
      dem: { uri: "dem", source: { name: "DEM", attribution: "Synthetic raster", period: "caso sintético", verified: false } },
      catchment: { type: "Polygon", coordinates: [[
        [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99], [-68.11, -38.99], [-68.11, -39.01],
      ]] },
      catchmentSource: "Synthetic polygon",
      catchmentPeriod: "caso sintético",
      cellSize: 300,
    },
    manning: { kind: "constant", n: 0.03, source: "Synthetic roughness", period: "caso sintético" },
    storm: { version: 0, source: "Synthetic storm", period: "caso sintético", durationS: 3,
      series: [{ t_s: 0, intensity_mm_h: 36 }] },
    output: { times_s: [0, 3] },
  }, async () => loadRaster());
  run = await simulate(built, { backend: "cpu", until: 3, snapshotIntervalS: 2 });
});

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
}

it("validates the exported JSON and the published example against the result schema", () => {
  const schema = readJson("../schemas/result.v1.schema.json") as object;
  // Plain Ajv has no date-time format plugin. The schema also constrains the timestamp pattern.
  const validate = new Ajv2020({ validateFormats: false }).compile(schema);
  const { json } = exportResult(built, run, meta);
  for (const result of [JSON.parse(JSON.stringify(json)), readJson("../schemas/examples/result-v1.json")]) {
    expect(validate(result), JSON.stringify(validate.errors)).toBe(true);
  }
  expect(validate({ ...json, provenance: [{ ...json.provenance[0], input: "boundary" }] })).toBe(true);
  expect(validate({ ...json, verificationStatus: "verified" })).toBe(false);
});

it("exports the snapped centre and the original point from the full example", async () => {
  const data = readJson("../schemas/examples/scenario-v1-full.json");
  const example = await buildScenario(data, async () => loadRaster());
  const result = await simulate(example, { backend: "cpu", until: 3, snapshotIntervalS: 2 });
  const { json } = exportResult(example, result, meta);
  const schema = readJson("../schemas/result.v1.schema.json") as object;
  const validate = new Ajv2020({ validateFormats: false }).compile(schema);
  expect(validate(json), JSON.stringify(validate.errors)).toBe(true);
  expect(json.outlet).toMatchObject({
    condition: "normalDepth", slope: 0.001, slopeSource: "scenario",
    snap: { originalLon: -68.1, originalLat: -39.011, usedLon: json.outlet.lon, usedLat: json.outlet.lat },
  });
  expect(json.outlet.snap?.distance_m).toBeGreaterThan(0);
  expect(json.outlet.snap?.distance_m).toBeLessThanOrEqual(500);
});

it("exports solver metadata, grid georeference, provenance and verification status", () => {
  const { json } = exportResult(built, run, meta);
  const { index, path, edge } = built.outlet;
  const [lon, lat] = cellCentre(built.terrain, index % built.grid.nx, Math.floor(index / built.grid.nx));
  expect(json.outlet).toEqual({ lon, lat, edge, drainCells: path.length, condition: "criticalDepth",
    slope: 0.0001, slopeSource: "fallback-critical", undrainedComponents: 0 });
  expect(json.schemaVersion).toBe(1);
  expect(json.metadata).toEqual({
    solverVersion: meta.solverVersion, commit: meta.commit, createdAt: meta.createdAt,
    verificationReport: meta.verificationReport, backend: run.backend,
    steps: run.steps, snapshotIntervalS: run.snapshotIntervalS, intervalGrown: run.intervalGrown,
  });
  expect(json.scenario).toEqual({ name: built.scenario.name, sourceVersion: 0 });
  expect(json.grid).toEqual({ ...built.grid, origin: built.terrain.origin, crs: built.terrain.crs });
  expect(json.provenance).toEqual(built.provenance);
  expect(json.verificationStatus).toBe("sin verificar para sitios reales");
  expect(json.sources).toEqual({ source: "caso sintético", period: "caso sintético" });
});

it("preserves recorded sources and periods when the run is not marked synthetic", () => {
  const { json } = exportResult(built, run, { ...meta, synthetic: false });
  for (const entry of built.provenance) {
    expect(json.sources.source).toContain(entry.source);
    expect(json.sources.period).toContain(entry.period);
  }
});

it("replaces blank provenance sources and periods in individual exported entries", () => {
  const [first, second] = built.provenance;
  const provenance = [
    { ...first, source: "", period: "Recorded period" },
    { ...second, source: "Recorded source", period: " \t" },
  ];
  const { json } = exportResult({ ...built, provenance }, run, { ...meta, synthetic: false });
  expect(json.provenance).toEqual([
    { ...provenance[0], source: "sin verificar" },
    { ...provenance[1], period: "sin verificar" },
  ]);
  expect(json.sources).toEqual({
    source: "sin verificar; Recorded source",
    period: "Recorded period; sin verificar",
  });
  expect(provenance.map(({ source, period }) => [source, period])).toEqual([
    ["", "Recorded period"],
    ["Recorded source", " \t"],
  ]);
});

it("exports every envelope and snapshot as a grid-shaped little-endian Float32 file", () => {
  const { json, files } = exportResult(built, run, meta);
  const { nx, ny } = built.grid;
  const assertFile = (ref: Parameters<typeof readSideFile>[0], path: string, units: string, values: Float32Array) => {
    expect(ref).toEqual({ path, dtype: "float32", byteOrder: "little", shape: [ny, nx], units });
    const bytes = files.get(path)!;
    expect(bytes.byteLength).toBe(4 * nx * ny);
    const view = new DataView(bytes);
    for (let i = 0; i < values.length; i++) expect(view.getFloat32(4 * i, true)).toBe(values[i]);
    expect(readSideFile(ref, bytes)).toEqual(values);
  };
  assertFile(json.envelopes.maxH, "envelopes/maxH.f32", "m", run.envelope.maxH);
  assertFile(json.envelopes.maxSpeed, "envelopes/maxSpeed.f32", "m/s", run.envelope.maxSpeed);
  assertFile(json.envelopes.maxUnitQ, "envelopes/maxUnitQ.f32", "m2/s", run.envelope.maxUnitQ);
  assertFile(json.envelopes.tMaxH, "envelopes/tMaxH.f32", "s", run.envelope.tMaxH);
  expect(json.snapshots.map(({ time_s }) => time_s)).toEqual(run.times);
  for (const [i, snapshot] of json.snapshots.entries()) {
    const dir = `snapshots/${String(i).padStart(4, "0")}`;
    assertFile(snapshot.h, `${dir}/h.f32`, "m", run.frames[i].h);
    assertFile(snapshot.hu, `${dir}/hu.f32`, "m2/s", run.frames[i].hu);
    assertFile(snapshot.hv, `${dir}/hv.f32`, "m2/s", run.frames[i].hv);
  }
  expect(files.size).toBe(4 + 3 * run.frames.length);
});

it("rejects a side file whose byte length disagrees with its shape", () => {
  const { json, files } = exportResult(built, run, meta);
  const ref = json.envelopes.maxH;
  expect(() => readSideFile(ref, files.get(ref.path)!.slice(4))).toThrow(/byte length/i);
});

it("exports depth series from pointSeries and an empty series for a point outside the grid", () => {
  const index = built.terrain.active.indexOf(1), nx = built.grid.nx;
  const [lon, lat] = cellCentre(built.terrain, index % nx, Math.floor(index / nx));
  const point = { id: "active-cell", lon, lat };
  const outside = { id: "outside", lon: 0, lat: 0 };
  const { json } = exportResult(built, run, { ...meta, points: [point, outside] });
  const series = pointSeries(run, built, lon, lat)!;
  expect(json.points).toEqual([
    { ...point, series: series.times.map((time_s, i) => ({ time_s, depth_m: series.depth[i] })) },
    { ...outside, series: [] },
  ]);
});

it("uses scenario output points by default and honors explicit metadata overrides", () => {
  const index = built.terrain.active.indexOf(1), nx = built.grid.nx;
  const [lon, lat] = cellCentre(built.terrain, index % nx, Math.floor(index / nx));
  const point = { id: "scenario-point", lon, lat };
  const builtWithPoints = {
    ...built,
    scenario: { ...built.scenario, output: { ...built.scenario.output, points: [point] } },
  };
  const { times, depth } = pointSeries(run, built, lon, lat)!;
  const series = times.map((time_s, i) => ({ time_s, depth_m: depth[i] }));
  const override = { ...point, id: "metadata-point" };

  expect(exportResult(builtWithPoints, run, meta).json.points).toEqual([{ ...point, series }]);
  expect(exportResult(builtWithPoints, run, { ...meta, points: [override] }).json.points).toEqual([
    { ...override, series },
  ]);
  expect(exportResult(builtWithPoints, run, { ...meta, points: [] }).json.points).toEqual([]);
  expect(exportResult(built, run, meta).json.points).toEqual([]);
});

it.each([
  ["solverVersion", { solverVersion: undefined }],
  ["commit", { commit: " " }],
  ["verificationReport", { verificationReport: undefined }],
  ["verificationReport.schemaVersion", { verificationReport: { schemaVersion: 2, commitSha: "synthetic-test" } }],
  ["verificationReport.commitSha", { verificationReport: { schemaVersion: 1, commitSha: undefined } }],
  ["createdAt", { createdAt: "2026-02-30T00:00:00.000Z" }],
  ["synthetic", { synthetic: "yes" }],
  ["points", { points: [{ id: "invalid", lon: 0, lat: 91 }] }],
])("rejects missing or invalid metadata in %s", (field, patch) => {
  const invalid = { ...meta, ...patch } as Parameters<typeof exportResult>[2];
  expect(() => exportResult(built, run, invalid)).toThrow(field);
});

function frictionless(version: number, explicit = false) {
  const example = JSON.parse(readFileSync("schemas/examples/scenario-v1-minimal.json", "utf8"));
  example.version = version;
  example.manning.n = 0;
  if (explicit) example.terrain.outletCondition = { kind: "normalDepth" };
  const heights = Float32Array.from({ length: 400 }, (_, k) => 10 + k % 20 + Math.floor(k / 20));
  return buildScenario(example, async () => loadRaster(heights));
}

it.each([0, 1])("runs a frictionless v%i scenario with a default critical outlet", async version => {
  const scenario = await frictionless(version);
  const { outlet } = scenario;
  expect(outlet).toMatchObject({
    condition: "criticalDepth", conditionFallback: "zero-manning", slopeSource: "dem",
  });
  expect(outlet.slope).toBeGreaterThan(0);
  expect(scenario.options.boundaries?.[outlet.edge]?.type).toBe("criticalDepth");
  const result = await simulate(scenario, { backend: "cpu", until: 10, snapshotIntervalS: 5 });
  expect(result.steps).toBeGreaterThan(0);
  expect(result.envelope.maxH[outlet.index]).toBeGreaterThan(0);
  const { json } = exportResult(scenario, result, meta);
  expect(json.outlet).toMatchObject({
    condition: "criticalDepth", conditionFallback: "zero-manning", slope: outlet.slope, slopeSource: "dem",
  });
  const schema = readJson("../schemas/result.v1.schema.json") as object;
  const validate = new Ajv2020({ validateFormats: false }).compile(schema);
  expect(validate(json), JSON.stringify(validate.errors)).toBe(true);
});

it("rejects explicit normal depth at zero Manning n with a stable code", async () => {
  await expect(frictionless(1, true)).rejects.toMatchObject({
    name: "RangeError", code: "OUTLET_ZERO_MANNING",
    message: "top normalDepth requires positive Manning n",
  });
});
