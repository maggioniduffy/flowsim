import { sampleDemBilinear, type CatchmentPolygon } from "../terrain/clip";
import type { Dem, DemSource } from "../terrain/dem";
import { tmForward } from "../terrain/utm";
import { fail, line, list, position, ring, signedAreaTwice, type LineGeometry, type Position } from "./geometry/shared";

export type MorphometryIssue =
  | "dem-coverage" | "dem-nodata" | "dem-invalid" | "no-basin-cells"
  | "outlet-unknown" | "channel-disconnected" | "channel-zero-length";

interface ElevationProvenance {
  source?: DemSource;
  period?: string;
  issues: MorphometryIssue[];
}

export interface BasinMorphometry extends ElevationProvenance {
  basinAreaKm2: number;
  perimeterM: number;
  minElevationM?: number;
  maxElevationM?: number;
  meanElevationM?: number;
  outletElevationM?: number;
  meanElevationAboveOutletM?: number;
  basinReliefToOutletM?: number;
  meanBasinSlopeMPerM?: number;
}

export interface ChannelMorphometry extends ElevationProvenance {
  mainChannelLengthM: number;
  startElevationM?: number;
  endElevationM?: number;
  elevationDropM?: number;
  channelSlopeMPerM?: number;
}

export interface BasinMorphometryOptions {
  dem?: Dem;
  outlet?: Position;
}

const unwrap = (lon: number, reference: number) => lon + 360 * Math.round((reference - lon) / 360);

function bounds(parts: Position[][]) {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const part of parts)
    for (const [x, y] of part) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }
  return { west, east, south, north };
}

function unwrapParts(parts: Position[][]): void {
  const reference = parts[0][0][0];
  for (const part of parts)
    for (const point of part) point[0] = unwrap(point[0], reference);
}

function metricProjection(parts: Position[][]) {
  const { west, east, south, north } = bounds(parts);
  const lon0 = (west + east) / 2;
  // Karney (2011), eqs. (5), (13): remove the central scale from
  // tmForward. Translation to a local origin cancels in area and length.
  // https://arxiv.org/pdf/1002.1417
  // UTM scale: IOGP Guidance Note 7-2 §3.2.3.1, Table 4.
  // https://www.iogp.org/wp-content/uploads/2019/09/373-07-02.pdf#page=49
  const scale = 0.9996, origin = tmForward(lon0, (south + north) / 2, lon0);
  return ([lon, lat]: Position): Position => {
    if (Math.abs(lon - lon0) > 60) fail("invalid-geometry", "Geometry is too wide for a local transverse Mercator projection");
    const { x, y } = tmForward(lon, lat, lon0);
    if (!Number.isFinite(x) || !Number.isFinite(y))
      fail("invalid-geometry", "Geometry cannot be projected to metres");
    return [(x - origin.x) / scale, (y - origin.y) / scale];
  };
}

function pathLength(points: Position[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++)
    length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return length;
}

function raster(dem: Dem, issues: Set<MorphometryIssue>) {
  const { width, height, elevation, geotransform: t } = dem;
  if (dem.crs.epsg !== 4326 || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || width * height !== elevation.length
    || ![t.originX, t.originY, t.pixelWidth, t.pixelHeight].every(Number.isFinite)
    || t.pixelWidth <= 0 || t.pixelHeight <= 0) {
    issues.add("dem-invalid");
    return undefined;
  }
  const longitude = (col: number) => t.originX + (col + 0.5) * t.pixelWidth;
  const latitude = (row: number) => t.originY - (row + 0.5) * t.pixelHeight;
  const normalize = (lon: number) => unwrap(lon, t.originX + width * t.pixelWidth / 2);
  // Tile IDs use the existing terrain convention (glo30.ts), with a lower-left 1° origin.
  const missing = new Set(dem.missingTiles);
  const absentTile = (lon: number, lat: number) => {
    if (!missing.size) return false;
    const x = Math.floor(unwrap(lon, 0)), y = Math.floor(lat);
    const id = (y < 0 ? "S" : "N") + String(Math.abs(y)).padStart(2, "0") + "_00_"
      + (x < 0 ? "W" : "E") + String(Math.abs(x)).padStart(3, "0") + "_00";
    return missing.has(id);
  };
  function cell(col: number, row: number): number | undefined {
    if (col < 0 || col >= width || row < 0 || row >= height) {
      issues.add("dem-coverage");
      return undefined;
    }
    const z = elevation[row * width + col];
    if (!Number.isFinite(z) || z === dem.nodataValue || z === Math.fround(dem.nodataValue ?? NaN)
      || absentTile(longitude(col), latitude(row))) {
      issues.add("dem-nodata");
      return undefined;
    }
    return z;
  }
  function sample([x, lat]: Position): number | undefined {
    const lon = normalize(x);
    const c = (lon - t.originX) / t.pixelWidth - 0.5, r = (t.originY - lat) / t.pixelHeight - 0.5;
    // Coordinates formed by multiplying an index by the geotransform can land
    // a few ulps away from that index. Tolerate rounding at raster centres.
    const tolerance = 1e-9;
    if (c < -tolerance || c > width - 1 + tolerance || r < -tolerance || r > height - 1 + tolerance) {
      issues.add("dem-coverage");
      return undefined;
    }
    const col = Math.max(0, Math.min(width - 1, c)), row = Math.max(0, Math.min(height - 1, r));
    for (const j of new Set([Math.floor(row), Math.ceil(row)]))
      for (const i of new Set([Math.floor(col), Math.ceil(col)]))
        if (cell(i, j) === undefined) return undefined;
    return sampleDemBilinear(dem, lon, lat);
  }
  return { cell, sample, longitude, latitude, normalize };
}

// Hirt et al. (2018), §2.2.1, eq. (1) and (4)–(7).
// https://mediatum.ub.tum.de/doc/1429827/document.pdf#page=6
// WGS84 defining parameters: https://earth-info.nga.mil/?action=wgs84&dir=wgs84
function derivativeRuns(lat: number, t: Dem["geotransform"]): [number, number] {
  const radians = Math.PI / 180, a = 6378137, f = 1 / 298.257223563, e2 = f * (2 - f);
  const latitude = lat * radians, w = Math.sqrt(1 - e2 * Math.sin(latitude) ** 2);
  return [2 * t.pixelWidth * radians * a / w * Math.cos(latitude),
    2 * t.pixelHeight * radians * a * (1 - e2) / w ** 3];
}

interface CellRange { left: number; right: number }

function scanRow(polygons: Position[][][], y: number, t: Dem["geotransform"]): CellRange[] {
  const ranges: CellRange[] = [];
  for (const polygon of polygons) {
    const crossings: number[] = [];
    for (const ring of polygon)
      for (let i = 1; i < ring.length; i++) {
        const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
        if ((ay > y) !== (by > y)) crossings.push(ax + (bx - ax) * (y - ay) / (by - ay));
      }
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2)
      ranges.push({
        left: Math.ceil((crossings[i] - t.originX) / t.pixelWidth - 0.5),
        right: Math.ceil((crossings[i + 1] - t.originX) / t.pixelWidth - 0.5),
      });
  }
  return ranges.sort((a, b) => a.left - b.left);
}

function basinElevations(result: BasinMorphometry, polygons: Position[][][], dem: Dem,
  outlet: Position | undefined, issues: Set<MorphometryIssue>): void {
  const data = raster(dem, issues);
  if (!data) return;
  const { width, height, geotransform: t } = dem;
  const parts = polygons.flat(), original = bounds(parts);
  const middle = (original.west + original.east) / 2, shift = data.normalize(middle) - middle;
  for (const part of parts) for (const point of part) point[0] += shift;
  const { west, east, south, north } = bounds(parts);
  const coverage = west >= t.originX && east <= t.originX + width * t.pixelWidth
    && north <= t.originY && south >= t.originY - height * t.pixelHeight;
  if (!coverage) issues.add("dem-coverage");
  if (outlet) result.outletElevationM = data.sample(outlet);
  else issues.add("outlet-unknown");
  if (!coverage) return;

  const top = Math.max(0, Math.floor((t.originY - north) / t.pixelHeight - 0.5) + 1);
  const bottom = Math.min(height, Math.floor((t.originY - south) / t.pixelHeight - 0.5) + 1);
  const edges = parts.reduce((sum, part) => sum + part.length, 0);
  if (edges * (bottom - top) > 100_000_000)
    fail("size-limit", "The basin and DEM combination exceeds the morphometry work limit");
  let cells = 0, elevations = 0, slopes = 0, mean = 0, meanSlope = 0, min = Infinity, max = -Infinity;
  for (let row = top; row < bottom; row++) {
    const lat = data.latitude(row), [dx, dy] = derivativeRuns(lat, t);
    let previousRight = 0;
    for (const { left, right } of scanRow(polygons, lat, t)) {
      const end = Math.min(width, right);
      // Intervals from overlapping parts are visited only once.
      for (let col = Math.max(previousRight, left); col < end; col++) {
        cells++;
        const z = data.cell(col, row);
        if (z === undefined) continue;
        min = Math.min(min, z);
        max = Math.max(max, z);
        mean += (z - mean) / ++elevations;
        const w = data.cell(col - 1, row), e = data.cell(col + 1, row);
        const n = data.cell(col, row - 1), s = data.cell(col, row + 1);
        if (w === undefined || e === undefined || n === undefined || s === undefined) continue;
        const slope = Math.hypot((e - w) / dx, (n - s) / dy);
        if (!Number.isFinite(slope)) {
          issues.add("dem-invalid");
          continue;
        }
        meanSlope += (slope - meanSlope) / ++slopes;
      }
      previousRight = Math.max(previousRight, end);
    }
  }
  if (!cells) issues.add("no-basin-cells");
  if (cells && elevations === cells) {
    result.minElevationM = min;
    result.maxElevationM = max;
    result.meanElevationM = mean;
    if (result.outletElevationM !== undefined) {
      result.meanElevationAboveOutletM = mean - result.outletElevationM;
      result.basinReliefToOutletM = max - result.outletElevationM;
    }
  }
  if (cells && slopes === cells) result.meanBasinSlopeMPerM = meanSlope;
}

/** Basin dimensions and optional statistics across native raster cell centres. */
export function measureBasin(polygon: CatchmentPolygon, options: BasinMorphometryOptions = {}): BasinMorphometry {
  const readPart = (value: unknown) => list(value, 1, ring);
  const polygons = polygon.type === "Polygon" ? [readPart(polygon.coordinates)]
    : list(polygon.coordinates, 1, readPart);
  const parts = polygons.flat();
  unwrapParts(parts);
  const project = metricProjection(parts);
  let areaM2 = 0, perimeterM = 0;
  for (const rings of polygons) {
    let partAreaM2 = 0;
    for (const [index, ring] of rings.entries()) {
      const points = ring.map(project);
      const area = Math.abs(signedAreaTwice(points)) / 2;
      if (!area) fail("invalid-geometry", "A basin ring has zero area");
      partAreaM2 += index === 0 ? area : -area;
      perimeterM += pathLength(points);
    }
    if (partAreaM2 <= 0) fail("invalid-geometry", "Basin holes must leave a positive area");
    areaM2 += partAreaM2;
  }
  const result: BasinMorphometry = { basinAreaKm2: areaM2 / 1_000_000, perimeterM, issues: [] };
  if (options.dem) {
    const dem = options.dem, issues = new Set<MorphometryIssue>();
    result.source = dem.source;
    result.period = dem.source.period;
    basinElevations(result, polygons, dem, options.outlet && position(options.outlet), issues);
    result.issues = Array.from(issues);
  }
  return result;
}

/** The line is directed from the upstream end to the outlet. Slope is signed. */
export function measureChannel(geometry: LineGeometry, dem?: Dem): ChannelMorphometry {
  const parts = geometry.type === "LineString" ? [line(geometry.coordinates)] : list(geometry.coordinates, 1, line);
  unwrapParts(parts);
  const project = metricProjection(parts);
  const mainChannelLengthM = parts.reduce((sum, part) => sum + pathLength(part.map(project)), 0);
  const issues = new Set<MorphometryIssue>();
  const connected = parts.every((part, i) => {
    if (!i) return true;
    const prior = parts[i - 1][parts[i - 1].length - 1];
    return prior[0] === part[0][0] && prior[1] === part[0][1];
  });
  if (!connected) issues.add("channel-disconnected");
  if (!mainChannelLengthM) issues.add("channel-zero-length");
  const result: ChannelMorphometry = { mainChannelLengthM, issues: [] };
  if (dem) {
    result.source = dem.source;
    result.period = dem.source.period;
    const data = raster(dem, issues);
    if (data && connected) {
      const last = parts[parts.length - 1];
      result.startElevationM = data.sample(parts[0][0]);
      result.endElevationM = data.sample(last[last.length - 1]);
      if (result.startElevationM !== undefined && result.endElevationM !== undefined) {
        result.elevationDropM = result.startElevationM - result.endElevationM;
        if (mainChannelLengthM) result.channelSlopeMPerM = result.elevationDropM / mainChannelLengthM;
      }
    }
  }
  result.issues = Array.from(issues);
  return result;
}
