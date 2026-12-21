import { fromUtm } from "../../terrain/utm";
import { readProjection, type Projection } from "./prj";
import {
  decodeText, fail, insideRing, maxFeatures, maxPositions, position, signedAreaTwice,
  type GeometryFeature, type LineGeometry, type PolygonGeometry, type Position,
} from "./shared";
import type { ZipMembers } from "./zip";

function invalid(): never {
  return fail("invalid-shapefile", "Invalid shapefile header, record or part");
}

interface Attributes {
  count: number;
  row(index: number): Record<string, unknown> | undefined;
}

// dBASE III/IV and Level 5 field/record layouts: OGC 16-070r4, Annex C.
// https://docs.ogc.org/bp/16-070r4.html
function readDbf(bytes: Uint8Array, encoding?: string): Attributes {
  const bad = () => fail("invalid-dbf", "Invalid or unsupported attribute table");
  if (bytes.length < 33 || ![0x03, 0x04, 0x05].includes(bytes[0])) return bad();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = v.getUint32(4, true), header = v.getUint16(8, true), size = v.getUint16(10, true);
  if (count > maxFeatures) fail("size-limit", "Too many shapefile attributes");
  if (header < 33 || header > bytes.length || !size || count > Math.floor((bytes.length - header) / size)
    || bytes[14] || bytes[15] || (header - 33) % 32 || bytes[header - 1] !== 13)
    return bad();
  // Without a code-page declaration, the encoding is sin verificar.
  let decoder: TextDecoder;
  try {
    const label = encoding?.trim().toLowerCase();
    decoder = new TextDecoder(label === "65001" ? "utf-8" : label === "1252" ? "windows-1252" : label || "windows-1252", { fatal: true });
  } catch {
    return fail("invalid-dbf", "Unsupported attribute text encoding");
  }
  const fields: { name: string; offset: number; length: number }[] = [];
  const names = new Set<string>();
  let offset = 1;
  for (let i = 32; i < header - 1; i += 32) {
    const rawName = bytes.subarray(i, i + 11);
    const end = rawName.indexOf(0);
    const name = String.fromCharCode(...rawName.subarray(0, end < 0 ? 11 : end)).trim();
    const length = bytes[i + 16], type = String.fromCharCode(bytes[i + 11]);
    if (!name || names.has(name) || !length || offset + length > size || !/^[CDFLN]$/.test(type)) return bad();
    fields.push({ name, offset, length });
    names.add(name);
    offset += length;
  }
  if (offset !== size) return bad();
  if (fields.length * count > 1_000_000) fail("size-limit", "Too many shapefile attribute values");
  return {
    count,
    row(index) {
      if (index >= count) return bad();
      const start = header + index * size;
      if (bytes[start] === 0x2a) return undefined;
      if (bytes[start] !== 0x20) return bad();
      try {
        return Object.fromEntries(fields.map((field) => [field.name,
          decoder.decode(bytes.subarray(start + field.offset, start + field.offset + field.length)).trim()]));
      } catch {
        return bad();
      }
    },
  };
}

function polygonParts(parts: Position[][], projection: Projection): PolygonGeometry {
  const outer: { area: number; points: Position[]; rings: Position[][] }[] = [];
  const holes: Position[][] = [];
  for (const part of parts) {
    const first = part[0], last = part.at(-1);
    if (part.length < 4 || first[0] !== last?.[0] || first[1] !== last[1]) return invalid();
    const area = signedAreaTwice(part);
    if (!Number.isFinite(area) || area === 0) return invalid();
    if (area < 0) outer.push({ area: -area, points: part, rings: [part] });
    else holes.push(part);
  }
  if (!outer.length) return invalid();
  let work = 0;
  for (const hole of holes) {
    let enclosing: typeof outer[number] | undefined;
    for (const shell of outer) {
      work += 1 + shell.points.length;
      if (work > 10_000_000) fail("size-limit", "Shapefile polygon rings are too complex");
      if (enclosing && shell.area >= enclosing.area) continue;
      // The midpoint avoids ambiguous containment when rings share a vertex.
      const x = (hole[0][0] + hole[1][0]) / 2, y = (hole[0][1] + hole[1][1]) / 2;
      if (insideRing(shell.points, x, y)) enclosing = shell;
    }
    if (!enclosing) return invalid();
    enclosing.rings.push(hole);
  }
  const coordinates = outer.map(({ rings }) => rings.map((ring) => projectPart(ring, projection)));
  return coordinates.length === 1 ? { type: "Polygon", coordinates: coordinates[0] }
    : { type: "MultiPolygon", coordinates };
}

function projectPart(part: Position[], projection: Projection): Position[] {
  return part.map(([x, y]) => {
    if (!projection) return position([x, y]);
    const { lon, lat } = fromUtm(x, y, projection.zone, projection.south);
    return position([lon, lat]);
  });
}

// Shapefile Technical Description, main header and Polygon/PolyLine tables for
// XY, M and Z records. https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf
function readShapes(bytes: Uint8Array, attrs: Attributes, projection: Projection, fallback: string): GeometryFeature[] {
  if (bytes.length < 100) return invalid();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = (offset: number) => v.getUint32(offset, true);
  const shape = le(32);
  if (v.getUint32(0) !== 9994 || v.getUint32(24) * 2 !== bytes.length || le(28) !== 1000
    || ![3, 5, 13, 15, 23, 25].includes(shape))
    return invalid();
  const result: GeometryFeature[] = [];
  let offset = 100, record = 0, positions = 0;
  while (offset < bytes.length) {
    if (bytes.length - offset < 12 || record >= attrs.count || v.getUint32(offset) !== record + 1)
      return invalid();
    const size = v.getUint32(offset + 4) * 2, start = offset + 8, end = start + size;
    if (size < 4 || end > bytes.length) return invalid();
    const type = le(start), attributes = attrs.row(record++);
    offset = end;
    if (type === 0 && size === 4) continue;
    if (type !== shape || size < 44) return invalid();
    const count = le(start + 36), pointCount = le(start + 40);
    const xy = start + 44 + 4 * count, xyEnd = xy + 16 * pointCount;
    if (!count || count > pointCount || xyEnd > end) return invalid();
    positions += pointCount;
    if (positions > maxPositions) fail("size-limit", "Too many shapefile positions");
    const extra = 16 + 8 * pointCount;
    if (type < 10 ? end !== xyEnd : type < 20
      ? end !== xyEnd + extra && end !== xyEnd + 2 * extra
      : end !== xyEnd && end !== xyEnd + extra)
      return invalid();
    const parts: Position[][] = [];
    let first = le(start + 44);
    if (first !== 0) return invalid();
    for (let j = 0; j < count; j++) {
      const next = j + 1 === count ? pointCount : le(start + 44 + 4 * (j + 1));
      if (next - first < 2 || next > pointCount) return invalid();
      const points: Position[] = [];
      for (let k = first; k < next; k++) {
        const x = v.getFloat64(xy + 16 * k, true), y = v.getFloat64(xy + 16 * k + 8, true);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return invalid();
        points.push([x, y]);
      }
      parts.push(points);
      first = next;
    }
    if (!attributes) continue;
    let geometry: PolygonGeometry | LineGeometry;
    if (type % 10 === 5) geometry = polygonParts(parts, projection);
    else {
      const lines = parts.map((part) => projectPart(part, projection));
      geometry = lines.length === 1 ? { type: "LineString", coordinates: lines[0] }
        : { type: "MultiLineString", coordinates: lines };
    }
    const named = Object.entries(attributes).find(([name]) => name.toLowerCase() === "name")?.[1];
    result.push({ name: typeof named === "string" && named ? named : fallback, geometry, attributes });
  }
  if (record !== attrs.count) return invalid();
  return result;
}

export async function readShapefile(files: ZipMembers): Promise<GeometryFeature[]> {
  const result: GeometryFeature[] = [];
  for (const [name, read] of files) {
    if (!name.endsWith(".shp")) continue;
    const prefix = name.slice(0, -4);
    const prj = files.get(prefix + ".prj"), dbf = files.get(prefix + ".dbf"), cpg = files.get(prefix + ".cpg");
    if (!prj) return fail("missing-crs", "Missing projection file for " + name.slice(0, 160));
    if (!dbf) return fail("invalid-dbf", "Missing attribute table for " + name.slice(0, 160));
    const projection = readProjection(decodeText(await prj()));
    const encoding = cpg && decodeText(await cpg());
    const shapes = readShapes(await read(), readDbf(await dbf(), encoding), projection,
      prefix.split("/").pop() ?? prefix);
    if (result.length + shapes.length > maxFeatures) fail("size-limit", "Too many shapefile features");
    for (const shape of shapes) result.push(shape);
  }
  if (!result.length) fail("invalid-shapefile", "No polygon or line shapefile records were found");
  return result;
}
