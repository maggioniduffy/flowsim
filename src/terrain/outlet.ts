import type { Edge } from "../core/scenario";
import type { ClippedTerrain } from "./clip";
import { fromUtm, toUtm } from "./utm";

// Numerical choices for the DEM estimate and fallback drain, sin verificar.
const DEM_SLOPE_CELLS = 5;
const MIN_OUTLET_SLOPE = 0.0001;

export type OutletCondition =
  | { kind: "normalDepth"; slope?: number }
  | { kind: "criticalDepth" }
  | { kind: "zeroGradient" };

export interface OutletPoint {
  lon: number;
  lat: number;
  snap?: { maxDistance: number };
}

/** An outlet and the inactive cells opened toward its grid edge. */
export interface Outlet {
  index: number;
  edge: Edge;
  path: number[];
  auto: boolean;
  condition: OutletCondition["kind"];
  conditionFallback?: "zero-manning";
  slope: number;
  slopeSource: "scenario" | "dem" | "fallback-critical";
  undrainedComponents: number;
  snapped?: true;
  snap?: {
    originalLon: number;
    originalLat: number;
    usedLon: number;
    usedLat: number;
    distance_m: number;
  };
}

type Neighbours = (k: number) => number[];

function resolveSlope(
  { z, active }: ClippedTerrain, index: number, setting: OutletCondition,
  neighbours: Neighbours, step: (a: number, b: number) => number,
): Pick<Outlet, "condition" | "slope" | "slopeSource"> {
  const condition = setting.kind;
  if (condition === "zeroGradient")
    return { condition, slope: 0, slopeSource: "scenario" };
  if (condition === "normalDepth" && setting.slope !== undefined) {
    if (!Number.isFinite(setting.slope) || setting.slope <= 0)
      throw new RangeError("Outlet slope must be finite and positive");
    return { condition, slope: setting.slope, slopeSource: "scenario" };
  }
  const seen = new Set([index]);
  let current = index, length = 0;
  for (let i = 0; i < DEM_SLOPE_CELLS; i++) {
    let next = -1;
    for (const n of neighbours(current)) {
      if (active[n] && !seen.has(n) && z[n] >= z[current] &&
        (next < 0 || z[n] < z[next])) next = n;
    }
    if (next < 0) break;
    seen.add(next);
    length += step(current, next);
    current = next;
  }
  const slope = length ? (z[current] - z[index]) / length : 0;
  if (slope >= MIN_OUTLET_SLOPE) return { condition, slope, slopeSource: "dem" };
  return { condition: "criticalDepth", slope: MIN_OUTLET_SLOPE, slopeSource: "fallback-critical" };
}

/** Flood inward from the exterior. A cell touching one active cell can
 * start its drain, but cannot be traversed by a drain from elsewhere. */
function drainDistances(
  active: Uint8Array, edgeAt: (k: number) => Edge | undefined,
  neighbours: Neighbours, queue: Int32Array,
): Int32Array {
  const distance = new Int32Array(active.length);
  let tail = 0;
  for (let k = 0; k < active.length; k++) {
    if (!active[k] && edgeAt(k)) {
      distance[k] = 1;
      queue[tail++] = k;
    }
  }
  for (let head = 0; head < tail; head++) {
    const k = queue[head];
    const adjacent = neighbours(k);
    const contacts = adjacent.filter(n => active[n]).length;
    if (contacts > 1) distance[k] = -1;
    if (contacts) continue;
    for (const n of adjacent) {
      if (!distance[n]) {
        distance[n] = distance[k] + 1;
        queue[tail++] = n;
      }
    }
  }
  return distance;
}

function countComponents(active: Uint8Array, neighbours: Neighbours, queue: Int32Array) {
  const seen = new Uint8Array(active.length);
  let count = 0;
  for (let k = 0; k < active.length; k++) {
    if (!active[k] || seen[k]) continue;
    count++;
    seen[k] = 1;
    queue[0] = k;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      for (const n of neighbours(queue[head])) {
        if (active[n] && !seen[n]) {
          seen[n] = 1;
          queue[tail++] = n;
        }
      }
    }
  }
  return count;
}

/** Open the shortest isolated numerical channel to a grid edge. */
export function openOutlet(
  terrain: ClippedTerrain, point?: OutletPoint,
  setting: OutletCondition = { kind: "normalDepth" },
): Outlet {
  const { grid: { nx, ny, dx, dy }, active, origin, crs, z } = terrain;
  if (!terrain.activeCount) throw new RangeError("Catchment has no active cells");
  if (point?.snap && (!Number.isFinite(point.snap.maxDistance) || point.snap.maxDistance <= 0))
    throw new RangeError("Outlet snap maxDistance must be finite and positive");
  const edgeAt = (k: number): Edge | undefined => {
    const i = k % nx, j = Math.floor(k / nx);
    if (i === 0) return "left";
    if (i === nx - 1) return "right";
    if (j === 0) return "bottom";
    if (j === ny - 1) return "top";
  };
  const neighbours = (k: number): number[] => {
    const i = k % nx, j = Math.floor(k / nx);
    return [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1,
      j > 0 ? k - nx : -1, j < ny - 1 ? k + nx : -1]
      .filter((n) => n >= 0);
  };
  const step = (a: number, b: number) => a % nx === b % nx ? dy : dx;
  const x = (k: number) => origin.easting + (k % nx + 0.5) * dx;
  const y = (k: number) => origin.northing + (Math.floor(k / nx) + 0.5) * dy;
  const queue = new Int32Array(active.length);
  const distance = drainDistances(active, edgeAt, neighbours, queue);
  const routable = (k: number) => edgeAt(k) !== undefined || neighbours(k).some(n => distance[n] > 0);
  let index = -1;
  let snap: Outlet["snap"];
  if (point) {
    const p = toUtm(point.lon, point.lat, crs.zone, crs.south);
    const i = Math.floor((p.easting - origin.easting) / dx);
    const j = Math.floor((p.northing - origin.northing) / dy);
    if (i >= 0 && i < nx && j >= 0 && j < ny && active[j * nx + i]) {
      index = j * nx + i;
    } else {
      if (point.snap) {
        let best = Infinity;
        for (let k = 0; k < active.length; k++) {
          if (!active[k]) continue;
          const d = Math.hypot(p.easting - x(k), p.northing - y(k));
          if (d <= point.snap.maxDistance && d < best && routable(k)) {
            best = d;
            index = k;
          }
        }
        if (index >= 0) {
          const used = fromUtm(x(index), y(index), crs.zone, crs.south);
          snap = { originalLon: point.lon, originalLat: point.lat,
            usedLon: used.lon, usedLat: used.lat, distance_m: best };
        }
      }
      // Preserve exact RangeError comparisons used by existing clients.
      if (index < 0) throw Object.defineProperty(new RangeError(point.snap
        ? `No drainable outlet within ${point.snap.maxDistance} m`
        : "Outlet must lie inside the catchment"), "code", { value: "OUTLET_OUTSIDE_CATCHMENT" });
    }
  } else {
    for (let k = 0; k < active.length; k++) {
      if (active[k] && (index < 0 || z[k] < z[index]) && routable(k)) index = k;
    }
  }
  if (index < 0) throw new RangeError("No isolated outlet to the grid edge");
  const path: number[] = [];
  let current = index;
  if (!edgeAt(index) && neighbours(index).every(n => active[n]))
    throw new RangeError("Outlet must be on the catchment boundary");
  let edge = edgeAt(current);
  while (!edge) {
    let next = -1;
    for (const n of neighbours(current)) {
      if (distance[n] <= 0 || (next >= 0 && distance[n] >= distance[next])) continue;
      if (current !== index && neighbours(n).some(k => active[k])) continue;
      next = n;
    }
    if (next < 0) throw new RangeError("Outlet has no isolated path to the grid edge");
    path.push(next);
    current = next;
    edge = edgeAt(current);
  }
  const resolved = resolveSlope(terrain, index, setting, neighbours, step);
  let length = 0, previous = index;
  for (const k of path) {
    length += step(previous, k);
    z[k] = z[index] - resolved.slope * length;
    previous = k;
  }
  return { index, edge, path, auto: !point, ...resolved,
    undrainedComponents: countComponents(active, neighbours, queue) - 1,
    ...(snap && { snapped: true, snap }) };
}
