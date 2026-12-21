import { readdirSync, readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020";
import { writeArrayBuffer } from "geotiff";
import { expect, it } from "vitest";
import { DEMO_SCENARIO } from "../src/demo/demo-scenario";
import { buildScenario } from "../src/scenario/build";
import { parseScenario, validateScenario } from "../src/scenario/schema";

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
const structuralErrors: Record<string, { path: string; message: string }> = {
  "scenario-invalid-inflow-start-time.json": {
    path: "boundaries.left.hydrograph[0].time",
    message: "boundaries.left.hydrograph[0].time must be zero",
  },
  "scenario-invalid-missing-period.json": {
    path: "storm.period", message: "storm.period must be a string",
  },
  "scenario-invalid-point-id.json": {
    path: "output.points[0].id", message: "output.points[0].id must be a string",
  },
  "scenario-invalid-v0-unknown-boundary.json": {
    path: "boundaries", message: "boundaries is unknown",
  },
};
const parserOnlyExamples = [
  ["scenario-parser-only-output-time-order.json", "output.times_s[1]", "must increase"],
  ["scenario-parser-only-storm-duration.json", "storm.series[1].t_s", "must be less than durationS"],
  ["scenario-parser-only-duplicate-point-id.json", "output.points[1].id", "must be unique"],
  ["scenario-parser-only-inflow-segment.json", "boundaries.left", "must have integer indices with 0 <= start < end"],
  ["scenario-parser-only-inflow-time-order.json", "boundaries.left.hydrograph[2].time", "must increase"],
] as const;

it("validates every structural scenario example with both validators", () => {
  const files = scenarioExamples.filter((file) => !file.startsWith("scenario-parser-only-"));
  expect(files).toEqual(expect.arrayContaining([
    "scenario-v0.json", "scenario-v1-minimal.json", "scenario-v1-full.json",
  ]));
  expect(files.filter((file) => file.startsWith("scenario-invalid-")).sort())
    .toEqual(Object.keys(structuralErrors).sort());
  for (const file of files) {
    const data = readJson(`schemas/examples/${file}`) as { version: 0 | 1 };
    const validate = schemas[data.version];
    if (file.startsWith("scenario-invalid-")) {
      expect(validate(data), file).toBe(false);
      expect(() => parseScenario(data), file).toThrow(RangeError);
      expect(validateScenario(data), file).toEqual({ ok: false, errors: [structuralErrors[file]] });
    } else {
      expect(validate(data), `${file}: ${JSON.stringify(validate.errors)}`).toBe(true);
      const scenario = parseScenario(data);
      expect(scenario.sourceVersion, file).toBe(data.version);
      expect(validateScenario(data), file).toEqual({ ok: true, scenario });
    }
  }
});

it("lists the expected parser error for every parser-only example", () => {
  expect(scenarioExamples.filter((file) => file.startsWith("scenario-parser-only-")).sort())
    .toEqual(parserOnlyExamples.map(([file]) => file).sort());
});

it.each(scenarioExamples.filter((file) => /^scenario-v[01]/.test(file)))(
  "round-trips the parsed %s through JSON",
  (file) => {
    const scenario = parseScenario(readJson(`schemas/examples/${file}`));
    const wire = JSON.parse(JSON.stringify(scenario));
    expect(parseScenario(wire)).toEqual(scenario);
    expect(schemas[1](wire), JSON.stringify(schemas[1].errors)).toBe(true);
  },
);

it("round-trips the parsed demo scenario through JSON", () => {
  const wire = JSON.parse(JSON.stringify(DEMO_SCENARIO));
  expect(parseScenario(wire)).toEqual(DEMO_SCENARIO);
  expect(schemas[1](wire), JSON.stringify(schemas[1].errors)).toBe(true);
});

it("rejects invalid v1 source versions and names both supported versions", () => {
  expect(() => parseScenario({ ...input, version: 2 })).toThrow(new RangeError("version must be 0 or 1"));
  for (const sourceVersion of [null, "0", 2]) {
    const data = { ...input, sourceVersion };
    expect(() => parseScenario(data)).toThrow(new RangeError("sourceVersion must be 0 or 1"));
    expect(schemas[1](data)).toBe(false);
  }
});

it.each(parserOnlyExamples)("accepts the structure of %s and rejects its semantics", (file, path, reason) => {
  const data = readJson(`schemas/examples/${file}`) as { version: 0 | 1 };
  const validate = schemas[data.version];
  expect(validate(data), JSON.stringify(validate.errors)).toBe(true);
  const message = `${path} ${reason}`;
  expect(() => parseScenario(data)).toThrow(new RangeError(message));
  expect(validateScenario(data)).toEqual({ ok: false, errors: [{ path, message }] });
});

it("returns only the first validation error", () => {
  expect(validateScenario({ ...input, name: "", output: null })).toEqual({
    ok: false, errors: [{ path: "name", message: "name must be a string" }],
  });
});

it("preserves paths and messages for root errors and keys containing spaces", () => {
  expect(validateScenario(null)).toEqual({
    ok: false, errors: [{ path: "", message: " must be an object" }],
  });
  expect(validateScenario({ ...input, "this is extra": true })).toEqual({
    ok: false, errors: [{ path: "this is extra", message: "this is extra is unknown" }],
  });
});

it("rethrows exceptions other than RangeError", () => {
  const failure = new TypeError("version is unreadable");
  const json = { get version() { throw failure; } };
  expect(() => validateScenario(json)).toThrow(failure);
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
    manning: { ...input.manning, period: undefined, source: "" } });
  const built = await buildScenario(structuredClone(parsed), loadRaster());
  expect(built.scenario).toEqual(parsed);
  expect(built.scenario.sourceVersion).toBe(0);
  const wire = JSON.parse(JSON.stringify(parsed));
  expect(parseScenario(wire)).toEqual(parsed);
  expect(schemas[1](wire), JSON.stringify(schemas[1].errors)).toBe(true);
  expect(() => parseScenario({ ...wire, sourceVersion: 1 })).toThrow("manning.period");
});

it("merges explicit boundary entries and retains the default one-cell outlet", async () => {
  const load = loadRaster();
  const base = await buildScenario(input, load);
  const edge = base.outlet.edge === "left" ? "right" : "left";
  const built = await buildScenario({ ...input, boundaries: { [edge]: inflow } }, load);
  expect(built.options.boundaries).toEqual({
    [base.outlet.edge]: { type: "criticalDepth", start: 2, end: 3 },
    [edge]: { type: "inflow", start: inflow.start, end: inflow.end,
      hydrograph: inflow.hydrograph },
  });
  expect(built.provenance.filter((entry) => entry.input === "boundary")).toEqual([
    { input: "boundary", label: edge, source: synthetic, period: synthetic, verified: false },
  ]);
});

it("rejects explicit boundaries on the outlet edge", async () => {
  const load = loadRaster();
  const { outlet } = await buildScenario(input, load);
  await expect(buildScenario({
    ...input, boundaries: { [outlet.edge]: { type: "wall" } },
  }, load)).rejects.toMatchObject({ code: "OUTLET_EDGE_CONFLICT" });
});

it.each(["zeroGradient", "criticalDepth", "normalDepth"])(
  "builds a segmented automatic %s outlet", async kind => {
    const outletCondition = kind === "normalDepth" ? { kind, slope: 0.002 } : { kind };
    const built = await buildScenario({ ...input, terrain: { ...input.terrain, outletCondition } }, loadRaster());
    expect(built.options.boundaries?.[built.outlet.edge]).toEqual({
      type: kind === "zeroGradient" ? "outflow" : kind, start: 2, end: 3,
      ...(kind === "normalDepth" ? { slope: 0.002 } : {}),
    });
  },
);

it("keeps new outlet settings strict and v1-only", () => {
  const snap = (maxDistance: number) => ({ outlet: { lon: 0, lat: 0, snap: { maxDistance } } });
  for (const settings of [snap(0), snap(-1), { outletCondition: { kind: "bad" } },
    { outletCondition: { kind: "normalDepth", slope: 0 } },
    { outletCondition: { kind: "criticalDepth", slope: 1 } }]) {
    const data = { ...input, terrain: { ...input.terrain, ...settings } };
    expect(schemas[1](data)).toBe(false);
    expect(() => parseScenario(data)).toThrow(RangeError);
  }
  for (const settings of [snap(1), { outletCondition: { kind: "normalDepth" } }]) {
    const data = { ...input, version: 0, terrain: { ...input.terrain, ...settings } };
    expect(schemas[0](data)).toBe(false);
    expect(() => parseScenario(data)).toThrow(RangeError);
  }
});

it("checks an inflow segment against the assembled grid", async () => {
  const load = loadRaster();
  const base = await buildScenario(input, load);
  await expect(buildScenario({ ...input, boundaries: { left: { ...inflow,
    end: base.grid.ny + 1,
  } } }, load)).rejects.toThrow("Invalid left inflow segment");
});
