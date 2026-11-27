import { fromUrl } from "geotiff";
import { COPERNICUS_GLO30, demImageMetadata, readDemImage, type Dem } from "./dem";

export interface Bbox { west: number; south: number; east: number; north: number }
type Image = Awaited<ReturnType<Awaited<ReturnType<typeof fromUrl>>["getImage"]>>;
type Opener = (url: string, options?: Parameters<typeof fromUrl>[1], signal?: AbortSignal) => Promise<{ getImage: () => Promise<Image> }>;
export interface Glo30Options {
  maxCells?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  open?: Opener;
  fetchHead?: (url: string, init: RequestInit) => Promise<Response>;
}
function validate(b: Bbox): void {
  if (![b.west, b.south, b.east, b.north].every(Number.isFinite) || b.west < -180 || b.east > 180 || b.south < -90 || b.north > 90 || b.west >= b.east || b.south >= b.north)
    throw new RangeError("Invalid GLO-30 bounding box");
}
function id(lon: number, lat: number): string {
  return `${lat < 0 ? "S" : "N"}${String(Math.abs(lat)).padStart(2, "0")}_00_${lon < 0 ? "W" : "E"}${String(Math.abs(lon)).padStart(3, "0")}_00`;
}
// Lower-left 1° cell naming: bucket readme and Copernicus DEM Product Handbook v6.1 §1.2.8.
export function glo30Tiles(bbox: Bbox): string[] {
  validate(bbox);
  const result: string[] = [];
  for (let lat = Math.floor(bbox.south); lat < Math.ceil(bbox.north); lat++)
    for (let lon = Math.floor(bbox.west); lon < Math.ceil(bbox.east); lon++) result.push(id(lon, lat));
  return result;
}
/** Read only the intersecting windows with a one-pixel margin, then mosaic them. */
export async function readGlo30(bbox: Bbox, baseUrl: string, options: Glo30Options = {}): Promise<Dem> {
  const ids = glo30Tiles(bbox);
  const maxCells = options.maxCells ?? 3600 * 3600;
  if (!Number.isFinite(maxCells) || maxCells < 1) throw new RangeError("DEM exceeds maxCells limit");
  const tiles: { lon: number; lat: number; image: Image | null; id: string }[] = [];
  let done = 0, index = 0;
  for (let lat = Math.floor(bbox.south); lat < Math.ceil(bbox.north); lat++) {
    for (let lon = Math.floor(bbox.west); lon < Math.ceil(bbox.east); lon++) {
      options.signal?.throwIfAborted();
      const tileId = ids[index++];
      const name = `Copernicus_DSM_COG_10_${tileId}_DEM`;
      const url = `${baseUrl.replace(/\/$/, "")}/${name}/${name}.tif`;
      const response = await (options.fetchHead ?? fetch)(url, { method: "HEAD", signal: options.signal });
      let image: Image | null = null;
      if (response.status !== 404) {
        if (!response.ok) throw new Error(`GLO-30 tile ${tileId}: HTTP ${response.status}`);
        image = await (await (options.open ?? fromUrl)(url, undefined, options.signal)).getImage();
      }
      tiles.push({ lon, lat, image, id: tileId });
    }
  }
  const firstTile = tiles.find((tile) => tile.image);
  const first = firstTile?.image;
  // If every tile is ocean, no raster metadata exists; use the equatorial GLO-30 grid.
  const metadata = first ? demImageMetadata(first) : { geotransform: { originX: 0, originY: 0, pixelWidth: 1 / 3600, pixelHeight: 1 / 3600 }, crs: { epsg: 4326, kind: "geographic" as const }, rasterType: "point" as const };
  const t = metadata.geotransform;
  const x0 = Math.floor((bbox.west - t.originX) / t.pixelWidth) - 1;
  const x1 = Math.ceil((bbox.east - t.originX) / t.pixelWidth) + 1;
  const y0 = Math.floor((t.originY - bbox.north) / t.pixelHeight) - 1;
  const y1 = Math.ceil((t.originY - bbox.south) / t.pixelHeight) + 1;
  const width = x1 - x0, height = y1 - y0;
  if (!Number.isSafeInteger(width * height) || width * height > maxCells) throw new RangeError("DEM exceeds maxCells limit");
  const originX = t.originX + x0 * t.pixelWidth, originY = t.originY - y0 * t.pixelHeight;
  const elevation = new Float64Array(width * height);
  // Margins outside the selected tile set are not assumed to be ocean.
  elevation.fill(NaN);
  let nodataCount = 0;
  for (const tile of tiles) {
    options.signal?.throwIfAborted();
    const image = tile.image;
    const tileT = image ? demImageMetadata(image).geotransform : { ...t, originX: t.originX + tile.lon - (firstTile?.lon ?? 0), originY: t.originY + tile.lat + 1 - (firstTile ? firstTile.lat + 1 : 0) };
    // Different high-latitude widths require resampling, which this reader does not implement.
    if (image && (Math.abs(tileT.pixelWidth - t.pixelWidth) > 1e-10 || Math.abs(tileT.pixelHeight - t.pixelHeight) > 1e-10 || image.getWidth() !== first?.getWidth() || image.getHeight() !== first?.getHeight()))
      throw new Error("GLO-30 tiles have different resolutions or widths; resampling is unsupported");
    const tw = image?.getWidth() ?? Math.round(1 / t.pixelWidth), th = image?.getHeight() ?? Math.round(1 / t.pixelHeight);
    const offsetX = Math.round((tileT.originX - originX) / t.pixelWidth), offsetY = Math.round((originY - tileT.originY) / t.pixelHeight);
    if (Math.abs((tileT.originX - originX) / t.pixelWidth - offsetX) > 1e-5 || Math.abs((originY - tileT.originY) / t.pixelHeight - offsetY) > 1e-5) throw new Error("GLO-30 tiles have incompatible grids");
    const left = Math.max(0, -offsetX), top = Math.max(0, -offsetY), right = Math.min(tw, width - offsetX), bottom = Math.min(th, height - offsetY);
    if (right > left && bottom > top) {
      const dem = image ? await readDemImage(image, COPERNICUS_GLO30, { window: [left, top, right, bottom], maxCells, signal: options.signal }) : null;
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        const value = dem ? dem.elevation[(y - top) * (right - left) + x - left] : 0;
        elevation[(offsetY + y) * width + offsetX + x] = value;
      }
    }
    options.onProgress?.(++done, ids.length);
  }
  for (const value of elevation) if (Number.isNaN(value)) nodataCount++;
  // AWS registry: ocean areas have no tiles and may be assumed zero: https://registry.opendata.aws/copernicus-dem/
  return { width, height, elevation, nodataValue: null, nodataCount, crs: metadata.crs, rasterType: metadata.rasterType, source: COPERNICUS_GLO30, geotransform: { originX, originY, pixelWidth: t.pixelWidth, pixelHeight: t.pixelHeight }, missingTiles: tiles.filter((tile) => !tile.image).map((tile) => tile.id) };
}
