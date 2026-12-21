import { fail } from "./shared";

interface Wkt {
  kind: string;
  args: (Wkt | string | number)[];
}

const normalized = (value: unknown) => typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
const near = (value: unknown, expected: number) =>
  typeof value === "number" && Math.abs(value - expected) <= 1e-10 * Math.max(1, Math.abs(expected));

// OGC 01-009 §7 and 18-010r7 §§8–10.
// https://docs.ogc.org/sap/01-009/01-009.pdf
// https://docs.ogc.org/is/18-010r7/18-010r7.html
function parse(text: string, reject: () => never): Wkt {
  const pattern = /\s*(?:("(?:[^"]|"")*")|([a-z]\w*)|([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)|([()[\],]))/iy;
  let next = pattern.exec(text);
  let consumed = 0;
  const take = () => {
    const token = next;
    if (token) consumed = pattern.lastIndex;
    next = pattern.exec(text);
    return token;
  };
  function item(depth: number): Wkt | string | number {
    if (depth > 24) return reject();
    const token = take();
    if (!token) return reject();
    if (token[1]) return token[1].slice(1, -1).replace(/""/g, '"');
    if (token[3]) {
      const value = Number(token[3]);
      return Number.isFinite(value) ? value : reject();
    }
    if (!token[2]) return reject();
    const end = next?.[4] === "[" ? "]" : next?.[4] === "(" ? ")" : undefined;
    if (!end) return token[2];
    take();
    const args = [item(depth + 1)];
    while (next?.[4] === ",") {
      take();
      args.push(item(depth + 1));
    }
    if (take()?.[4] !== end) return reject();
    return { kind: token[2].toUpperCase(), args };
  }
  // trim first so sticky-token misses can only occur at EOF in a valid WKT.
  const result = item(0);
  if (typeof result !== "object" || consumed !== text.length) return reject();
  return result;
}

function children(node: Wkt | undefined, ...kinds: string[]): Wkt[] {
  return (node?.args ?? []).filter((arg): arg is Wkt => typeof arg === "object" && kinds.includes(arg.kind));
}
const find = (node: Wkt | undefined, ...kinds: string[]) => children(node, ...kinds)[0];
const degrees = Math.PI / 180;
const epsgCode = (node: Wkt) => {
  const id = find(node, "ID", "AUTHORITY");
  return normalized(id?.args[0]) === "epsg" ? Number(id?.args[1]) : undefined;
};

function angularUnit(node: Wkt | undefined): unknown {
  return find(node, "ANGLEUNIT", "UNIT")?.args[1]
    ?? find(find(node, "AXIS"), "ANGLEUNIT")?.args[1];
}

function isGeographicWgs84(node: Wkt): boolean {
  const datum = find(node, "DATUM", "GEODETICDATUM", "ENSEMBLE");
  const name = normalized(datum?.args[0]);
  const ellipsoid = find(datum, "SPHEROID", "ELLIPSOID");
  const meridian = find(node, "PRIMEM");
  const cs = find(node, "CS");
  const transform = find(datum, "TOWGS84");
  const axes = children(node, "AXIS");
  const axisUnits = axes.map((axis) => find(axis, "ANGLEUNIT")?.args[1]);
  const directions = axes.map((axis) => normalized(axis.args[1])).sort().join(",");
  const unit = angularUnit(node) ?? angularUnit(meridian);
  const code = epsgCode(node);
  return /^(d?wgs(?:84|1984)|worldgeodeticsystem1984(?:ensemble)?)$/.test(name)
    && near(ellipsoid?.args[1], 6378137) && near(ellipsoid?.args[2], 298.257223563)
    && near(find(ellipsoid, "LENGTHUNIT")?.args[1] ?? 1, 1)
    && near(meridian?.args[1] ?? 0, 0) && near(unit, degrees)
    && axisUnits.every((value) => value === undefined || near(value, degrees))
    && (!axes.length || directions === "east,north")
    && (node.kind.startsWith("BASE") || !cs || (normalized(cs.args[0]) === "ellipsoidal" && cs.args[1] === 2))
    && (!transform || transform.args.every((value) => value === 0))
    && (code === undefined || code === 4326);
}

export type Projection = { zone: number; south: boolean } | null;

/** Return null for geographic longitude/latitude or the UTM zone and hemisphere. */
export function readProjection(source: string): Projection {
  const label = /^\s*\w+\s*[[(]\s*"([^"]{1,160})/.exec(source)?.[1] ?? "unrecognized definition";
  const reject = () => fail("unsupported-crs", "Unsupported shapefile CRS: " + label);
  if (source.length > 64 * 1024) fail("size-limit", "The projection file is too large");
  const root = parse(source.trim(), reject);
  if (["GEOGCS", "GEOGCRS", "GEODCRS", "GEOGRAPHICCRS", "GEODETICCRS"].includes(root.kind)) {
    if (!isGeographicWgs84(root)) return reject();
    return null;
  }
  if (!["PROJCS", "PROJCRS", "PROJECTEDCRS"].includes(root.kind)) return reject();
  const base = find(root, "GEOGCS", "BASEGEOGCRS", "BASEGEODCRS");
  if (!base || !isGeographicWgs84(base)) return reject();
  const conversion = find(root, "CONVERSION") ?? root;
  const method = find(conversion, "METHOD", "PROJECTION");
  if (normalized(method?.args[0]) !== "transversemercator") return reject();
  const params = children(conversion, "PARAMETER");
  if (params.length !== 5) return reject();
  const value = (unitKind: string, expected: number, ...names: string[]) => {
    const matches = params.filter((param) => names.includes(normalized(param.args[0])));
    if (matches.length !== 1 || !near(find(matches[0], unitKind)?.args[1] ?? expected, expected))
      return reject();
    const result = matches[0].args[1];
    if (typeof result !== "number") return reject();
    return result;
  };
  const latitude = value("ANGLEUNIT", degrees, "latitudeoforigin", "latitudeofnaturalorigin");
  const meridian = value("ANGLEUNIT", degrees, "centralmeridian", "longitudeoforigin", "longitudeofnaturalorigin");
  const scale = value("SCALEUNIT", 1, "scalefactor", "scalefactoratnaturalorigin");
  const easting = value("LENGTHUNIT", 1, "falseeasting");
  const northing = value("LENGTHUNIT", 1, "falsenorthing");
  const axes = children(root, "AXIS"), cs = find(root, "CS");
  const metricUnits = [
    find(root, "UNIT", "LENGTHUNIT")?.args[1],
    ...axes.map((axis) => find(axis, "LENGTHUNIT")?.args[1]),
  ].filter((unit) => unit !== undefined);
  // IOGP Guidance Note 7-2 §3.2.3.1, Table 4 (UTM parameters).
  // https://www.iogp.org/wp-content/uploads/2019/09/373-07-02.pdf#page=49
  const zone = Math.round((meridian + 183) / 6), south = near(northing, 10000000);
  const code = epsgCode(root);
  if (!near(latitude, 0) || !near(scale, 0.9996) || !near(easting, 500000)
    || !(south || near(northing, 0)) || !metricUnits.length || !metricUnits.every((unit) => near(unit, 1))
    || (axes.length > 0 && axes.map((axis) => normalized(axis.args[1])).join(",") !== "east,north")
    || (cs && (normalized(cs.args[0]) !== "cartesian" || cs.args[1] !== 2))
    || zone < 1 || zone > 60 || !near(meridian, -183 + 6 * zone)
    || (code !== undefined && code !== (south ? 32700 : 32600) + zone))
    return reject();
  return { zone, south };
}
