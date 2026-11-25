import { normalizeOptions } from "../core/scenario";
import type { BuiltScenario } from "../scenario/build";
import { fromUtm, toUtm } from "../terrain/utm";
import { cellAt, type LonLat } from "./geo";
import type { RunResult } from "./simulate";

const dryThresholds = new WeakMap<BuiltScenario, number>();
function dryThreshold(built: BuiltScenario): number {
  let dry = dryThresholds.get(built);
  if (dry === undefined) {
    dry = normalizeOptions(built.grid, built.state, built.options).dryThreshold;
    dryThresholds.set(built, dry);
  }
  return dry;
}

export function pointSeries(result: RunResult, built: BuiltScenario, lon: number, lat: number) {
  const cell = cellAt(built.terrain, lon, lat);
  if (!cell || !built.terrain.active[cell.index]) return null;
  const dry = dryThreshold(built), k = cell.index;
  const depth = result.frames.map((f) => f.h[k]);
  const unitQ = result.frames.map((f) => Math.hypot(f.hu[k], f.hv[k]));
  return { ...cell, times: result.times.slice(), depth, unitQ,
    speed: depth.map((h, i) => h > dry ? unitQ[i] / h : 0),
    max: { h: result.envelope.maxH[k], speed: result.envelope.maxSpeed[k], unitQ: result.envelope.maxUnitQ[k], tMaxH: result.envelope.tMaxH[k] } };
}
/** Sample the clipped projected segment at nearest cells, with distances measured from A. */
export function crossSection(result: RunResult, built: BuiltScenario, a: LonLat, b: LonLat, frame: number) {
  const { zone, south } = built.terrain.crs;
  const start = toUtm(a[0], a[1], zone, south), end = toUtm(b[0], b[1], zone, south);
  const dx = end.easting - start.easting, dy = end.northing - start.northing;
  const length = Math.hypot(dx, dy);
  if (!result.frames[frame]) throw new RangeError("Invalid frame");
  const { easting, northing } = built.terrain.origin;
  let entry = 0, exit = 1;
  for (const [p, q] of [[-dx, start.easting - easting],
    [dx, easting + built.grid.nx * built.grid.dx - start.easting],
    [-dy, start.northing - northing],
    [dy, northing + built.grid.ny * built.grid.dy - start.northing]]) {
    if (p === 0) { if (q < 0) return []; continue; }
    const t = q / p;
    if (p < 0) entry = Math.max(entry, t); else exit = Math.min(exit, t);
    if (entry > exit) return [];
  }
  const count = Math.min(4 * (built.grid.nx + built.grid.ny),
    Math.ceil((exit - entry) * length / (Math.min(built.grid.dx, built.grid.dy) / 2)));
  const dry = dryThreshold(built);
  return Array.from({ length: count + 1 }, (_, i) => {
    const fraction = count === 0 ? entry : entry + (exit - entry) * i / count;
    const p = fromUtm(start.easting + fraction * (end.easting - start.easting), start.northing + fraction * (end.northing - start.northing), zone, south);
    const cell = cellAt(built.terrain, p.lon, p.lat), distance = fraction * length;
    if (!cell || !built.terrain.active[cell.index]) return { distance, bed: NaN, surface: NaN, maxSurface: NaN, active: false };
    const k = cell.index, bed = built.state.z[k], h = result.frames[frame].h[k], max = result.envelope.maxH[k];
    return { distance, bed, surface: h > dry ? bed + h : NaN, maxSurface: max > dry ? bed + max : NaN, active: true };
  });
}
