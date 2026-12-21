import { readGeoJson } from "./json";
import { readKml } from "./kml";
import { readShapefile } from "./shapefile";
import { decodeText, fail, maxFileBytes, type GeometryFeature } from "./shared";
import { readZip } from "./zip";

export { GeometryImportError } from "./shared";
export type { GeometryErrorCode, GeometryFeature, LineGeometry, PolygonGeometry, Position } from "./shared";

/** Import plain text or an in-memory archive without resolving external resources. */
export async function importGeometry(input: Uint8Array | ArrayBuffer, fileName: string): Promise<GeometryFeature[]> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > maxFileBytes) fail("size-limit", "The geometry file is too large");
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
  const baseName = (fileName.split(/[\\/]/).pop() ?? "").replace(/\.[^.]+$/, "") || "Geometry";
  switch (extension) {
    case "geojson":
    case "json":
      return readGeoJson(decodeText(bytes), baseName);
    case "kml":
      return readKml(decodeText(bytes), baseName);
    case "kmz": {
      const files = readZip(bytes);
      // OGC KML 2.3 Annex C.1 selects the first KML document at the archive root.
      for (const [path, read] of files)
        if (path.endsWith(".kml") && !path.includes("/"))
          return readKml(decodeText(await read()), baseName);
      return fail("invalid-kml", "The archive has no KML document at its root");
    }
    case "zip":
      return readShapefile(readZip(bytes));
    default:
      return fail("unsupported-format", "Unsupported geometry file extension");
  }
}
