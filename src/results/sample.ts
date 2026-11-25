import { normalizeOptions } from "../core/scenario";
import type { BuiltScenario } from "../scenario/build";
import { fromUtm, toUtm } from "../terrain/utm";
import { cellAt, type LonLat } from "./geo";
import type { RunResult } from "./simulate";

export function pointSeries(result: RunResult, built: BuiltScenario, lon: number, lat: number) {
  const cell = cellAt(built.terrain, lon, lat);
  if (!cell || !built.terrain.active[cell.index]) return null;
  const dry = normalizeOptions(built.grid, built.state, built.options).dryThreshold, k = cell.index;
  const depth = result.frames.map((f) => f.h[k]);
  const unitQ = result.frames.map((f) => Math.hypot(f.hu[k], f.hv[k]));
  return { ...cell, times: result.times.slice(), depth, unitQ,
    speed: depth.map((h, i) => h > dry ? unitQ[i] / h : 0),
    max: { h: result.envelope.maxH[k], speed: result.envelope.maxSpeed[k], unitQ: result.envelope.maxUnitQ[k], tMaxH: result.envelope.tMaxH[k] } };
}
/** Sample the nearest grid cell along a straight projected segment, including both endpoints. */
export function crossSection(result: RunResult, built: BuiltScenario, a: LonLat, b: LonLat, frame: number) {
  const { zone, south } = built.terrain.crs;
  const start = toUtm(a[0], a[1], zone, south), end = toUtm(b[0], b[1], zone, south);
  const length = Math.hypot(end.easting - start.easting, end.northing - start.northing);
  const count = Math.ceil(length / (Math.min(built.grid.dx, built.grid.dy) / 2));
  const dry = normalizeOptions(built.grid, built.state, built.options).dryThreshold;
  if (!result.frames[frame]) throw new RangeError("Invalid frame");
  return Array.from({ length: count + 1 }, (_, i) => {
    const fraction = count === 0 ? 0 : i / count;
    const p = fromUtm(start.easting + fraction * (end.easting - start.easting), start.northing + fraction * (end.northing - start.northing), zone, south);
    const cell = cellAt(built.terrain, p.lon, p.lat), distance = fraction * length;
    if (!cell || !built.terrain.active[cell.index]) return { distance, bed: NaN, surface: NaN, maxSurface: NaN, active: false };
    const k = cell.index, bed = built.state.z[k], h = result.frames[frame].h[k], max = result.envelope.maxH[k];
    return { distance, bed, surface: h > dry ? bed + h : NaN, maxSurface: max > dry ? bed + max : NaN, active: true };
  });
}
