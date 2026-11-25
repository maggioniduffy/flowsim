import type { ClippedTerrain } from "../terrain/clip";
import { fromUtm, toUtm } from "../terrain/utm";

export type LonLat = [number, number];
function position(terrain: ClippedTerrain, x: number, y: number): LonLat {
  const p = fromUtm(x, y, terrain.crs.zone, terrain.crs.south);
  return [p.lon, p.lat];
}
export function gridCorners(terrain: ClippedTerrain): LonLat[] {
  const { easting: x, northing: y } = terrain.origin;
  const { nx, ny, dx, dy } = terrain.grid;
  return [position(terrain, x, y), position(terrain, x + nx * dx, y),
    position(terrain, x + nx * dx, y + ny * dy), position(terrain, x, y + ny * dy)];
}
export function cellCentre(terrain: ClippedTerrain, i: number, j: number): LonLat {
  return position(terrain, terrain.origin.easting + (i + 0.5) * terrain.grid.dx,
    terrain.origin.northing + (j + 0.5) * terrain.grid.dy);
}
export function cellAt(terrain: ClippedTerrain, lon: number, lat: number): { i: number; j: number; index: number } | null {
  const p = toUtm(lon, lat, terrain.crs.zone, terrain.crs.south);
  const i = Math.floor((p.easting - terrain.origin.easting) / terrain.grid.dx);
  const j = Math.floor((p.northing - terrain.origin.northing) / terrain.grid.dy);
  if (!Number.isFinite(i) || !Number.isFinite(j) || i < 0 || j < 0 || i >= terrain.grid.nx || j >= terrain.grid.ny) return null;
  return { i, j, index: j * terrain.grid.nx + i };
}
