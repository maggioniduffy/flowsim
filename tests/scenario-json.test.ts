import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseScenario } from "../src/scenario/schema";

it("validates and freezes a scenario", () => {
  const scenario = parseScenario({
    version: 0, name: "synthetic", terrain: {
      dem: { uri: "dem", source: { name: "dem", attribution: "test",
        period: "test", verified: false } },
      catchment: { type: "Polygon", coordinates: [[[0, 0], [1, 0],
        [1, 1], [0, 0]]] },
      catchmentSource: "test", cellSize: 30,
    },
    manning: { kind: "constant", n: 0.03, source: "test" },
    storm: { version: 0, source: "test", durationS: 1,
      series: [{ t_s: 0, intensity_mm_h: 1 }] },
    output: { times_s: [0, 1] },
  });
  expect(Object.isFrozen(scenario.terrain.catchment.coordinates)).toBe(true);
  expect(scenario.solver.order).toBe(1);
});

import { writeArrayBuffer } from "geotiff";
import { buildScenario } from "../src/scenario/build";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { totalVolume } from "../src/core/grid";

function input() {
  return {
    version: 0, name: "synthetic", terrain: {
      dem: { uri: "dem", source: { name: "dem", attribution: "test",
        period: "test", verified: false } },
      catchment: { type: "Polygon", coordinates: [[
        [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99],
        [-68.11, -38.99], [-68.11, -39.01],
      ]] },
      catchmentSource: "test", cellSize: 300,
    },
    manning: { kind: "constant", n: 0.03, source: "test" },
    storm: { version: 0, source: "test", durationS: 10,
      series: [{ t_s: 0, intensity_mm_h: 36 }] },
    output: { times_s: [0, 10] },
  };
}

it("accepts optional catchment and Manning periods and defaults omissions", () => {
  const data = input();
  const omitted = parseScenario(data);
  expect(omitted.terrain.catchmentPeriod).toBe("");
  expect(omitted.manning.period).toBe("");
  const parsed = parseScenario({ ...data,
    terrain: { ...data.terrain, catchmentPeriod: "2020" },
    manning: { ...data.manning, period: "2021" },
  });
  expect(parsed.terrain.catchmentPeriod).toBe("2020");
  expect(parsed.manning.period).toBe("2021");
});

it("rejects non-string periods with their paths", () => {
  const data = input();
  expect(() => parseScenario({ ...data, terrain: { ...data.terrain,
    catchmentPeriod: 1 } })).toThrow("terrain.catchmentPeriod must be a string");
  for (const manning of [data.manning, { kind: "classes", raster: {
    uri: "classes", source: "test" }, table: {} }]) {
    expect(() => parseScenario({ ...data, manning: { ...manning, period: 1 } }))
      .toThrow("manning.period must be a string");
  }
});

it("parses the existing Neuquen scenario without changes", () => {
  const data: unknown = JSON.parse(readFileSync("scenarios/neuquen-glo30-test.json", "utf8"));
  const parsed = parseScenario(data);
  expect(parsed.terrain.catchmentPeriod).toBe("");
  expect(parsed.manning.period).toBe("");
});

it("propagates constant periods to provenance", async () => {
  const data = input();
  const raster = writeArrayBuffer(new Float32Array(400).fill(10), {
    width: 20, height: 20, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.01, 0.01, 0],
    ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
  });
  const built = await buildScenario({ ...data,
    terrain: { ...data.terrain, catchmentPeriod: "2020" },
    manning: { ...data.manning, period: "2021" },
  }, async () => raster);
  expect(built.provenance.find((p) => p.input === "catchment")?.period).toBe("2020");
  expect(built.provenance.filter((p) => p.input === "manning").map((p) => p.period))
    .toEqual(["2021"]);
});

it("builds a synthetic raster scenario and preserves closed mass", async () => {
  const raster = writeArrayBuffer(new Float32Array(400).fill(10), {
    width: 20, height: 20, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.01, 0.01, 0],
    ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
  });
  const built = await buildScenario(input(), async () => raster);
  expect(built.state.z).toEqual(built.terrain.z);
  expect(built.options.boundaries).toEqual({
    [built.outlet.edge]: { type: "criticalDepth", start: 2, end: 3 },
  });
  expect(built.options.manning).toBe(built.manning.field);
  expect(built.options.rain?.factors).toBe(built.terrain.rainFactors);
  expect(built.provenance.map((p) => p.input)).toEqual([
    "terrain", "catchment", "manning", "storm",
  ]);
  expect(built.provenance.map((p) => p.verified)).toEqual([
    false, false, true, false,
  ]);
  expect(built.notice).toBe("sin verificar para sitios reales");
  expect(built.outputTimes).toEqual([0, 10]);
  expect(built.outputTimes).not.toBe(built.scenario.output.times_s);
  expect(built.outlet.path.length).toBeGreaterThan(0);
  for (const k of built.outlet.path)
    expect(built.manning.field[k])
      .toBe(built.manning.field[built.outlet.index]);
  const solver = new ReferenceSolver(built.grid, built.state, {
    ...built.options, boundaries: {},
  });
  solver.advance(10);
  const expected = 0.0001 * built.terrain.activeCount * built.grid.dx ** 2;
  expect(totalVolume(built.state, built.grid)).toBeCloseTo(expected, 8);
});

it("reports invalid paths and propagates loader failures", async () => {
  expect(() => parseScenario({ ...input(), extra: 1 })).toThrow(/^extra/);
  expect(() => parseScenario({ ...input(), output: { times_s: [1, 1] } }))
    .toThrow(/^output\.times_s\[1\]/);
  await expect(buildScenario(input(), async () => {
    throw new Error("missing URI");
  })).rejects.toThrow("missing URI");
});

it.each([
  ["version", (x: ReturnType<typeof input>) => { x.version = 2; }],
  ["name", (x: ReturnType<typeof input>) => { x.name = ""; }],
  ["terrain.dem.uri", (x: ReturnType<typeof input>) => {
    x.terrain.dem.uri = "";
  }],
  ["terrain.catchmentSource", (x: ReturnType<typeof input>) => {
    x.terrain.catchmentSource = "";
  }],
  ["terrain.cellSize", (x: ReturnType<typeof input>) => {
    x.terrain.cellSize = 0;
  }],
  ["manning.n", (x: ReturnType<typeof input>) => { x.manning.n = -1; }],
  ["storm.durationS", (x: ReturnType<typeof input>) => {
    x.storm.durationS = 0;
  }],
  ["output.times_s", (x: ReturnType<typeof input>) => {
    x.output.times_s = [];
  }],
] as const)("rejects invalid %s", (path, mutate) => {
  const scenario = input();
  mutate(scenario);
  expect(() => parseScenario(scenario)).toThrow(path);
});

it("builds class-based roughness from an injected raster", async () => {
  const raster = (value: number) => writeArrayBuffer(
    new Float32Array(400).fill(value), {
      width: 20, height: 20, GeographicTypeGeoKey: 4326,
      ModelPixelScale: [0.01, 0.01, 0],
      ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
    });
  const data = { ...input(), manning: { kind: "classes", raster: {
    uri: "classes", source: "test raster",
  }, period: "2022", table: { "1": { n: 0.05, source: "test class" } } } };
  const files = new Map([["dem", raster(10)], ["classes", raster(1)]]);
  const built = await buildScenario(data, async (uri) => {
    const file = files.get(uri);
    if (!file) throw new Error("missing URI");
    return file;
  });
  expect(built.manning.field[built.outlet.index]).toBe(0.05);
  expect(built.provenance.find((p) => p.input === "manning")?.label).toBe("1");
  expect(built.provenance.filter((p) => p.input === "manning").map((p) => p.period))
    .toEqual(["2022"]);
});


type Mutation = [string, unknown, string];
const invalid: Mutation[] = [
  ["version", undefined, "version"],
  ["name", 1, "name"],
  ["terrain", null, "terrain"],
  ["terrain.dem", null, "terrain.dem"],
  ["terrain.dem.uri", 1, "terrain.dem.uri"],
  ["terrain.dem.source", null, "terrain.dem.source"],
  ["terrain.dem.source.name", 1, "terrain.dem.source.name"],
  ["terrain.dem.source.attribution", 1, "terrain.dem.source.attribution"],
  ["terrain.dem.source.period", 1, "terrain.dem.source.period"],
  ["terrain.dem.source.verified", 1, "terrain.dem.source.verified"],
  ["terrain.catchment", null, "terrain.catchment"],
  ["terrain.catchment.type", "Point", "terrain.catchment.type"],
  ["terrain.catchment.coordinates", null, "terrain.catchment.coordinates"],
  ["terrain.catchmentSource", 1, "terrain.catchmentSource"],
  ["terrain.cellSize", "30", "terrain.cellSize"],
  ["manning", null, "manning"],
  ["manning.kind", "unknown", "manning.kind"],
  ["manning.source", 1, "manning.source"],
  ["storm", null, "storm.$"],
  ["storm.version", 1, "storm.version"],
  ["storm.source", 1, "storm.source"],
  ["storm.series", [], "storm.series"],
  ["output", null, "output"],
  ["output.times_s", "bad", "output.times_s"],
  ["terrain.dem.window", [0, 0, 1], "terrain.dem.window"],
  ["terrain.dem.window", [0, 0, 1, 1.5], "terrain.dem.window"],
  ["terrain.dem.source.url", 1, "terrain.dem.source.url"],
  ["terrain.dem.source.verticalDatum", 1, "terrain.dem.source.verticalDatum"],
  ...[0, 61, 1.5].map((v): Mutation => ["terrain.zone", v, "terrain.zone"]),
  ["terrain.wallHeight", 0, "terrain.wallHeight"],
  ["terrain.outlet", { lon: Infinity, lat: 0 }, "terrain.outlet.lon"],
  ["terrain.outlet", { lon: 0, lat: NaN }, "terrain.outlet.lat"],
  ["solver", { order: 3 }, "solver.order"],
  ["solver", { cfl: 0 }, "solver.cfl"],
  ["solver", { cfl: 0.6 }, "solver.cfl"],
  ["solver", { dryThreshold: 0 }, "solver.dryThreshold"],
  ["output.times_s", [], "output.times_s"],
  ["output.times_s", [-1], "output.times_s[0]"],
  ["output.times_s", [0, 0], "output.times_s[1]"],
  ["output.times_s", [0, Infinity], "output.times_s[1]"],
  ["manning", { kind: "classes", raster: { uri: "a", source: "b" },
    table: { 1: { n: -1, source: "x" } } }, "manning.table.1.n"],
  ["manning", { kind: "classes", raster: { uri: 1, source: "b" },
    table: {} }, "manning.raster.uri"],
  ["manning", { kind: "classes", raster: { uri: "a", source: 1 },
    table: {} }, "manning.raster.source"],
  ["manning", { kind: "classes", raster: { uri: "a", source: "b" },
    table: null }, "manning.table"],
  ["extra", true, "extra"],
  ["terrain.extra", true, "terrain.extra"],
  ["terrain.dem.extra", true, "terrain.dem.extra"],
  ["manning.extra", true, "manning.extra"],
  ["solver", { extra: true }, "solver.extra"],
  ["output.extra", true, "output.extra"],
];

it.each(invalid)("rejects invalid %s (%s)", (path, value, expected) => {
  const data: Record<string, unknown> = structuredClone(input());
  const parts = path.split(".");
  let object = data;
  for (const part of parts.slice(0, -1))
    object = object[part] as Record<string, unknown>;
  object[parts[parts.length - 1]] = value;
  try {
    parseScenario(data);
    expect.fail("Expected a RangeError");
  } catch (error) {
    expect(error).toBeInstanceOf(RangeError);
    expect((error as Error).message.startsWith(expected)).toBe(true);
  }
});
