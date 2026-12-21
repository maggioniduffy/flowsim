import type { Grid } from "../core/grid";
import type { Dem, DemSource } from "./dem";
import { fromUtm, toUtm, utmEpsg, utmZone } from "./utm";
/** Polygon coordinates are longitude and latitude in degrees.
 * Antimeridian crossings and Norway/Svalbard special zones are unsupported. */
export interface CatchmentPolygon {
  type: "Polygon" | "MultiPolygon";
  coordinates: number[][][] | number[][][][];
}
/** Grid cell size and wall height are in metres. */
export interface ClipOptions {
  cellSize: number;
  zone?: number;
  south?: boolean;
  wallHeight?: number;
  maxCells?: number;
}
/** Grid elevations and UTM origin are in metres. Arrays use j * nx + i,
 * with j = 0 south; wall elevation is a numerical choice, not physical. */
export interface ClippedTerrain {
  grid: Grid;
  z: Float64Array;
  active: Uint8Array;
  rainFactors: Float64Array;
  activeCount: number;
  origin: {
    easting: number;
    northing: number;
  };
  crs: {
    epsg: number;
    zone: number;
    south: boolean;
  };
  wallElevation: number;
  samplesPerAxis: number;
  source: DemSource;
}
type Point = {
  x: number;
  y: number;
};
function sample(dem: Dem, lon: number, lat: number): number {
  const t = dem.geotransform;
  let c = (lon - t.originX) / t.pixelWidth - 0.5;
  let r = (t.originY - lat) / t.pixelHeight - 0.5;
  if (c < -0.5 || c > dem.width - 0.5 || r < -0.5 || r > dem.height - 0.5)
    return NaN;
  c = Math.max(0, Math.min(dem.width - 1, c));
  r = Math.max(0, Math.min(dem.height - 1, r));
  const c0 = Math.floor(c), r0 = Math.floor(r);
  const c1 = Math.min(c0 + 1, dem.width - 1), r1 = Math.min(r0 + 1,
    dem.height - 1);
  const u = c - c0, v = r - r0;
  let result = 0;
  for (const [col, row, weight] of [
    [c0, r0, (1 - u) * (1 - v)],
    [c1, r0, u * (1 - v)],
    [c0, r1, (1 - u) * v],
    [c1, r1, u * v],
  ]) {
    if (weight !== 0)
      result += dem.elevation[row * dem.width + col] * weight;
  }
  return result;
}
export { sample as sampleDemBilinear };

function contains(rings: Point[][], x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const p = ring[i], q = ring[j];
      if ((p.y > y) !== (q.y > y) && x < (q.x - p.x) * (y - p.y) / (q.y
        - p.y) + p.x)
        inside = !inside;
    }
  return inside;
}
/** Clip a DEM to a polygon and construct a UTM grid in metres.
 * Bilinear nodes are pixel centres; each cell is a k × k sample average.
 * Walls use elevation as a numerical choice, not a physical boundary.
 * Antimeridian crossings and Norway/Svalbard special zones are unsupported. */
export function demToGrid(
  dem: Dem,
  polygon: CatchmentPolygon,
  options: ClipOptions,
): ClippedTerrain {
  if (dem.crs.epsg !== 4326)
    throw new Error("DEM must use EPSG:4326");
  const { cellSize } = options, wallHeight = options.wallHeight ?? 100,
    maxCells = options.maxCells ?? 4000000;
  if (
    !Number.isFinite(cellSize) || cellSize <= 0 ||
    !Number.isFinite(wallHeight) || wallHeight <= 0 ||
    !Number.isFinite(maxCells) || maxCells < 1
  )
    throw new RangeError("Invalid clipping options");
  if (!polygon || (polygon.type !== "Polygon"
    && polygon.type !== "MultiPolygon") || !Array.isArray(polygon.coordinates))
    throw new RangeError("Invalid polygon");
  const polygons = polygon.type === "Polygon"
    ? [polygon.coordinates as number[][][]]
    : polygon.coordinates as number[][][][];
  const rings: number[][][] = [];
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat =
    -Infinity;
  for (const poly of polygons) {
    if (!Array.isArray(poly) || !poly.length)
      throw new RangeError("Invalid polygon rings");
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 4)
        throw new RangeError("Invalid polygon ring");
      for (const p of ring) {
        if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0])
          || !Number.isFinite(p[1]))
          throw new RangeError("Invalid polygon position");
        minLon = Math.min(minLon, p[0]);
        maxLon = Math.max(maxLon, p[0]);
        minLat = Math.min(minLat, p[1]);
        maxLat = Math.max(maxLat, p[1]);
      }
      rings.push(ring);
    }
  }
  if (!rings.length)
    throw new RangeError("Empty polygon");
  const latCentre = (minLat + maxLat) / 2;
  const zone = options.zone ?? utmZone((minLon + maxLon) / 2, latCentre).zone;
  const south = options.south ?? (latCentre < 0);
  const epsg = utmEpsg(zone, south);
  const project = (p: number[]): Point => {
    const projected = toUtm(p[0], p[1], zone, south);
    return { x: projected.easting, y: projected.northing };
  };
  let vertexMinX = Infinity, vertexMaxX = -Infinity;
  let vertexMinY = Infinity, vertexMaxY = -Infinity;
  for (const ring of rings)
    for (const vertex of ring) {
      const p = project(vertex);
      vertexMinX = Math.min(vertexMinX, p.x);
      vertexMaxX = Math.max(vertexMaxX, p.x);
      vertexMinY = Math.min(vertexMinY, p.y);
      vertexMaxY = Math.max(vertexMaxY, p.y);
    }
  const vertexNx = Math.ceil(vertexMaxX / cellSize) -
    Math.floor(vertexMinX / cellSize) + 2;
  const vertexNy = Math.ceil(vertexMaxY / cellSize) -
    Math.floor(vertexMinY / cellSize) + 2;
  if (!Number.isSafeInteger(vertexNx * vertexNy) ||
    vertexNx * vertexNy > maxCells)
    throw new RangeError("Grid exceeds maxCells");
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const projectedRings = rings.map((ring) => {
    const output: Point[] = [];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], a = project(p),
        b = project(q);
      const count = Math.max(
        1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (cellSize / 2)),
      );
      for (let k = 0; k < count; k++) {
        const point = project([
          p[0] + (q[0] - p[0]) * k / count,
          p[1] + (q[1] - p[1]) * k / count,
        ]);
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y);
        maxY = Math.max(maxY, point.y);
        output.push(point);
      }
    }
    return output;
  });
  const left = Math.floor(minX / cellSize) - 1, right = Math.ceil(maxX
    / cellSize) + 1;
  const bottom = Math.floor(minY / cellSize) - 1, top = Math.ceil(maxY
    / cellSize) + 1;
  const nx = right - left, ny = top - bottom;
  if (!Number.isSafeInteger(nx * ny) || nx * ny > maxCells)
    throw new RangeError("Grid exceeds maxCells");
  const grid = { nx, ny, dx: cellSize, dy: cellSize };
  const origin = { easting: left * cellSize, northing: bottom * cellSize };
  const z = new Float64Array(nx * ny), active = new Uint8Array(nx * ny),
    rainFactors = new Float64Array(nx * ny);
  // Approximate metres per degree only to select the sampling density.
  const s = Math.min(dem.geotransform.pixelHeight,
    dem.geotransform.pixelWidth * Math.cos(latCentre * Math.PI / 180)) * 111320;
  const samplesPerAxis = Math.max(1, Math.ceil(cellSize / s));
  let activeCount = 0, bad = 0, maxBed = -Infinity;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const index = j * nx + i;
      if (!contains(projectedRings, origin.easting + (i + 0.5) * cellSize,
        origin.northing + (j + 0.5) * cellSize))
        continue;
      active[index] = 1;
      rainFactors[index] = 1;
      activeCount++;
      let sum = 0;
      for (let y = 0; y < samplesPerAxis; y++)
        for (let x = 0; x < samplesPerAxis; x++) {
          const p = fromUtm(
            origin.easting + (i + (x + 0.5) / samplesPerAxis) * cellSize,
            origin.northing + (j + (y + 0.5) / samplesPerAxis) * cellSize,
            zone, south,
          );
          sum += sample(dem, p.lon, p.lat);
        }
      const value = sum / (samplesPerAxis * samplesPerAxis);
      if (!Number.isFinite(value))
        bad++;
      else {
        z[index] = value;
        maxBed = Math.max(maxBed, value);
      }
    }
  if (!activeCount)
    throw new RangeError("No active cells");
  if (bad)
    throw new Error(`${bad} active cells have nodata or lie outside the DEM`);
  const wallElevation = maxBed + wallHeight;
  for (let i = 0; i < z.length; i++)
    if (!active[i])
      z[i] = wallElevation;
  return {
    grid, z, active, rainFactors, activeCount, origin,
    crs: { epsg, zone, south },
    wallElevation, samplesPerAxis, source: dem.source,
  };
}
