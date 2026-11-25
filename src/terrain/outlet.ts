import type { Edge } from "../core/scenario";
import type { ClippedTerrain } from "./clip";
import { toUtm } from "./utm";

/** An outlet and the inactive cells opened toward its grid edge. */
export interface Outlet {
  index: number;
  edge: Edge;
  path: number[];
  auto: boolean;
}

/** Open a level numerical channel through inactive cells to a grid edge. */
export function openOutlet(
  terrain: ClippedTerrain,
  point?: { lon: number; lat: number },
): Outlet {
  const { nx, ny, dx, dy } = terrain.grid;
  if (!terrain.activeCount)
    throw new RangeError("Catchment has no active cells");
  let index = -1;
  if (point) {
    const p = toUtm(point.lon, point.lat, terrain.crs.zone, terrain.crs.south);
    const i = Math.floor((p.easting - terrain.origin.easting) / dx);
    const j = Math.floor((p.northing - terrain.origin.northing) / dy);
    if (i < 0 || i >= nx || j < 0 || j >= ny ||
      !terrain.active[j * nx + i])
      throw new RangeError("Outlet must lie inside the catchment");
    index = j * nx + i;
  } else {
    for (let k = 0; k < terrain.active.length; k++) {
      if (!terrain.active[k]) continue;
      const i = k % nx;
      const j = Math.floor(k / nx);
      const boundary = i === 0 || i === nx - 1 || j === 0 || j === ny - 1 ||
        !terrain.active[k - 1] || !terrain.active[k + 1] ||
        !terrain.active[k - nx] || !terrain.active[k + nx];
      if (boundary && (index < 0 || terrain.z[k] < terrain.z[index])) index = k;
    }
  }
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
  const startEdge = edgeAt(index);
  if (startEdge) return { index, edge: startEdge, path: [], auto: !point };
  const parents = new Int32Array(nx * ny).fill(-2);
  const queue: number[] = [];
  for (const k of neighbours(index)) {
    if (!terrain.active[k]) {
      parents[k] = -1;
      queue.push(k);
    }
  }
  if (!queue.length)
    throw new RangeError("Outlet must be on the catchment boundary");
  let end = -1, edge: Edge | undefined;
  for (let head = 0; head < queue.length; head++) {
    const k = queue[head];
    edge = edgeAt(k);
    if (edge) { end = k; break; }
    for (const n of neighbours(k)) {
      if (!terrain.active[n] && parents[n] === -2) {
        parents[n] = k;
        queue.push(n);
      }
    }
  }
  if (!edge) throw new RangeError("Outlet has no path to the grid edge");
  const path: number[] = [];
  for (let k = end; k !== -1; k = parents[k]) path.push(k);
  path.reverse();
  for (const k of path) terrain.z[k] = terrain.z[index];
  return { index, edge, path, auto: !point };
}
