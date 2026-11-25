import { describe, expect, it } from "vitest";
import { writeArrayBuffer } from "geotiff";
import { COPERNICUS_GLO30, readDem, type DemSource } from "../src/terrain/dem";

const source: DemSource = {
  name: "Synthetic", attribution: "Test", period: "Test", verified: false,
};
const values = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

function fixture(
  data: Float32Array | Int16Array = values,
  extra: Parameters<typeof writeArrayBuffer>[1] = {},
): ArrayBuffer {
  const buffer = writeArrayBuffer(data, {
    width: 4, height: 3, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [2, 3, 0], ModelTiepoint: [0, 0, 0, 100, 200, 0],
    GTRasterTypeGeoKey: 1, ...extra,
  });
  if (data instanceof Int16Array) {
    // The writer emits one byte per Int16 value, despite declaring 16-bit samples.
    const view = new DataView(buffer);
    const little = view.getUint16(0, false) === 0x4949;
    const ifd = view.getUint32(4, little);
    const count = view.getUint16(ifd, little);
    for (let i = 0; i < count; i++) {
      const pos = ifd + 2 + i * 12;
      if (view.getUint16(pos, little) === 273) {
        const strip = view.getUint32(pos + 8, little);
        data.forEach((value, index) => view.setInt16(strip + index * 2, value, little));
      }
    }
  }
  return buffer;
}

// Remove an IFD tag without changing offsets, to exercise missing georeferencing.
function removeTags(buffer: ArrayBuffer, tags: number[]): ArrayBuffer {
  const view = new DataView(buffer);
  const little = view.getUint16(0, false) === 0x4949;
  const offset = view.getUint32(4, little);
  const count = view.getUint16(offset, little);
  for (let i = 0; i < count; i++) {
    const pos = offset + 2 + i * 12;
    if (tags.includes(view.getUint16(pos, little))) view.setUint16(pos, 65000 + i, little);
  }
  return buffer;
}

describe("readDem", () => {
  it("reads geographic float pixels and caller metadata in raster order", async () => {
    const dem = await readDem(fixture(), source);
    expect([dem.width, dem.height]).toEqual([4, 3]);
    expect(dem.elevation).toEqual(Float64Array.from(values));
    expect(dem.geotransform).toEqual({ originX: 100, originY: 200, pixelWidth: 2, pixelHeight: 3 });
    expect(dem.crs).toEqual({ epsg: 4326, kind: "geographic" });
    expect(dem.rasterType).toBe("area");
    expect(dem.source).toBe(source);
    expect([dem.nodataValue, dem.nodataCount]).toEqual([null, 0]);
  });
  it("converts GDAL nodata cells to NaN", async () => {
    const data = new Float32Array([1, -32767, 3, 4, 5, 6, 7, 8, 9, 10, -32767, 12]);
    const dem = await readDem(fixture(data, { GDAL_NODATA: "-32767" }), source);
    expect(dem.nodataValue).toBe(-32767);
    expect(dem.nodataCount).toBe(2);
    expect(Array.from(dem.elevation)).toEqual([1, NaN, 3, 4, 5, 6, 7, 8, 9, 10, NaN, 12]);
  });
  it("converts rounded Float32 nodata cells to NaN", async () => {
    const data = new Float32Array(values);
    data[1] = -9999.9;
    data[10] = -9999.9;
    const dem = await readDem(fixture(data, { GDAL_NODATA: "-9999.9" }), source);
    expect(dem.nodataCount).toBe(2);
    expect(dem.elevation[1]).toBeNaN();
    expect(dem.elevation[10]).toBeNaN();
  });
  it("counts NaN nodata values", async () => {
    const data = new Float32Array(values);
    data[1] = NaN;
    const dem = await readDem(fixture(data, { GDAL_NODATA: "nan" }), source);
    expect(dem.nodataValue).toBeNaN();
    expect(dem.nodataCount).toBe(1);
    expect(dem.elevation[1]).toBeNaN();
  });
  it("reads projected signed integer pixels", async () => {
    const data = new Int16Array([-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const dem = await readDem(fixture(data, { ProjectedCSTypeGeoKey: 32719 }), source);
    expect(dem.crs).toEqual({ epsg: 32719, kind: "projected" });
    expect(dem.elevation).toEqual(Float64Array.from(data));
  });
  it("reads a north-up model transformation without tiepoint or scale", async () => {
    const buffer = removeTags(
      fixture(values, {
        ModelTransformation: [2, 0, 0, 100, 0, -3, 0, 200, 0, 0, 0, 0, 0, 0, 0, 1],
      }),
      [33550, 33922],
    );
    const dem = await readDem(buffer, source);
    expect(dem.geotransform).toEqual({
      originX: 100, originY: 200, pixelWidth: 2, pixelHeight: 3,
    });
    expect(dem.elevation).toEqual(Float64Array.from(values));
  });
  it("reads a pixel window and shifts its origin", async () => {
    const dem = await readDem(fixture(), source, { window: [1, 1, 3, 3] });
    expect([dem.width, dem.height]).toEqual([2, 2]);
    expect(Array.from(dem.elevation)).toEqual([6, 7, 10, 11]);
    expect(dem.geotransform).toEqual({ originX: 102, originY: 197, pixelWidth: 2, pixelHeight: 3 });
  });
  it("shifts point raster tiepoints to pixel corners", async () => {
    const dem = await readDem(fixture(values, { GTRasterTypeGeoKey: 2 }), source);
    expect(dem.rasterType).toBe("point");
    expect(dem.geotransform).toEqual({ originX: 99, originY: 201.5, pixelWidth: 2, pixelHeight: 3 });
  });
  it("rejects invalid data and requests", async () => {
    await expect(readDem(new ArrayBuffer(8), source)).rejects.toThrow();
    await expect(readDem(fixture(values, { SamplesPerPixel: 2 }), source)).rejects.toThrow(/sample|band/i);
    await expect(readDem(fixture(), source, { maxCells: 11 })).rejects.toThrow(/cells/i);
    await expect(readDem(removeTags(fixture(), [33550, 33922]), source)).rejects.toThrow(/georeferenc/i);
    await expect(readDem(fixture(), source, { window: [1, 1, 5, 3] })).rejects.toThrow(/window/i);
    await expect(readDem(fixture(values, {
      ModelTransformation: [2, 1, 0, 100, 0, -3, 0, 200, 0, 0, 1, 0, 0, 0, 0, 1],
    }), source)).rejects.toThrow(/rotat|shear/i);
  });
  it("exposes the exact Copernicus attribution", () => {
    expect(COPERNICUS_GLO30.attribution).toBe(
      "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
    );
  });
});
