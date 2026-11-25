import { expect, it } from "vitest";
import { writeArrayBuffer } from "geotiff";
import { buildScenario } from "../src/scenario/build";
import { fromUtm } from "../src/terrain/utm";
import { cellAt, cellCentre, gridCorners } from "../src/results/geo";

export async function fixture() {
  const raster = writeArrayBuffer(new Float32Array(400).fill(10), {
    width: 20, height: 20, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.01, 0.01, 0],
    ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
  });
  return buildScenario({ version: 0, name: "synthetic", terrain: {
    dem: { uri: "dem", source: { name: "dem", attribution: "test", period: "test", verified: false } },
    catchment: { type: "Polygon", coordinates: [[[-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99], [-68.11, -38.99], [-68.11, -39.01]]] },
    catchmentSource: "test", cellSize: 300,
  }, manning: { kind: "constant", n: 0.03, source: "test" },
  storm: { version: 0, source: "test", durationS: 10, series: [{ t_s: 0, intensity_mm_h: 36 }] },
  output: { times_s: [0, 10] } }, async () => raster);
}

it("maps grid corners and cell centres", async () => {
  const { terrain } = await fixture();
  const corners = gridCorners(terrain);
  const sw = fromUtm(terrain.origin.easting, terrain.origin.northing, terrain.crs.zone, terrain.crs.south);
  expect(corners[0]).toEqual([sw.lon, sw.lat]);
  expect(corners).toHaveLength(4);
  for (let j = 0; j < terrain.grid.ny; j++) for (let i = 0; i < terrain.grid.nx; i++) {
    const [lon, lat] = cellCentre(terrain, i, j);
    expect(cellAt(terrain, lon, lat)).toEqual({ i, j, index: j * terrain.grid.nx + i });
  }
  const outside = fromUtm(terrain.origin.easting - 10, terrain.origin.northing - 10, terrain.crs.zone, terrain.crs.south);
  expect(cellAt(terrain, outside.lon, outside.lat)).toBeNull();
});
