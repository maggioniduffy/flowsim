import { fail, line, list, maxFeatures, maxPositions, record, ring, type GeometryFeature } from "./shared";

function checkCrs(value: unknown): void {
  if (value === undefined || value === null) return;
  const crs = record(value), properties = record(crs?.properties);
  const name = properties?.name ?? properties?.href ?? crs?.type;
  if (crs?.type === "name" && typeof name === "string" && /^(EPSG:4326|urn:ogc:def:crs:EPSG:[^:]*:4326|CRS:84|OGC:CRS84|urn:ogc:def:crs:OGC:[^:]*:CRS84|https?:\/\/www\.opengis\.net\/def\/crs\/(?:OGC\/[^/]+\/CRS84|EPSG\/[^/]+\/4326)|https?:\/\/www\.opengis\.net\/gml\/srs\/epsg\.xml#4326)$/i.test(name))
    return;
  fail("unsupported-crs", "Unsupported GeoJSON CRS: " + (typeof name === "string" ? name.slice(0, 160) : "unknown"));
}

// RFC 7946 §§3–4: geometry nesting, feature properties and WGS84 coordinate order.
export function readGeoJson(text: string, baseName: string): GeometryFeature[] {
  let root: unknown;
  try {
    root = JSON.parse(text) as unknown;
  } catch {
    return fail("invalid-json", "Invalid GeoJSON document");
  }
  const result: GeometryFeature[] = [];
  let positions = 0;
  function counted(read: typeof line, value: unknown) {
    if (Array.isArray(value)) positions += value.length;
    if (positions > maxPositions) fail("size-limit", "Too many GeoJSON positions");
    return read(value);
  }
  const readLine = (value: unknown) => counted(line, value);
  const readRing = (value: unknown) => counted(ring, value);
  function visit(value: unknown, depth: number, name: string, attributes: Record<string, unknown>): void {
    if (depth > 32) fail("size-limit", "GeoJSON nesting is too deep");
    const object = record(value);
    if (!object) return fail("invalid-json", "Expected a GeoJSON object");
    checkCrs(object.crs);
    const type = object.type;
    switch (type) {
      case "FeatureCollection":
        if (!Array.isArray(object.features)) return fail("invalid-json", "Expected a feature array");
        for (const feature of object.features) visit(feature, depth + 1, name, attributes);
        return;
      case "Feature": {
        const properties = record(object.properties) ?? {};
        const featureName = typeof properties.name === "string" && properties.name.trim()
          ? properties.name : name;
        if (object.geometry !== null) visit(object.geometry, depth + 1, featureName, properties);
        return;
      }
      case "GeometryCollection":
        if (!Array.isArray(object.geometries)) return fail("invalid-json", "Expected a geometry array");
        for (const item of object.geometries) visit(item, depth + 1, name, attributes);
        return;
      case "Point":
      case "MultiPoint":
        return;
    }
    if (result.length >= maxFeatures) fail("size-limit", "Too many features");
    const coords = object.coordinates;
    switch (type) {
      case "LineString":
        result.push({ name, attributes, geometry: { type, coordinates: readLine(coords) } });
        break;
      case "MultiLineString":
        result.push({ name, attributes, geometry: { type, coordinates: list(coords, 1, readLine) } });
        break;
      case "Polygon":
        result.push({ name, attributes, geometry: { type, coordinates: list(coords, 1, readRing) } });
        break;
      case "MultiPolygon":
        result.push({ name, attributes, geometry: { type, coordinates: list(coords, 1, (part) => list(part, 1, readRing)) } });
        break;
      default:
        fail("invalid-json", "Unknown GeoJSON object type");
    }
  }
  visit(root, 0, baseName, {});
  if (!result.length) fail("invalid-geometry", "No polygon or line geometry was found");
  return result;
}
