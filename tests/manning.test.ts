import { describe, expect, it } from "vitest";
import { createState } from "../src/core/grid";
import { normalizeOptions } from "../src/core/scenario";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { demToGrid } from "../src/terrain/clip";
import type { Dem } from "../src/terrain/dem";
import { fromUtm } from "../src/terrain/utm";
import { classManning, constantManning } from "../src/terrain/manning";

const grid = { nx: 12, ny: 6, dx: 1, dy: 1 };
const size = grid.nx * grid.ny;

describe("per-cell Manning", () => {
  it("validates and copies the field", () => {
    for (const field of [new Float64Array(1),
      Float64Array.from({ length: size }, () => NaN),
      Float64Array.from({ length: size }, () => -1),
      Float64Array.from({ length: size }, () => Infinity)]) {
      expect(() => normalizeOptions(grid, createState(grid), {
        manning: field,
      })).toThrow(RangeError);
    }
    const field = new Float64Array(size).fill(0.03);
    field[0] = 0.1;
    const result = normalizeOptions(grid, createState(grid),
      { manning: field });
    field[0] = 0;
    expect(result.manning).toBe(0.1);
    expect(result.manningField?.[0]).toBe(0.1);
  });
  it.each([1, 2] as const)("matches scalar exactly for order %i", (order) => {
    const run = (manning: number | Float64Array) => {
      const state = createState(grid);
      state.h.fill(1);
      state.hu.fill(0.5);
      state.hv.fill(0.1);
      const solver = new ReferenceSolver(grid, state, { order, manning });
      for (let i = 0; i < 10; i++) solver.step(0.01);
      return solver.state();
    };
    const scalar = run(0.03);
    const field = run(new Float64Array(size).fill(0.03));
    for (const key of ["h", "hu", "hv"] as const)
      expect(field[key]).toEqual(scalar[key]);
  });
  it.each([1, 2] as const)("increases drag on the right, order %i", (order) => {
    const run = (manning: number | Float64Array) => {
      const state = createState(grid);
      state.h.fill(1);
      state.hu.fill(0.5);
      const solver = new ReferenceSolver(grid, state, { order, manning });
      for (let i = 0; i < 10; i++) solver.step(0.01);
      return solver.state();
    };
    const field = Float64Array.from({ length: size }, (_, i) =>
      i % grid.nx >= grid.nx / 2 ? 0.1 : 0.01);
    const variable = run(field), uniform = run(0.01);
    const index = 3 * grid.nx + 9;
    expect(Math.abs(variable.hu[index]))
      .toBeLessThan(Math.abs(uniform.hu[index]));
  });
});

function terrain() {
  const dem: Dem = {
    width: 20, height: 20, elevation: new Float64Array(400).fill(10),
    nodataValue: null, nodataCount: 0,
    crs: { epsg: 4326, kind: "geographic" },
    geotransform: {
      originX: -68.2, originY: -38.9, pixelWidth: 0.01, pixelHeight: 0.01,
    },
    rasterType: "area",
    source: { name: "test", attribution: "test", period: "test",
      verified: false },
  };
  return demToGrid(dem, { type: "Polygon", coordinates: [[
    [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99],
    [-68.11, -38.99], [-68.11, -39.01],
  ]] }, { cellSize: 300 });
}

describe("Manning maps", () => {
  it("maps constants and validates values", () => {
    const t = terrain();
    const map = constantManning(t, { n: 0.03, source: " " });
    expect(map.provenance).toEqual([{
      key: "constant", n: 0.03, source: " ", verified: false,
      cells: t.activeCount,
    }]);
    for (let i = 0; i < t.active.length; i++)
      expect(map.field[i]).toBe(t.active[i] ? 0.03 : 0);
    for (const n of [-1, NaN, Infinity])
      expect(() => constantManning(t, { n, source: "x" })).toThrow(RangeError);
  });
  it("samples north-up classes and reports missing active cells", () => {
    const t = terrain();
    const raster = { width: 2, height: 2, classes: new Uint8Array([1, 2, 3, 4]),
      crs: { epsg: 4326 }, geotransform: { originX: -68.2, originY: -38.9,
        pixelWidth: 0.1, pixelHeight: 0.1 } };
    const table = Object.fromEntries([1, 2, 3, 4].map((n) =>
      [String(n), { n: n / 100, source: "test" }]));
    const map = classManning(t, raster, table);
    for (let i = 0; i < t.active.length; i++) {
      if (!t.active[i]) { expect(map.field[i]).toBe(0); continue; }
      const p = fromUtm(t.origin.easting + (i % t.grid.nx + 0.5) * t.grid.dx,
        t.origin.northing + (Math.floor(i / t.grid.nx) + 0.5) * t.grid.dy,
        t.crs.zone, t.crs.south);
      const code = 1 + (p.lon >= -68.1 ? 1 : 0) + (p.lat < -39 ? 2 : 0);
      expect(map.field[i]).toBe(code / 100);
    }
    expect(map.provenance.reduce((sum, p) => sum + p.cells, 0))
      .toBe(t.activeCount);
    const counts = Object.fromEntries(
      map.provenance.map((p) => [p.key, p.cells]));
    const partial = { ...table };
    delete partial["1"];
    expect(() => classManning(t, raster, partial)).toThrow(
      `${counts["1"]} active cells have no Manning class`);
    const enlarged = { ...raster, width: 3,
      classes: new Uint8Array([1, 2, 9, 3, 4, 9]) };
    expect(() => classManning(t, enlarged, table)).not.toThrow();
    const nanRaster = { ...raster, classes: new Float64Array([NaN, 2, 3, 4]) };
    expect(() => classManning(t, nanRaster, table)).toThrow(
      `${counts["1"]} active cells have no Manning class`);
    const outside = { ...raster, geotransform: { ...raster.geotransform,
      originX: 0 } };
    expect(() => classManning(t, outside, table)).toThrow(
      `${t.activeCount} active cells have no Manning class`);
    expect(() => classManning(t, raster, {})).toThrow(
      `${t.activeCount} active cells have no Manning class`);
    expect(() => classManning(t, { ...raster, crs: { epsg: 1 } }, table))
      .toThrow(/4326/);
    expect(() => classManning(t, raster, { ...table,
      unused: { n: -1, source: "x" } })).toThrow(RangeError);
  });
});
