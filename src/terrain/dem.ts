import { fromArrayBuffer } from "geotiff";

/** Caller-supplied provenance for an elevation raster. */
export interface DemSource {
  name: string;
  attribution: string;
  period: string;
  url?: string;
  verticalDatum?: string;
  verified: boolean;
}

/** A north-up, row-major elevation grid and its metadata. */
export interface Dem {
  width: number;
  height: number;
  elevation: Float64Array;
  nodataValue: number | null;
  nodataCount: number;
  crs: { epsg: number | null; kind: "geographic" | "projected" | "unknown" };
  geotransform: { originX: number; originY: number; pixelWidth: number; pixelHeight: number };
  rasterType: "area" | "point";
  source: DemSource;
  /** Tile IDs filled with sea level because the source returned 404. */
  missingTiles?: string[];
}

/**
 * Attribution and period checked against the URL on 2026-11-25; vertical datum
 * checked against the Copernicus DEM Product Handbook v6.1, Table 1. For modified
 * data the licence asks for the prefix "produced using Copernicus WorldDEM-30 "
 * before the same attribution text.
 */
export const COPERNICUS_GLO30: DemSource = {
  name: "Copernicus DEM GLO-30",
  attribution: "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
  period: "TanDEM-X acquisition 2011-2015 (gap-filled tiles may be older)",
  url: "https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM",
  verticalDatum: "EGM2008 (EPSG:3855)",
  verified: true,
};

/** Read one GeoTIFF band into a north-up elevation grid. */
export async function readDem(
  data: ArrayBuffer,
  source: DemSource,
  options: { window?: [number, number, number, number]; maxCells?: number } = {},
): Promise<Dem> {
  let image;
  try {
    image = await (await fromArrayBuffer(data)).getImage();
  } catch (error) {
    throw new Error("Invalid or unreadable TIFF bytes", { cause: error });
  }
  return readDemImage(image, source, options);
}

/** Decode a GeoTIFF image using the same metadata and nodata rules as readDem. */
export async function readDemImage(
  image: Awaited<ReturnType<Awaited<ReturnType<typeof fromArrayBuffer>>["getImage"]>>,
  source: DemSource,
  options: { window?: [number, number, number, number]; maxCells?: number; signal?: AbortSignal } = {},
): Promise<Dem> {
  if (image.getSamplesPerPixel() !== 1)
    throw new Error("DEM must have exactly one sample per pixel (one band)");
  const fullWidth = image.getWidth();
  const fullHeight = image.getHeight();
  const [x0, y0, x1, y1] = options.window ?? [0, 0, fullWidth, fullHeight];
  if (
    ![x0, y0, x1, y1].every(Number.isInteger) ||
    x0 < 0 || y0 < 0 || x1 > fullWidth || y1 > fullHeight ||
    x1 <= x0 || y1 <= y0
  ) {
    throw new RangeError("Invalid pixel window");
  }
  const width = x1 - x0;
  const height = y1 - y0;
  // Memory guard sized to one GLO-30 tile, not a physical constant.
  const maxCells = options.maxCells ?? 3600 * 3600;
  if (!Number.isFinite(maxCells) || maxCells < 1 || width * height > maxCells)
    throw new RangeError("DEM exceeds maxCells limit");

  const metadata = demImageMetadata(image);
  const { pixelWidth, pixelHeight } = metadata.geotransform;
  const originX = metadata.geotransform.originX + x0 * pixelWidth;
  const originY = metadata.geotransform.originY - y0 * pixelHeight;
  const { crs, rasterType } = metadata;
  const nodataValue = image.getGDALNoData();
  const raster = await image.readRasters({
    samples: [0], window: [x0, y0, x1, y1], interleave: true, signal: options.signal,
  });
  const elevation = Float64Array.from(raster);
  let nodataCount = 0;
  if (nodataValue !== null) {
    const roundedNodata = raster instanceof Float32Array
      ? Math.fround(nodataValue)
      : nodataValue;
    for (let i = 0; i < elevation.length; i++) {
      if (
        elevation[i] === nodataValue || elevation[i] === roundedNodata ||
        (Number.isNaN(nodataValue) && Number.isNaN(elevation[i]))
      ) {
        elevation[i] = NaN;
        nodataCount++;
      }
    }
  }
  return {
    width, height, elevation, nodataValue, nodataCount, crs,
    geotransform: { originX, originY, pixelWidth, pixelHeight },
    rasterType, source,
  };
}

/** Extract the same north-up georeferencing used by readDem. */
export function demImageMetadata(image: Awaited<ReturnType<Awaited<ReturnType<typeof fromArrayBuffer>>["getImage"]>>): Pick<Dem, "geotransform" | "crs" | "rasterType"> {
  const directory = image.getFileDirectory();
  const transform = directory.getValue("ModelTransformation");
  const scale = directory.getValue("ModelPixelScale");
  const tie = directory.getValue("ModelTiepoint");
  let originX: number, originY: number, pixelWidth: number, pixelHeight: number;
  if (transform) {
    if (
      transform[1] !== 0 || transform[4] !== 0 || transform[2] !== 0 ||
      transform[6] !== 0 || transform[12] !== 0 || transform[13] !== 0 ||
      transform[14] !== 0 || transform[15] !== 1
    ) {
      throw new Error("Rotated or sheared ModelTransformation is unsupported");
    }
    pixelWidth = transform[0];
    pixelHeight = -transform[5];
    originX = transform[3];
    originY = transform[7];
  } else if (scale && tie && scale.length >= 2 && tie.length >= 6) {
    pixelWidth = scale[0];
    pixelHeight = scale[1];
    originX = tie[3] - tie[0] * pixelWidth;
    originY = tie[4] + tie[1] * pixelHeight;
  } else {
    throw new Error("Missing georeferencing: expected tie point and pixel scale or transformation");
  }
  if (
    ![pixelWidth, pixelHeight, originX, originY].every(Number.isFinite) ||
    pixelWidth <= 0 || pixelHeight <= 0
  ) {
    throw new RangeError("Invalid pixel size or georeferencing: expected finite north-up coordinates and positive pixel sizes");
  }
  const keys = image.getGeoKeys();
  const rasterType = keys?.GTRasterTypeGeoKey === 2 ? "point" : "area";
  if (rasterType === "point") {
    originX -= pixelWidth / 2;
    originY += pixelHeight / 2;
  }
  const projected = keys?.ProjectedCSTypeGeoKey;
  const geographic = keys?.GeographicTypeGeoKey;
  const code = projected ?? geographic;
  const crs: Dem["crs"] = {
    epsg: code == null || code === 32767 ? null : code,
    kind: projected != null ? "projected" : geographic != null ? "geographic" : "unknown",
  };
  return { geotransform: { originX, originY, pixelWidth, pixelHeight }, crs, rasterType };
}

/** Licence Art. 6(b): notice for adapted or modified WorldDEM-30 data. */
export const COPERNICUS_GLO30_MODIFIED_NOTICE =
  "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © " +
  "Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by " +
  "the European Union and ESA; all rights reserved";
/** Licence Art. 6(c): liability sentence for distribution. */
export const COPERNICUS_GLO30_LIABILITY =
  "The organisations in charge of the Copernicus programme by law or by " +
  "delegation do not incur any liability for any use of the Copernicus " +
  "WorldDEM-30";
