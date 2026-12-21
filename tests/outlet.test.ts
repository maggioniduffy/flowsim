import { expect, it } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { demToGrid } from "../src/terrain/clip";
import type { Dem } from "../src/terrain/dem";
import { openOutlet } from "../src/terrain/outlet";
import { fromUtm } from "../src/terrain/utm";

function terrain(flat = false) {
  const width = 200, height = 200, pixel = 0.001;
  const elevation = new Float64Array(width * height);
  for (let r = 0; r < height; r++)
    for (let c = 0; c < width; c++)
      elevation[r * width + c] = flat ? 100 :
        200 - r * 0.1 + (c - 100) ** 2 * 0.01;
  const dem: Dem = { width, height, elevation, nodataValue: null,
    nodataCount: 0, crs: { epsg: 4326, kind: "geographic" },
    geotransform: { originX: -68.2, originY: -38.9,
      pixelWidth: pixel, pixelHeight: pixel }, rasterType: "area",
    source: { name: "synthetic", attribution: "test", period: "test",
      verified: false } };
  return demToGrid(dem, { type: "Polygon", coordinates: [[
    [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99],
    [-68.11, -38.99], [-68.11, -39.01],
  ]] }, { cellSize: 200 });
}

it("routes around active terrain and drains a concave catchment", () => {
  const t = terrain(true);
  const { nx, ny } = t.grid;
  t.active.fill(0);
  t.rainFactors.fill(0);
  t.z.fill(200);
  for (let j = 1; j < ny - 1; j++)
    for (let i = 1; i < nx - 1; i++) {
      const active = j <= 3 || i === 1 || i === nx - 2;
      if (active) {
        const k = j * nx + i;
        t.active[k] = 1;
        t.rainFactors[k] = 1;
        t.z[k] = 100;
      }
    }
  t.activeCount = t.active.reduce((a, b) => a + b, 0);
  const index = 3 * nx + Math.floor(nx / 2);
  const point = fromUtm(t.origin.easting + (index % nx + 0.5) * t.grid.dx,
    t.origin.northing + (3.5) * t.grid.dy, t.crs.zone, t.crs.south);
  const outlet = openOutlet(t, point);
  expect(outlet.index).toBe(index);
  let previous = index;
  for (const k of outlet.path) {
    expect(t.active[k]).toBe(0);
    expect(t.rainFactors[k]).toBe(0);
    expect(t.z[k]).toBeCloseTo(t.z[previous] - outlet.slope * t.grid.dx);
    expect(Math.abs(k % nx - previous % nx) +
      Math.abs(Math.floor(k / nx) - Math.floor(previous / nx))).toBe(1);
    previous = k;
  }
  expect(outlet.path.length).toBeGreaterThan(0);
  expect(previous % nx === 0 || previous % nx === nx - 1 ||
    previous < nx || previous >= nx * (ny - 1)).toBe(true);
  const state = createState(t.grid);
  state.z.set(t.z);
  // Allow the wave to traverse the longer isolated channel.
  const rain = 0.01, duration = 900;
  const solver = new ReferenceSolver(t.grid, state, {
    rain: { series: [{ time: 0, value: rain }], factors: t.rainFactors },
    boundaries: { [outlet.edge]: { type: "outflow" } },
  });
  solver.advance(duration);
  expect(totalVolume(state, t.grid)).toBeLessThan(
    rain * duration * t.activeCount * t.grid.dx * t.grid.dy);
});

it("rejects an explicit interior outlet", () => {
  const t = terrain(true);
  expect(() => openOutlet(t, { lon: -68.1, lat: -39 })).toThrowError(
    new RangeError("Outlet must be on the catchment boundary"));
});

it("rejects points in a wall or outside the grid", () => {
  const t = terrain();
  const k = t.active.findIndex((active) => !active);
  expect(k).toBeGreaterThanOrEqual(0);
  const wall = fromUtm(t.origin.easting + (k % t.grid.nx + 0.5) * t.grid.dx,
    t.origin.northing + (Math.floor(k / t.grid.nx) + 0.5) * t.grid.dy,
    t.crs.zone, t.crs.south);
  for (const point of [wall, { lon: -68.2, lat: -39.1 }]) {
    expect(() => openOutlet(t, point)).toThrowError(
      new RangeError("Outlet must lie inside the catchment"));
  }
});

it("chooses the lowest southern boundary and breaks ties by index", () => {
  for (const flat of [false, true]) {
    const t = terrain(flat);
    const { nx, ny } = t.grid;
    const boundary = Array.from(t.active.keys()).filter((k) => {
      const i = k % nx, j = Math.floor(k / nx);
      return t.active[k] && (i === 0 || i === nx - 1 || j === 0 ||
        j === ny - 1 || !t.active[k - 1] || !t.active[k + 1] ||
        !t.active[k - nx] || !t.active[k + nx]);
    });
    const expected = boundary.reduce((a, b) => t.z[b] < t.z[a] ? b : a);
    const outlet = openOutlet(t);
    expect(outlet.index).toBe(expected);
    expect(outlet.auto).toBe(true);
    if (!flat) expect(outlet.edge).toBe("bottom");
  }
});

it("lets rain leave while keeping inactive walls dry", () => {
  const t = terrain();
  expect(t.grid.nx).toBeLessThanOrEqual(30);
  expect(t.grid.ny).toBeLessThanOrEqual(30);
  const outlet = openOutlet(t);
  const state = createState(t.grid);
  state.z.set(t.z);
  const rain = 0.01, duration = 300;
  const solver = new ReferenceSolver(t.grid, state, {
    manning: new Float64Array(t.z.length).fill(0.03),
    rain: { series: [{ time: 0, value: rain }], factors: t.rainFactors },
    boundaries: { [outlet.edge]: { type: "outflow" } },
  });
  solver.advance(duration);
  const input = rain * duration * t.activeCount * t.grid.dx * t.grid.dy;
  expect(totalVolume(state, t.grid)).toBeLessThan(input);
  for (let k = 0; k < state.h.length; k++) {
    expect(state.h[k]).toBeGreaterThanOrEqual(0);
    if (!t.active[k] && !outlet.path.includes(k)) expect(state.h[k]).toBe(0);
  }
});
