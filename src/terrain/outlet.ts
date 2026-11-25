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

/** Open a numerical, non-rising channel through the surrounding walls. */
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
  const i = index % nx;
  const j = Math.floor(index / nx);
  const distances = [i, nx - 1 - i, j, ny - 1 - j];
  const direction = distances.indexOf(Math.min(...distances));
  const edges: Edge[] = ["left", "right", "bottom", "top"];
  const steps = [-1, 1, -nx, nx];
  const path: number[] = [];
  let bed = terrain.z[index];
  for (let n = 1; n <= distances[direction]; n++) {
    const k = index + n * steps[direction];
    if (terrain.active[k]) bed = Math.min(bed, terrain.z[k]);
    else {
      // This running minimum is numerical, not a surveyed channel bed.
      terrain.z[k] = bed;
      path.push(k);
    }
  }
  return { index, edge: edges[direction], path, auto: !point };
}
