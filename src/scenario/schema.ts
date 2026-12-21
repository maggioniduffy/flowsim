import { parseHyetograph, type Hyetograph } from "../core/hyetograph";
import type { Boundary, Edge } from "../core/scenario";
import type { CatchmentPolygon } from "../terrain/clip";
import type { DemSource } from "../terrain/dem";
import type { ManningValue } from "../terrain/manning";
import type { OutletCondition, OutletPoint } from "../terrain/outlet";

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

type ScenarioBoundary = { type: "wall" } | { type: "outflow" } |
  (Extract<Boundary, { type: "inflow" }> & { source: string; period: string });

export interface OutputPoint {
  id: string;
  lon: number;
  lat: number;
}

/** The normalized scenario, including the version of the input JSON. */
export interface ScenarioV1 extends Omit<ScenarioV0, "version" | "output" | "terrain"> {
  terrain: Omit<ScenarioV0["terrain"], "outlet"> & {
    outlet?: OutletPoint;
    outletCondition?: OutletCondition;
  };
  version: 1;
  sourceVersion: 0 | 1;
  boundaries?: Partial<Record<Edge, ScenarioBoundary>>;
  output: ScenarioV0["output"] & { points: OutputPoint[] };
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
function value(v: unknown, p: string, requireSource: boolean): ManningValue {
  const o = obj(v, p, ["n", "source"]);
  const n = num(o.n, `${p}.n`);
  if (n < 0) throw new RangeError(`${p}.n must be nonnegative`);
  return { n, source: str(o.source, `${p}.source`, requireSource) };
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

const edges = ["left", "right", "bottom", "top"] as const;

function parseBoundaries(v: unknown): ScenarioV1["boundaries"] {
  if (v === undefined) return undefined;
  const input = obj(v, "boundaries", [...edges]);
  const boundaries: NonNullable<ScenarioV1["boundaries"]> = {};
  for (const edge of edges) {
    if (input[edge] === undefined) continue;
    const path = `boundaries.${edge}`;
    const b = obj(input[edge], path,
      ["type", "start", "end", "hydrograph", "source", "period"]);
    if (b.type === "wall" || b.type === "outflow") {
      obj(b, path, ["type"]);
      boundaries[edge] = { type: b.type };
      continue;
    }
    if (b.type !== "inflow") throw new RangeError(`${path}.type is invalid`);
    const start = num(b.start, `${path}.start`);
    const end = num(b.end, `${path}.end`);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start)
      throw new RangeError(`${path} must have integer indices with 0 <= start < end`);
    if (!Array.isArray(b.hydrograph) || b.hydrograph.length === 0)
      throw new RangeError(`${path}.hydrograph must be a non-empty array`);
    let previous = -1;
    const hydrograph = b.hydrograph.map((entry: unknown, i: number) => {
      const pointPath = `${path}.hydrograph[${i}]`;
      const point = obj(entry, pointPath, ["time", "value"]);
      const time = num(point.time, `${pointPath}.time`);
      if (i === 0 && time !== 0)
        throw new RangeError(`${pointPath}.time must be zero`);
      if (time <= previous)
        throw new RangeError(`${pointPath}.time must increase`);
      previous = time;
      const value = num(point.value, `${pointPath}.value`);
      if (value < 0) throw new RangeError(`${pointPath}.value must be nonnegative`);
      return { time, value };
    });
    boundaries[edge] = { type: "inflow", start, end, hydrograph,
      source: str(b.source, `${path}.source`, true),
      period: str(b.period, `${path}.period`, true) };
  }
  return boundaries;
}

function parsePoints(v: unknown): OutputPoint[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new RangeError("output.points must be an array");
  const seen = new Set<string>();
  return v.map((entry: unknown, i: number) => {
    const path = `output.points[${i}]`;
    const point = obj(entry, path, ["id", "lon", "lat"]);
    const id = str(point.id, `${path}.id`, true);
    if (seen.has(id)) throw new RangeError(`${path}.id must be unique`);
    seen.add(id);
    return { id, lon: num(point.lon, `${path}.lon`), lat: num(point.lat, `${path}.lat`) };
  });
}

/** Validate scenario JSON into a deeply frozen copy. */
export function parseScenario(json: unknown): ScenarioV1 {
  const v1 = (json as Obj | null)?.version === 1;
  const rootKeys = ["version", "name", "terrain", "manning", "storm", "solver", "output"];
  if (v1) rootKeys.push("boundaries", "sourceVersion");
  const root = obj(json, "", rootKeys);
  if (!v1 && root.version !== 0) throw new RangeError("version must be 0 or 1");
  const sourceVersion = v1 ? (root.sourceVersion === undefined ? 1 : root.sourceVersion) : 0;
  if (sourceVersion !== 0 && sourceVersion !== 1)
    throw new RangeError("sourceVersion must be 0 or 1");
  const requireProvenance = sourceVersion === 1;
  const name = str(root.name, "name", true);
  const t = obj(root.terrain, "terrain", ["dem", "catchment",
    "catchmentSource", "catchmentPeriod", "cellSize", "zone", "wallHeight", "outlet",
    ...(v1 ? ["outletCondition"] : [])]);
  const d = obj(t.dem, "terrain.dem", ["uri", "window", "source"]);
  const s = obj(d.source, "terrain.dem.source", ["name", "attribution",
    "period", "url", "verticalDatum", "verified"]);
  if (typeof s.verified !== "boolean")
    throw new RangeError("terrain.dem.source.verified must be boolean");
  const source: DemSource = {
    name: str(s.name, "terrain.dem.source.name"),
    attribution: str(s.attribution, "terrain.dem.source.attribution", requireProvenance),
    period: str(s.period, "terrain.dem.source.period", requireProvenance), verified: s.verified,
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
  let outlet: OutletPoint | undefined;
  if (t.outlet !== undefined) {
    const o = obj(t.outlet, "terrain.outlet", v1 ? ["lon", "lat", "snap"] : ["lon", "lat"]);
    outlet = { lon: num(o.lon, "terrain.outlet.lon"),
      lat: num(o.lat, "terrain.outlet.lat") };
    if (o.snap !== undefined) {
      const snap = obj(o.snap, "terrain.outlet.snap", ["maxDistance"]);
      outlet.snap = { maxDistance: positive(snap.maxDistance, "terrain.outlet.snap.maxDistance") };
    }
  }
  let outletCondition: OutletCondition | undefined;
  if (t.outletCondition !== undefined) {
    const path = "terrain.outletCondition";
    const option = obj(t.outletCondition, path, ["kind", "slope"]);
    const { kind } = option;
    if (kind === "normalDepth") {
      outletCondition = option.slope === undefined ? { kind }
        : { kind, slope: positive(option.slope, path + ".slope") };
    } else if (kind === "criticalDepth" || kind === "zeroGradient") {
      obj(option, path, ["kind"]);
      outletCondition = { kind };
    } else throw new RangeError(path + ".kind is invalid");
  }
  const m = obj(root.manning, "manning", ["kind", "n", "source", "raster",
    "table", "period"]);
  const period = !v1 && m.period === undefined ? "" : str(m.period, "manning.period", requireProvenance);
  let manning: ScenarioV0["manning"];
  if (m.kind === "constant") {
    obj(m, "manning", ["kind", "n", "source", "period"]);
    manning = { kind: "constant", period, ...value({ n: m.n, source: m.source },
      "manning", requireProvenance) };
  } else if (m.kind === "classes") {
    obj(m, "manning", ["kind", "raster", "table", "period"]);
    const r = obj(m.raster, "manning.raster", ["uri", "source"]);
    const table = obj(m.table, "manning.table", Object.keys(
      (m.table && typeof m.table === "object") ? m.table : {}));
    manning = { kind: "classes", period, raster: {
      uri: str(r.uri, "manning.raster.uri", true),
      source: str(r.source, "manning.raster.source", requireProvenance),
    }, table: Object.fromEntries(Object.entries(table).map(([k, v]) =>
      [k, value(v, `manning.table.${k}`, requireProvenance)])) };
  } else throw new RangeError("manning.kind is invalid");
  let storm: Hyetograph;
  try { storm = parseHyetograph(root.storm); }
  catch (error) {
    if (error instanceof RangeError)
      throw new RangeError(`storm.${error.message}`);
    throw error;
  }
  if (v1) str((root.storm as Obj).period, "storm.period", requireProvenance);
  const sol = root.solver === undefined ? {} : obj(root.solver, "solver",
    ["order", "cfl", "dryThreshold"]);
  const order = sol.order === undefined ? 1 : sol.order;
  if (order !== 1 && order !== 2)
    throw new RangeError("solver.order is invalid");
  const cfl = sol.cfl === undefined ? 0.5 : positive(sol.cfl, "solver.cfl");
  if (cfl > 0.5) throw new RangeError("solver.cfl must be at most 0.5");
  const dryThreshold = sol.dryThreshold === undefined ? 1e-6 :
    positive(sol.dryThreshold, "solver.dryThreshold");
  const output = obj(root.output, "output", v1 ? ["times_s", "points"] : ["times_s"]);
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
  return freeze({ version: 1, sourceVersion, name, terrain: {
    dem: { uri: str(d.uri, "terrain.dem.uri", true), window, source },
    catchment, catchmentSource: str(t.catchmentSource,
      "terrain.catchmentSource", true),
    catchmentPeriod: !v1 && t.catchmentPeriod === undefined ? "" :
      str(t.catchmentPeriod, "terrain.catchmentPeriod", requireProvenance),
    cellSize: positive(t.cellSize, "terrain.cellSize"),
    zone, wallHeight, outlet, outletCondition,
  }, manning, storm, solver: { order, cfl, dryThreshold },
  boundaries: v1 ? parseBoundaries(root.boundaries) : undefined,
  output: { times_s: times, points: parsePoints(output.points) } });
}

/** Validate scenario JSON, returning only the first broken rule on failure. */
export function validateScenario(json: unknown):
  | { ok: true; scenario: ScenarioV1 }
  | { ok: false; errors: [{ path: string; message: string }] } {
  try {
    return { ok: true, scenario: parseScenario(json) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const message = error.message;
    const path = /^(.*) (?:must|is) /s.exec(message)?.[1] ?? "";
    return { ok: false, errors: [{ path, message }] };
  }
}
