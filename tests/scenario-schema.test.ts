import { readdirSync, readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";
import { writeArrayBuffer } from "geotiff";
import { expect, it } from "vitest";
import { buildScenario } from "../src/scenario/build";
import { parseScenario } from "../src/scenario/schema";

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

// Series use a different schema for their first item and allow more items.
const ajv = new Ajv2020({ strictTuples: false });
const schemas = [0, 1].map((version) =>
  ajv.compile(readJson(`schemas/scenario.v${version}.schema.json`) as object));

const synthetic = "caso sintético";
const input = {
  version: 1,
  name: "Synthetic catchment",
  terrain: {
    dem: { uri: "dem", source: { name: synthetic, attribution: synthetic,
      period: synthetic, verified: false } },
    catchment: { type: "Polygon", coordinates: [[
      [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99],
      [-68.11, -38.99], [-68.11, -39.01],
    ]] },
    catchmentSource: synthetic,
    catchmentPeriod: synthetic,
    cellSize: 300,
  },
  manning: { kind: "constant", n: 0.03, source: synthetic, period: synthetic },
  storm: { version: 0, source: synthetic, period: synthetic, durationS: 10,
    series: [{ t_s: 0, intensity_mm_h: 36 }] },
  output: { times_s: [0, 10] },
};
const inflow = {
  type: "inflow", start: 0, end: 1,
  hydrograph: [{ time: 0, value: 1 }, { time: 10, value: 0 }],
  source: synthetic, period: synthetic,
};

const scenarioExamples = readdirSync("schemas/examples")
  .filter((file) => file.startsWith("scenario-") && file.endsWith(".json"));
const parserOnlyExamples = [
  ["scenario-parser-only-output-time-order.json", "output.times_s[1] must increase"],
  ["scenario-parser-only-storm-duration.json", "storm.series[1].t_s must be less than durationS"],
  ["scenario-parser-only-duplicate-point-id.json", "output.points[1].id must be unique"],
  ["scenario-parser-only-inflow-segment.json", "boundaries.left must have integer indices with 0 <= start < end"],
  ["scenario-parser-only-inflow-time-order.json", "boundaries.left.hydrograph[2].time must increase"],
] as const;

it("validates every structural scenario example with both validators", () => {
  const files = scenarioExamples.filter((file) => !file.startsWith("scenario-parser-only-"));
  expect(files).toEqual(expect.arrayContaining([
    "scenario-v0.json", "scenario-v1-minimal.json", "scenario-v1-full.json",
  ]));
  expect(files.some((file) => file.startsWith("scenario-invalid-"))).toBe(true);
  for (const file of files) {
    const data = readJson(`schemas/examples/${file}`) as { version: 0 | 1 };
    const validate = schemas[data.version];
    if (file.startsWith("scenario-invalid-")) {
      expect(validate(data), file).toBe(false);
      expect(() => parseScenario(data), file).toThrow(RangeError);
    } else {
      expect(validate(data), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true);
      expect(parseScenario(data).sourceVersion, file).toBe(data.version);
    }
  }
});

it("lists the expected parser error for every parser-only example", () => {
  expect(scenarioExamples.filter((file) => file.startsWith("scenario-parser-only-")).sort())
    .toEqual(parserOnlyExamples.map(([file]) => file).sort());
});

it.each(parserOnlyExamples)("accepts the structure of %s and rejects its semantics", (file, error) => {
  const data = readJson(`schemas/examples/${file}`) as { version: 0 | 1 };
  const validate = schemas[data.version];
  expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  expect(() => parseScenario(data)).toThrow(new RangeError(error));
});

const legacyPaths = [
  ...readdirSync("scenarios").filter((file) => file.endsWith(".json"))
    .map((file) => `scenarios/${file}`),
  "scenarios/neuquen-basin/scenario.json",
];
it.each(legacyPaths)("preserves the v0 parsed contents of %s", (path) => {
  const data = readJson(path) as Omit<typeof input, "storm"> & {
    solver?: { order?: number; cfl?: number; dryThreshold?: number };
    storm: Partial<typeof input.storm>;
  };
  const { version, sourceVersion, boundaries, output, ...rest } = parseScenario(data);
  expect(version).toBe(1);
  expect(sourceVersion).toBe(0);
  expect(boundaries).toBeUndefined();
  const { points, ...outputV0 } = output;
  expect(points).toEqual([]);
  const validate = schemas[0];
  expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  expect(JSON.parse(JSON.stringify({ ...rest, version: sourceVersion, output: outputV0 })))
    .toEqual({
      ...data,
      terrain: { ...data.terrain, catchmentPeriod: data.terrain.catchmentPeriod ?? "" },
      manning: { ...data.manning, period: data.manning.period ?? "" },
      storm: { period: "", returnPeriodYears: null, verified: false, ...data.storm },
      solver: { order: 1, cfl: 0.5, dryThreshold: 1e-6, ...data.solver },
    });
});

it.each([
  ["terrain.dem.source.attribution", {
    terrain: { ...input.terrain, dem: { ...input.terrain.dem,
      source: { ...input.terrain.dem.source, attribution: " " } } },
  }],
  ["terrain.dem.source.period", {
    terrain: { ...input.terrain, dem: { ...input.terrain.dem,
      source: { ...input.terrain.dem.source, period: "" } } },
  }],
  ["terrain.catchmentSource", { terrain: { ...input.terrain, catchmentSource: "" } }],
  ["terrain.catchmentPeriod", { terrain: { ...input.terrain, catchmentPeriod: undefined } }],
  ["manning.source", { manning: { ...input.manning, source: "" } }],
  ["manning.period", { manning: { ...input.manning, period: undefined } }],
  ["manning.raster.source", { manning: { kind: "classes", period: synthetic,
    raster: { uri: "classes", source: "" }, table: {} } }],
  ["manning.table.1.source", { manning: { kind: "classes", period: synthetic,
    raster: { uri: "classes", source: synthetic }, table: { 1: { n: 0.03, source: "" } } } }],
  ["storm.source", { storm: { ...input.storm, source: "" } }],
  ["storm.period", { storm: { ...input.storm, period: undefined } }],
  ["boundaries.left.source", { boundaries: { left: { ...inflow, source: undefined } } }],
  ["boundaries.left.period", { boundaries: { left: { ...inflow, period: "" } } }],
] as const)("requires v1 provenance at %s", (path, overrides) => {
  const data = JSON.parse(JSON.stringify({ ...input, ...overrides }));
  expect(() => parseScenario(data)).toThrow(path);
  expect(schemas[1](data)).toBe(false);
});

it("copies and freezes v1 output points and inflows", () => {
  const point = { id: "gauge", lon: -68.1, lat: -39 };
  const scenario = parseScenario({ ...input, boundaries: { left: inflow },
    output: { ...input.output, points: [point] } });
  expect(scenario).toMatchObject({ version: 1, sourceVersion: 1,
    boundaries: { left: inflow }, output: { points: [point] } });
  expect(scenario.output.points[0]).not.toBe(point);
  expect(Object.isFrozen(scenario.output.points[0])).toBe(true);
  const left = scenario.boundaries?.left;
  expect(left?.type).toBe("inflow");
  if (left?.type === "inflow") {
    expect(left.hydrograph).not.toBe(inflow.hydrograph);
    expect(Object.isFrozen(left.hydrograph[0])).toBe(true);
  }
});

it("rejects repeated output point IDs even at different locations", () => {
  expect(() => parseScenario({ ...input, output: { ...input.output, points: [
    { id: "gauge", lon: -68.1, lat: -39 },
    { id: "gauge", lon: -68.09, lat: -39 },
  ] } })).toThrow("output.points[1].id");
});

it("rejects an empty or reversed inflow segment", () => {
  expect(() => parseScenario({ ...input, boundaries: { left: { ...inflow,
    start: 1, end: 1 } } })).toThrow("boundaries.left");
});

it("rejects hydrograph times that do not strictly increase", () => {
  expect(() => parseScenario({ ...input, boundaries: { left: { ...inflow,
    hydrograph: [{ time: 0, value: 1 }, { time: 2, value: 1 }, { time: 1, value: 0 }],
  } } })).toThrow("boundaries.left.hydrograph[2].time");
});

function loadRaster() {
  const raster = writeArrayBuffer(new Float32Array(400).fill(10), {
    width: 20, height: 20, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.01, 0.01, 0],
    ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
  });
  return async () => raster;
}

it("builds a previously validated v0 scenario without treating it as v1 JSON", async () => {
  const parsed = parseScenario({ ...input, version: 0,
    manning: { ...input.manning, period: undefined } });
  const built = await buildScenario(parsed, loadRaster());
  expect(built.scenario).toEqual(parsed);
  expect(built.scenario.sourceVersion).toBe(0);
  expect(() => parseScenario({ ...parsed })).toThrow("sourceVersion is unknown");
});

it("merges explicit boundary entries and retains outlet outflow by default", async () => {
  const load = loadRaster();
  const base = await buildScenario(input, load);
  const edge = base.outlet.edge === "left" ? "right" : "left";
  const built = await buildScenario({ ...input, boundaries: { [edge]: inflow } }, load);
  expect(built.options.boundaries).toEqual({
    [base.outlet.edge]: { type: "outflow" },
    [edge]: { type: "inflow", start: inflow.start, end: inflow.end,
      hydrograph: inflow.hydrograph },
  });
  expect(built.provenance.filter((entry) => entry.input === "boundary")).toEqual([
    { input: "boundary", label: edge, source: synthetic, period: synthetic, verified: false },
  ]);
  const overridden = await buildScenario({
    ...input, boundaries: { [base.outlet.edge]: { type: "wall" } },
  }, load);
  expect(overridden.options.boundaries).toEqual({ [base.outlet.edge]: { type: "wall" } });
});

it("checks an inflow segment against the assembled grid", async () => {
  const load = loadRaster();
  const base = await buildScenario(input, load);
  await expect(buildScenario({ ...input, boundaries: { left: { ...inflow,
    end: base.grid.ny + 1,
  } } }, load)).rejects.toThrow("Invalid left inflow segment");
});
