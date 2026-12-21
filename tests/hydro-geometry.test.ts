import { crc32, deflateRawSync } from "node:zlib";
import { expect, it } from "vitest";
import { importGeometry } from "../src/hydro/geometry";

const bytes = (text: string) => new TextEncoder().encode(text);
const line = [[5, 0], [6, 1]];
const kml = '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Hill &amp; creek</name>' +
  '<ExtendedData><Data name="area"><value>900</value></Data></ExtendedData><MultiGeometry>' +
  '<Polygon><outerBoundaryIs><LinearRing><coordinates>5,0,7 6,0 6,1 5,1 5,0</coordinates></LinearRing></outerBoundaryIs>' +
  '<innerBoundaryIs><LinearRing><coordinates>5.2,.2 5.3,.2 5.3,.3 5.2,.2</coordinates></LinearRing></innerBoundaryIs></Polygon>' +
  '<LineString><coordinates>5,0,15 6,1,30</coordinates></LineString></MultiGeometry></Placemark></kml>';

interface Member {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
  method?: number;
  size?: number;
  flags?: number;
  zip64?: boolean;
}

// Local and central headers from APPNOTE §§4.3.7, 4.3.12, 4.3.16.
function zip(members: Member[]): Uint8Array {
  const local: number[] = [], central: number[] = [];
  for (const member of members) {
    const name = bytes(member.name), payload = member.deflate ? deflateRawSync(member.data) : member.data;
    const extra = member.zip64 ? [1, 0, 0, 0] : [];
    const m = member.method ?? (member.deflate ? 8 : 0);
    const size = member.size ?? member.data.length, flags = member.flags ?? 0;
    const a = new DataView(new ArrayBuffer(30)), b = new DataView(new ArrayBuffer(46));
    a.setUint32(0, 0x04034b50, true);
    a.setUint16(4, 20, true);
    a.setUint16(6, flags, true);
    a.setUint16(8, m, true);
    a.setUint32(14, crc32(member.data), true);
    a.setUint32(18, payload.length, true);
    a.setUint32(22, size, true);
    a.setUint16(26, name.length, true);
    a.setUint16(28, extra.length, true);
    b.setUint32(0, 0x02014b50, true);
    new Uint8Array(b.buffer).set(new Uint8Array(a.buffer).subarray(4), 6);
    b.setUint32(42, local.length, true);
    local.push(...new Uint8Array(a.buffer), ...name, ...extra, ...payload);
    central.push(...new Uint8Array(b.buffer), ...name, ...extra);
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, members.length, true);
  end.setUint16(10, members.length, true);
  end.setUint32(12, central.length, true);
  end.setUint32(16, local.length, true);
  return Uint8Array.from([...local, ...central, ...new Uint8Array(end.buffer)]);
}

const geographic = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const utm = 'PROJCS["WGS 84 / UTM zone 31N",' + geographic +
  ',PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",3],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';
const utmSouth = 'PROJCRS["WGS 84 / UTM zone 31S",' +
  'BASEGEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563,LENGTHUNIT["metre",1]]],PRIMEM["Greenwich",0,ANGLEUNIT["degree",0.0174532925199433]],ID["EPSG",4326]],' +
  'CONVERSION["UTM zone 31S",METHOD["Transverse Mercator"],PARAMETER["Latitude of natural origin",0],PARAMETER["Longitude of natural origin",3],PARAMETER["Scale factor at natural origin",0.9996],PARAMETER["False easting",500000],PARAMETER["False northing",10000000]],' +
  'CS[Cartesian,2],AXIS["(E)",east,LENGTHUNIT["metre",1]],AXIS["(N)",north,LENGTHUNIT["metre",1]],ID["EPSG",32731]]';

// Synthetic single record, per Shapefile Technical Description.
function shp(type: number, parts: number[][][]): Uint8Array {
  const points = parts.flat(), xyEnd = 44 + 4 * parts.length + 16 * points.length;
  const size = xyEnd + (type >= 10 ? 16 + 8 * points.length : 0);
  const v = new DataView(new ArrayBuffer(108 + size));
  v.setUint32(0, 9994);
  v.setUint32(24, v.byteLength / 2);
  v.setUint32(28, 1000, true);
  v.setUint32(32, type, true);
  v.setUint32(100, 1);
  v.setUint32(104, size / 2);
  v.setUint32(108, type, true);
  v.setUint32(144, parts.length, true);
  v.setUint32(148, points.length, true);
  let index = 0;
  for (const [i, part] of parts.entries()) {
    v.setUint32(152 + 4 * i, index, true);
    index += part.length;
  }
  for (const [i, point] of points.entries()) {
    const offset = 152 + 4 * parts.length + 16 * i;
    v.setFloat64(offset, point[0], true);
    v.setFloat64(offset + 8, point[1], true);
  }
  return new Uint8Array(v.buffer);
}

// One dBASE III character field, per OGC 16-070r4 Annex C.
function dbf(): Uint8Array {
  const v = new DataView(new ArrayBuffer(71)), data = new Uint8Array(v.buffer);
  v.setUint8(0, 3);
  v.setUint32(4, 1, true);
  v.setUint16(8, 65, true);
  v.setUint16(10, 5, true);
  data.set(bytes("label"), 32);
  data[43] = 67;
  data[48] = 4;
  data[64] = 13;
  data.set(bytes(" Hill"), 65);
  data[70] = 26;
  return data;
}

function shapeArchive(shape: Uint8Array, prj?: string): Uint8Array {
  const members = [{ name: "data/part.shp", data: shape }, { name: "data/part.dbf", data: dbf() }];
  if (prj !== undefined) members.push({ name: "data/part.prj", data: bytes(prj) });
  return zip(members);
}

it("imports geographic JSON and preserves attributes as supplied", async () => {
  const json = JSON.stringify({ type: "FeatureCollection", features: [{
    type: "Feature", properties: { name: "Creek", area: 900, note: "<b>text</b>" },
    geometry: { type: "LineString", coordinates: [[5, 0, 7], [6, 1, 8]] },
  }] });
  for (const extension of ["geojson", "json"]) {
    expect(await importGeometry(bytes(json), "features." + extension)).toEqual([{
      name: "Creek", geometry: { type: "LineString", coordinates: line },
      attributes: { name: "Creek", area: 900, note: "<b>text</b>" },
    }]);
  }
});

it("rejects a non-WGS84 JSON CRS by name", async () => {
  const input = { type: "LineString", coordinates: line,
    crs: { type: "name", properties: { name: "EPSG:3857" } } };
  await expect(importGeometry(bytes(JSON.stringify(input)), "shape.json"))
    .rejects.toMatchObject({ code: "unsupported-crs", message: expect.stringContaining("EPSG:3857") });
});

it("imports KML MultiGeometry with named polygon holes, line parts and attributes", async () => {
  const result = await importGeometry(bytes(kml), "data.kml");
  expect(result).toEqual([
    { name: "Hill & creek", attributes: { area: "900" }, geometry: {
      type: "Polygon", coordinates: [
        [[5, 0], [6, 0], [6, 1], [5, 1], [5, 0]],
        [[5.2, 0.2], [5.3, 0.2], [5.3, 0.3], [5.2, 0.2]],
      ],
    } },
    { name: "Hill & creek", attributes: { area: "900" }, geometry: { type: "LineString", coordinates: line } },
  ]);
});

it.each(["2.0", "2.1", "2.2"])("imports legacy KML namespace %s", async (version) => {
  const input = kml.replace("http://www.opengis.net/kml/2.2", "http://earth.google.com/kml/" + version);
  const features = await importGeometry(bytes(input), "data.kml");
  expect(features).toHaveLength(2);
  expect(features[1]).toMatchObject({
    name: "Hill & creek", geometry: { type: "LineString", coordinates: line },
  });
});

it.each(["https://example.invalid/kml/2.2", "http://earth.google.com/kml/2.3"])(
  "rejects the unsupported KML namespace %s", async (namespace) => {
    const input = kml.replace("http://www.opengis.net/kml/2.2", namespace);
    await expect(importGeometry(bytes(input), "data.kml")).rejects.toMatchObject({ code: "invalid-kml" });
  },
);

it("rejects DTDs and ignores network links without resolving entities", async () => {
  await expect(importGeometry(bytes('<!DOCTYPE kml SYSTEM "https://example.invalid/file">' + kml), "data.kml"))
    .rejects.toMatchObject({ code: "invalid-kml" });
  const linked = kml.replace("<Placemark>", '<NetworkLink><Link><href>https://example.invalid/map</href></Link></NetworkLink><Placemark>');
  expect(await importGeometry(bytes(linked), "data.kml")).toHaveLength(2);
});

it.each([false, true])("imports a KMZ with deflate=%s", async (deflate) => {
  const members = [
    { name: "nested/linked.kml", data: bytes("ignored") },
    { name: "first.kml", data: bytes(kml), deflate },
    { name: "doc.kml", data: bytes("ignored") },
  ];
  expect(await importGeometry(zip(members), "data.kmz"))
    .toHaveLength(2);
});

it.each([
  ["encrypted", { flags: 1 }, "unsupported-zip"],
  ["ZIP64", { zip64: true }, "unsupported-zip"],
  ["other compression", { method: 12 }, "unsupported-zip"],
  ["declared expansion", { size: 0x40000000 }, "size-limit"],
  ["actual expansion", { deflate: true, size: 1 }, "invalid-zip"],
] as const)("rejects %s", async (_label, override, code) => {
  await expect(importGeometry(zip([{ name: "doc.kml", data: bytes(kml), ...override }]), "data.kmz"))
    .rejects.toMatchObject({ code });
});

it("checks ZIP offsets before reading a member", async () => {
  const archive = zip([{ name: "doc.kml", data: bytes(kml) }]);
  const v = new DataView(archive.buffer);
  const directory = v.getUint32(archive.length - 6, true);
  v.setUint32(directory + 42, directory - 1, true);
  await expect(importGeometry(archive, "data.kmz")).rejects.toMatchObject({ code: "invalid-zip" });
});

const outer = [[5, 0], [5, 1], [6, 1], [6, 0], [5, 0]];
const hole = [[5.2, 0.2], [5.3, 0.2], [5.3, 0.3], [5.2, 0.2]];
it.each([5, 15, 25])("reads polygon shape type %s, assigning holes independent of part order", async (type) => {
  const features = await importGeometry(shapeArchive(shp(type, [hole, outer]), geographic), "data.zip");
  expect(features).toEqual([{ name: "part", attributes: { label: "Hill" },
    geometry: { type: "Polygon", coordinates: [outer, hole] } }]);
});

it.each([3, 13, 23])("reads line shape type %s and converts its UTM coordinates", async (type) => {
  const south = type === 23, falseNorthing = south ? 10000000 : 0, direction = south ? -1 : 1;
  const xy = [[500000, falseNorthing], [500000, falseNorthing + direction * 1000]];
  const feature = (await importGeometry(shapeArchive(shp(type, [xy]), south ? utmSouth : utm), "data.zip"))[0];
  expect(feature.geometry).toMatchObject({ type: "LineString", coordinates: [[3, 0], [3, expect.any(Number)]] });
  // At the equator the meridian radius is a(1−f)^2. The 1000 m baseline is local.
  const radiusM = 6378137 * (1 - 1 / 298.257223563) ** 2;
  expect(feature.geometry.coordinates[1][1]).toBeCloseTo(direction * 1000 / 0.9996 / radiusM * 180 / Math.PI, 9);
});

it("requires a projection and rejects other or mislabelled coordinate systems", async () => {
  const shape = shp(3, [line]);
  await expect(importGeometry(shapeArchive(shape), "data.zip")).rejects.toMatchObject({ code: "missing-crs" });
  await expect(importGeometry(shapeArchive(shape, utm.replace("0.9996", "1")), "data.zip"))
    .rejects.toMatchObject({ code: "unsupported-crs", message: expect.stringContaining("UTM zone 31N") });
});
