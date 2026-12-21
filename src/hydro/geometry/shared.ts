export type Position = [longitude: number, latitude: number];

export type PolygonGeometry =
  | { type: "Polygon"; coordinates: Position[][] }
  | { type: "MultiPolygon"; coordinates: Position[][][] };

export type LineGeometry =
  | { type: "LineString"; coordinates: Position[] }
  | { type: "MultiLineString"; coordinates: Position[][] };

export interface GeometryFeature {
  name: string;
  attributes: Record<string, unknown>;
  geometry: PolygonGeometry | LineGeometry;
}

export type GeometryErrorCode =
  | "unsupported-format" | "size-limit" | "invalid-text" | "invalid-geometry"
  | "invalid-json" | "invalid-kml" | "invalid-zip" | "unsupported-zip"
  | "invalid-shapefile" | "invalid-dbf" | "missing-crs" | "unsupported-crs";

export class GeometryImportError extends RangeError {
  constructor(readonly code: GeometryErrorCode, message: string) {
    super(message);
    this.name = "GeometryImportError";
  }
}

export const maxFileBytes = 32 * 1024 * 1024;
export const maxPositions = 1_000_000;
export const maxFeatures = 100_000;

export function fail(code: GeometryErrorCode, message: string): never {
  throw new GeometryImportError(code, message);
}

export function decodeText(bytes: Uint8Array): string {
  // Honor XML/WKT/JSON byte-order marks when present. Unmarked text is UTF-8.
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return fail("invalid-text", "The file contains invalid text encoding");
  }
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function list<T>(value: unknown, min: number, read: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length < min)
    fail("invalid-geometry", "A coordinate array has too few positions or parts");
  if (value.length > maxPositions) fail("size-limit", "Too many geometry positions or parts");
  return value.map(read);
}

export function position(value: unknown): Position {
  if (!Array.isArray(value) || value.length < 2)
    fail("invalid-geometry", "Expected a longitude and latitude pair");
  const [x, y] = value;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x)
    || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)
    fail("invalid-geometry", "Invalid WGS84 longitude or latitude");
  return [x, y];
}

export function line(value: unknown): Position[] {
  return list(value, 2, position);
}

export function ring(value: unknown): Position[] {
  const points = list(value, 4, position);
  const first = points[0], last = points[points.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1])
    fail("invalid-geometry", "A polygon ring must be closed");
  return points;
}

/** Twice the signed planar area, using the first vertex as the origin.
 * Erickson, Winding Numbers, §2: https://jeffe.cs.illinois.edu/teaching/comptop/2023/notes/02-winding-number.html
 */
export function signedAreaTwice(points: readonly (readonly number[])[]): number {
  const [x, y] = points[0];
  let area = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], q = points[i + 1];
    area += (p[0] - x) * (q[1] - y) - (q[0] - x) * (p[1] - y);
  }
  return area;
}

// Even-odd crossing test on one ring.
export function insideRing(points: readonly (readonly number[])[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay))
      inside = !inside;
  }
  return inside;
}
