import { parseHyetograph, type Hyetograph } from "../core/hyetograph";
import type { CatchmentPolygon } from "../terrain/clip";
import type { DemSource } from "../terrain/dem";
import type { ManningValue } from "../terrain/manning";

/** Validated version-zero scenario. */
export interface ScenarioV0 {
  version: 0;
  name: string;
  terrain: {
    dem: { uri: string; window?: [number, number, number, number];
      source: DemSource };
    catchment: CatchmentPolygon;
    catchmentSource: string;
    catchmentPeriod: string;
    cellSize: number;
    zone?: number;
    wallHeight?: number;
    outlet?: { lon: number; lat: number };
  };
  manning: ({ kind: "constant"; period: string } & ManningValue) | {
    kind: "classes"; period: string; raster: { uri: string; source: string };
    table: Record<string, ManningValue>;
  };
  storm: Hyetograph;
  solver: { order: 1 | 2; cfl: number; dryThreshold: number };
  output: { times_s: number[] };
}

type Obj = Record<string, unknown>;
function obj(v: unknown, p: string, keys: string[]): Obj {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new RangeError(`${p} must be an object`);
  const o = v as Obj;
  for (const k of Object.keys(o))
    if (!keys.includes(k))
      throw new RangeError(`${p ? p + "." : ""}${k} is unknown`);
  return o;
}
function str(v: unknown, p: string, nonempty = false): string {
  if (typeof v !== "string" || (nonempty && !v.trim()))
    throw new RangeError(`${p} must be a string`);
  return v;
}
function num(v: unknown, p: string): number {
  if (typeof v !== "number" || !Number.isFinite(v))
    throw new RangeError(`${p} must be finite`);
  return v;
}
function positive(v: unknown, p: string): number {
  const n = num(v, p);
  if (n <= 0) throw new RangeError(`${p} must be positive`);
  return n;
}
function value(v: unknown, p: string): ManningValue {
  const o = obj(v, p, ["n", "source"]);
  const n = num(o.n, `${p}.n`);
  if (n < 0) throw new RangeError(`${p}.n must be nonnegative`);
  return { n, source: str(o.source, `${p}.source`) };
}
function freeze<T>(v: T): T {
  if (v && typeof v === "object") {
    for (const child of Object.values(v)) freeze(child);
    Object.freeze(v);
  }
  return v;
}
function coordinates(
  v: unknown, depth: number, p: string,
): unknown[] {
  if (!Array.isArray(v)) throw new RangeError(`${p} must be an array`);
  if (depth === 0) {
    if (v.length < 2) throw new RangeError(`${p} must be a position`);
    return v.map((x, i) => num(x, `${p}[${i}]`));
  }
  return v.map((x, i) => coordinates(x, depth - 1, `${p}[${i}]`));
}

/** Validate parsed JSON and return a deeply frozen independent copy. */
export function parseScenario(json: unknown): ScenarioV0 {
  const root = obj(json, "", ["version", "name", "terrain", "manning",
    "storm", "solver", "output"]);
  if (root.version !== 0) throw new RangeError("version must be 0");
  const name = str(root.name, "name", true);
  const t = obj(root.terrain, "terrain", ["dem", "catchment",
    "catchmentSource", "catchmentPeriod", "cellSize", "zone", "wallHeight", "outlet"]);
  const d = obj(t.dem, "terrain.dem", ["uri", "window", "source"]);
  const s = obj(d.source, "terrain.dem.source", ["name", "attribution",
    "period", "url", "verticalDatum", "verified"]);
  if (typeof s.verified !== "boolean")
    throw new RangeError("terrain.dem.source.verified must be boolean");
  const source: DemSource = {
    name: str(s.name, "terrain.dem.source.name"),
    attribution: str(s.attribution, "terrain.dem.source.attribution"),
    period: str(s.period, "terrain.dem.source.period"), verified: s.verified,
    ...(s.url === undefined ? {} : {
      url: str(s.url, "terrain.dem.source.url"),
    }),
    ...(s.verticalDatum === undefined ? {} : {
      verticalDatum: str(s.verticalDatum, "terrain.dem.source.verticalDatum"),
    }),
  };
  let window: [number, number, number, number] | undefined;
  if (d.window !== undefined) {
    if (!Array.isArray(d.window) || d.window.length !== 4 ||
      !d.window.every(Number.isInteger))
      throw new RangeError("terrain.dem.window must contain four integers");
    window = [...d.window] as [number, number, number, number];
  }
  const c = obj(t.catchment, "terrain.catchment", ["type", "coordinates"]);
  if (c.type !== "Polygon" && c.type !== "MultiPolygon")
    throw new RangeError("terrain.catchment.type must be a polygon");
  const catchment: CatchmentPolygon = { type: c.type,
    coordinates: coordinates(c.coordinates,
    c.type === "Polygon" ? 2 : 3, "terrain.catchment.coordinates") as
      CatchmentPolygon["coordinates"] };
  const zone = t.zone === undefined ? undefined : num(t.zone, "terrain.zone");
  if (zone !== undefined && (!Number.isInteger(zone) || zone < 1 || zone > 60))
    throw new RangeError("terrain.zone must be an integer from 1 to 60");
  const wallHeight = t.wallHeight === undefined ? undefined :
    positive(t.wallHeight, "terrain.wallHeight");
  let outlet: { lon: number; lat: number } | undefined;
  if (t.outlet !== undefined) {
    const o = obj(t.outlet, "terrain.outlet", ["lon", "lat"]);
    outlet = { lon: num(o.lon, "terrain.outlet.lon"),
      lat: num(o.lat, "terrain.outlet.lat") };
  }
  const m = obj(root.manning, "manning", ["kind", "n", "source", "raster",
    "table", "period"]);
  const period = m.period === undefined ? "" : str(m.period, "manning.period");
  let manning: ScenarioV0["manning"];
  if (m.kind === "constant") {
    obj(m, "manning", ["kind", "n", "source", "period"]);
    manning = { kind: "constant", period, ...value({ n: m.n, source: m.source },
      "manning") };
  } else if (m.kind === "classes") {
    obj(m, "manning", ["kind", "raster", "table", "period"]);
    const r = obj(m.raster, "manning.raster", ["uri", "source"]);
    const table = obj(m.table, "manning.table", Object.keys(
      (m.table && typeof m.table === "object") ? m.table : {}));
    manning = { kind: "classes", period, raster: {
      uri: str(r.uri, "manning.raster.uri", true),
      source: str(r.source, "manning.raster.source"),
    }, table: Object.fromEntries(Object.entries(table).map(([k, v]) =>
      [k, value(v, `manning.table.${k}`)])) };
  } else throw new RangeError("manning.kind is invalid");
  let storm: Hyetograph;
  try { storm = parseHyetograph(root.storm); }
  catch (error) {
    if (error instanceof RangeError)
      throw new RangeError(`storm.${error.message}`);
    throw error;
  }
  const sol = root.solver === undefined ? {} : obj(root.solver, "solver",
    ["order", "cfl", "dryThreshold"]);
  const order = sol.order === undefined ? 1 : sol.order;
  if (order !== 1 && order !== 2)
    throw new RangeError("solver.order is invalid");
  const cfl = sol.cfl === undefined ? 0.5 : positive(sol.cfl, "solver.cfl");
  if (cfl > 0.5) throw new RangeError("solver.cfl must be at most 0.5");
  const dryThreshold = sol.dryThreshold === undefined ? 1e-6 :
    positive(sol.dryThreshold, "solver.dryThreshold");
  const output = obj(root.output, "output", ["times_s"]);
  if (!Array.isArray(output.times_s) || !output.times_s.length)
    throw new RangeError("output.times_s must be non-empty");
  let previous = -1;
  const times = output.times_s.map((v, i) => {
    const n = num(v, `output.times_s[${i}]`);
    if (n < 0 || n <= previous)
      throw new RangeError(`output.times_s[${i}] must increase`);
    previous = n;
    return n;
  });
  return freeze({ version: 0, name, terrain: {
    dem: { uri: str(d.uri, "terrain.dem.uri", true), window, source },
    catchment, catchmentSource: str(t.catchmentSource,
      "terrain.catchmentSource", true),
    catchmentPeriod: t.catchmentPeriod === undefined ? "" :
      str(t.catchmentPeriod, "terrain.catchmentPeriod"),
    cellSize: positive(t.cellSize, "terrain.cellSize"),
    zone, wallHeight, outlet,
  }, manning, storm, solver: { order, cfl, dryThreshold },
  output: { times_s: times } });
}
