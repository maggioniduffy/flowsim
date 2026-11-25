import type { ClippedTerrain } from "./clip";
import type { Dem } from "./dem";
import { fromUtm } from "./utm";

/** A coefficient and its attribution. */
export interface ManningValue { n: number; source: string }
/** Attribution and active-cell count for a coefficient. */
export interface ManningProvenance {
  key: string;
  n: number;
  source: string;
  verified: boolean;
  cells: number;
}
/** Grid-aligned coefficients and their provenance. */
export interface ManningMap {
  field: Float64Array;
  provenance: ManningProvenance[];
}
/** A north-up categorical geographic raster. */
export interface ClassRaster {
  width: number;
  height: number;
  classes: Int32Array | Uint8Array | Uint16Array | Float64Array;
  crs: { epsg: number | null };
  geotransform: Dem["geotransform"];
}
function validate(value: ManningValue): void {
  if (!Number.isFinite(value.n) || value.n < 0)
    throw new RangeError("Invalid Manning value");
}
function entry(key: string, value: ManningValue, cells: number) {
  return { key, n: value.n, source: value.source,
    verified: value.source.trim().length > 0, cells };
}
/** Assign a constant coefficient to each active terrain cell. */
export function constantManning(
  terrain: ClippedTerrain, value: ManningValue,
): ManningMap {
  validate(value);
  const field = new Float64Array(terrain.active.length);
  let cells = 0;
  for (let i = 0; i < field.length; i++) {
    if (terrain.active[i]) { field[i] = value.n; cells++; }
  }
  return { field, provenance: cells ? [entry("constant", value, cells)] : [] };
}
/** Sample categorical raster classes at active terrain cell centres. */
export function classManning(
  terrain: ClippedTerrain, raster: ClassRaster,
  table: Record<string, ManningValue>,
): ManningMap {
  if (raster.crs.epsg !== 4326) throw new Error("Raster must use EPSG:4326");
  for (const value of Object.values(table)) validate(value);
  const field = new Float64Array(terrain.active.length);
  const counts = new Map<string, number>();
  const { nx, dx, dy } = terrain.grid;
  const t = raster.geotransform;
  let missing = 0;
  for (let i = 0; i < field.length; i++) {
    if (!terrain.active[i]) continue;
    const point = fromUtm(
      terrain.origin.easting + (i % nx + 0.5) * dx,
      terrain.origin.northing + (Math.floor(i / nx) + 0.5) * dy,
      terrain.crs.zone, terrain.crs.south,
    );
    const col = Math.floor((point.lon - t.originX) / t.pixelWidth);
    const row = Math.floor((t.originY - point.lat) / t.pixelHeight);
    const code = col >= 0 && col < raster.width && row >= 0 &&
      row < raster.height ? raster.classes[row * raster.width + col] : NaN;
    const key = String(code);
    if (!Number.isFinite(code) || !Object.hasOwn(table, key)) {
      missing++;
      continue;
    }
    field[i] = table[key].n;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (missing) throw new Error(`${missing} active cells have no Manning class`);
  const provenance = [...counts.keys()].sort().map((key) =>
    entry(key, table[key], counts.get(key)!));
  return { field, provenance };
}
