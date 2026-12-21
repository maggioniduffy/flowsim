import { expect, it } from "vitest";
import type { Dem } from "../src/terrain/dem";
import { measureBasin, measureChannel } from "../src/hydro/morphometry";

const lon = 5.999, a = 6378137, f = 1 / 298.257223563, degree = Math.PI / 180;
// WGS 84 defining parameters (NGA). At the equator N=a and M=a(1−f)^2.
const lonStep = 100 / (a * degree), latStep = 100 / (a * (1 - f) ** 2 * degree);
const p = (x: number, y: number): [number, number] => [lon + x * lonStep, y * latStep];
const ring = (x: number, y: number, size: number) => [
  p(x, y), p(x + size, y), p(x + size, y + size), p(x, y + size), p(x, y),
];
const square = { type: "Polygon", coordinates: [ring(-2, -2, 4)] } as const;
const polygon = () => ({ type: square.type, coordinates: square.coordinates.map((r) => [...r]) });
const channel = { type: "LineString" as const, coordinates: [p(1, 1), p(0, 1), p(-1, -1)] };
const expectedLength = 100 + Math.hypot(100, 200);
const plane = (x: number, y: number) => 120 + 3 * x + 4 * y;

function dem(): Dem {
  const width = 7, height = 7;
  return {
    width, height, elevation: Float64Array.from({ length: width * height }, (_, i) =>
      plane(i % width - 3, 3 - Math.floor(i / width))),
    crs: { epsg: 4326, kind: "geographic" }, nodataValue: -9999, nodataCount: 0,
    geotransform: { originX: p(-3.5, 0)[0], originY: p(0, 3.5)[1], pixelWidth: lonStep, pixelHeight: latStep },
    rasterType: "area",
    source: { name: "Synthetic plane", attribution: "Test", period: "Synthetic", verified: false },
  };
}

function relative(actual: number | undefined, expected: number, tolerance: number) {
  expect(actual).toEqual(expect.any(Number));
  expect(Math.abs((actual ?? NaN) / expected - 1)).toBeLessThanOrEqual(tolerance);
}

it("measures square area, all ring perimeters and polyline length at a zone edge", () => {
  const basin = measureBasin(polygon());
  relative(basin.basinAreaKm2, 0.16, 0.001);
  relative(basin.perimeterM, 1600, 0.001);
  const withHole = measureBasin({ type: "Polygon", coordinates: [ring(-2, -2, 4), ring(-0.5, -0.5, 1)] });
  relative(withHole.basinAreaKm2, 0.15, 0.001);
  relative(withHole.perimeterM, 2000, 0.001);
  relative(measureChannel(channel).mainChannelLengthM, expectedLength, 0.001);
});

it("measures a planar DEM and channel slope within one percent and reports provenance", () => {
  const raster = dem();
  const result = measureBasin({ type: "Polygon", coordinates: [ring(-1.75, -1.75, 3.5)] },
    { dem: raster, outlet: p(-1, -1) });
  expect(result).toMatchObject({
    minElevationM: 113, maxElevationM: 127,
    source: raster.source, period: raster.source.period, issues: [],
  });
  expect(result.meanElevationM).toBeCloseTo(120, 8);
  expect(result.meanElevationAboveOutletM).toBeCloseTo(7, 8);
  relative(result.meanBasinSlopeMPerM, 0.05, 0.01);
  const stream = measureChannel(channel, raster);
  expect(stream).toMatchObject({ source: raster.source, period: raster.source.period, issues: [] });
  expect(stream.startElevationM).toBeCloseTo(127, 8);
  expect(stream.endElevationM).toBeCloseTo(113, 8);
  expect(stream.elevationDropM).toBeCloseTo(14, 8);
  relative(stream.channelSlopeMPerM, 14 / expectedLength, 0.01);
});

it("reports missing cells and undefined edge statistics without invented values", () => {
  const raster = dem();
  raster.elevation[3 * raster.width + 3] = -9999;
  const missing = measureBasin(polygon(), { dem: raster });
  for (const value of [missing.minElevationM, missing.maxElevationM, missing.meanElevationM, missing.meanBasinSlopeMPerM])
    expect(value).toBeUndefined();
  expect(missing.issues).toContain("dem-nodata");
  const edge = measureBasin({ type: "Polygon", coordinates: [ring(1, -2, 4)] }, { dem: dem() });
  expect(edge.meanElevationM).toBeUndefined();
  expect(edge.meanBasinSlopeMPerM).toBeUndefined();
  expect(edge.issues).toContain("dem-coverage");
  const stream = measureChannel({ type: "LineString", coordinates: [p(1, 1), p(9, 9)] }, dem());
  expect(stream.endElevationM).toBeUndefined();
  expect(stream.elevationDropM).toBeUndefined();
  expect(stream.channelSlopeMPerM).toBeUndefined();
  expect(stream.issues).toContain("dem-coverage");
});
