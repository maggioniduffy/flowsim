import { describe, expect, it } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import type { Dem } from "../src/terrain/dem";
import { demToGrid, type CatchmentPolygon } from "../src/terrain/clip";
import { fromUtm, toUtm } from "../src/terrain/utm";
const plane = (lon: number, lat: number) => 1000 + 2000 * (lon + 68.1)
  + 5000 * (lat + 39);
function dem(): Dem {
  const width = 200, height = 200, pixel = 0.001;
  const elevation = new Float64Array(width * height);
  for (let r = 0; r < height; r++)
    for (let c = 0; c < width; c++)
      elevation[r * width + c] = plane(-68.2 + (c + 0.5) * pixel, -38.9 - (r
        + 0.5) * pixel);
  return {
    width, height, elevation, nodataValue: null, nodataCount: 0,
    crs: { epsg: 4326, kind: "geographic" },
    geotransform: {
      originX: -68.2, originY: -38.9, pixelWidth: pixel, pixelHeight: pixel,
    },
    rasterType: "area",
    source: {
      name: "synthetic", attribution: "test",
      period: "caso sintético", verified: false,
    },
  };
}
function ring(w: number, s: number, e: number, n: number): number[][] {
  return [[w, s], [e, s], [e, n], [w, n], [w, s]];
}
const square: CatchmentPolygon = { type: "Polygon", coordinates: [ring(-68.11,
  -39.01, -68.09, -38.99)] };
describe("synthetic DEM clipping", () => {
  it.each([50, 300])("resamples a plane at %s m and builds walls", (
    cellSize) => {
    const d = dem(), result = demToGrid(d, square, { cellSize });
    const { grid, origin, samplesPerAxis: k } = result;
    expect(k === 1).toBe(cellSize === 50);
    expect(result.source).toBe(d.source);
    expect(result.crs.epsg).toBe(32719);
    let maximum = -Infinity;
    for (let j = 0; j < grid.ny; j++)
      for (let i = 0; i < grid.nx; i++) {
        const index = j * grid.nx + i;
        expect(result.rainFactors[index]).toBe(result.active[index]);
        if (!result.active[index])
          continue;
        let expected = 0;
        for (let y = 0; y < k; y++)
          for (let x = 0; x < k; x++) {
            const p = fromUtm(origin.easting + (i + (x + 0.5) / k) * cellSize,
              origin.northing + (j + (y + 0.5) / k) * cellSize, 19, true);
            expected += plane(p.lon, p.lat) / (k * k);
          }
        expect(Math.abs(result.z[index] - expected)).toBeLessThan(1e-9);
        maximum = Math.max(maximum, result.z[index]);
        if (j && result.active[index - grid.nx])
          expect(result.z[index]).toBeGreaterThan(result.z[index - grid.nx]);
      }
    for (let i = 0; i < result.z.length; i++)
      if (!result.active[i])
        expect(result.z[i]).toBe(maximum + 100);
    const p = toUtm(-68.1, -39, 19, true);
    const i = Math.floor((p.easting - origin.easting) / cellSize);
    const j = Math.floor((p.northing - origin.northing) / cellSize);
    expect(result.active[j * grid.nx + i]).toBe(1);
  });
  it("matches the projected polygon and its area", () => {
    const size = 200;
    const result = demToGrid(dem(), square, { cellSize: size });
    const input = (square.coordinates as number[][][])[0];
    const points: {
      x: number;
      y: number;
    }[] = [];
    for (let i = 0; i < input.length - 1; i++) {
      const a = input[i], b = input[i + 1];
      const pa = toUtm(a[0], a[1], 19, true);
      const pb = toUtm(b[0], b[1], 19, true);
      const n = Math.ceil(Math.hypot(pb.easting - pa.easting, pb.northing
        - pa.northing) / (size / 2));
      for (let k = 0; k < n; k++) {
        const p = toUtm(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1])
          * k / n, 19, true);
        points.push({ x: p.easting, y: p.northing });
      }
    }
    let area = 0, perimeter = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      area += a.x * b.y - b.x * a.y;
      perimeter += Math.hypot(a.x - b.x, a.y - b.y);
    }
    expect(Math.abs(result.activeCount * size * size - Math.abs(area)
      / 2)).toBeLessThan(perimeter * size);
    for (let j = 0; j < result.grid.ny; j++)
      for (let i = 0; i < result.grid.nx; i++) {
        const x = result.origin.easting + (i + 0.5) * size;
        const y = result.origin.northing + (j + 0.5) * size;
        let inside = false;
        for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
          const p = points[a], q = points[b];
          if ((p.y > y) !== (q.y > y) && x < (q.x - p.x) * (y - p.y) / (q.y
            - p.y) + p.x)
            inside = !inside;
        }
        expect(result.active[j * result.grid.nx + i]).toBe(inside ? 1 : 0);
      }
  });
  it("supports holes, disjoint polygons and custom walls", () => {
    const outer = ring(-68.11, -39.01, -68.09, -38.99);
    const hole = ring(-68.105, -39.005, -68.095, -38.995);
    const full = demToGrid(dem(), square, { cellSize: 200 });
    const cut = demToGrid(dem(), { type: "Polygon", coordinates: [outer,
      hole] }, { cellSize: 200, wallHeight: 10 });
    expect(cut.activeCount).toBeLessThan(full.activeCount);
    const center = toUtm(-68.1, -39, 19, true);
    const index = Math.floor((center.northing - cut.origin.northing) / 200)
      * cut.grid.nx + Math.floor((center.easting - cut.origin.easting) / 200);
    expect(cut.active[index]).toBe(0);
    expect(cut.z[index]).toBe(cut.wallElevation);
    expect(cut.wallElevation).toBe(Math.max(...Array.from(cut.z).filter((_,
      i) => cut.active[i] === 1)) + 10);
    const multi = demToGrid(dem(), { type: "MultiPolygon", coordinates: [[
      ring(-68.12, -39.005, -68.115, -38.995)], [ring(-68.085, -39.005,
      -68.08, -38.995)]] }, { cellSize: 200 });
    for (const [lon, expected] of [[-68.1175, 1], [-68.1, 0], [-68.0825, 1]]) {
      const p = toUtm(lon, -39, 19, true);
      const idx = Math.floor((p.northing - multi.origin.northing) / 200)
        * multi.grid.nx + Math.floor((p.easting - multi.origin.easting) / 200);
      expect(multi.active[idx]).toBe(expected);
    }
  });
  it("rejects nodata in active samples and validates inputs", () => {
    const d = dem();
    d.elevation[0] = NaN;
    expect(() => demToGrid(d, square, { cellSize: 200 })).not.toThrow();
    d.elevation[100 * 200 + 100] = NaN;
    expect(() => demToGrid(d, square, { cellSize: 200 })).toThrow(
      /\d+ active cells have nodata or lie outside the DEM/);
    expect(() => demToGrid(dem(), { type: "Polygon", coordinates: [ring(
      -68.21, -39.01, -68.19, -38.99)] }, { cellSize: 200 })).toThrow(
      /active cells have nodata/);
    const bad = dem();
    bad.crs.epsg = 32719;
    expect(() => demToGrid(bad, square, { cellSize: 200 })).toThrow(
      /EPSG:4326/);
    for (const cellSize of [0, -1, NaN])
      expect(() => demToGrid(dem(), square, { cellSize })).toThrow(RangeError);
    expect(() => demToGrid(dem(), square, { cellSize: 200,
      wallHeight: 0 })).toThrow(RangeError);
    expect(() => demToGrid(dem(), square, { cellSize: 200,
      maxCells: 1 })).toThrow(RangeError);
    expect(() => demToGrid(dem(), { type: "Polygon", coordinates: [] }, {
      cellSize: 200 })).toThrow(RangeError);
  });
  it("keeps inactive cells dry under uniform rain", () => {
    const d = dem();
    d.elevation.fill(100);
    const terrain = demToGrid(d, square, { cellSize: 200 });
    const state = createState(terrain.grid);
    state.z.set(terrain.z);
    const rain = 1e-5;
    const solver = new ReferenceSolver(terrain.grid, state, { rain: {
      series: [{ time: 0, value: rain }], factors: terrain.rainFactors } });
    solver.advance(1);
    solver.advance(1);
    solver.advance(1);
    for (let i = 0; i < state.h.length; i++)
      if (!terrain.active[i])
        expect(state.h[i]).toBe(0);
    const expected = rain * 3 * terrain.activeCount * terrain.grid.dx
      * terrain.grid.dy;
    expect(Math.abs(totalVolume(state, terrain.grid) / expected
      - 1)).toBeLessThan(1e-9);
  });
});
it("rejects an oversized grid before densifying its edges", () => {
  const start = performance.now();
  expect(() => demToGrid(dem(), square, { cellSize: 0.001 }))
    .toThrowError(new RangeError("Grid exceeds maxCells"));
  expect(performance.now() - start).toBeLessThan(500);
});
