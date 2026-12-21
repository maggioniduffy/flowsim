import { expect, it } from "vitest";
import type { ClippedTerrain } from "../src/terrain/clip";
import { openOutlet } from "../src/terrain/outlet";
import { fromUtm } from "../src/terrain/utm";

function grid(cells: number[]): ClippedTerrain {
  const active = new Uint8Array(81);
  const z = new Float64Array(81).fill(100);
  for (const k of cells) { active[k] = 1; z[k] = 0; }
  return {
    grid: { nx: 9, ny: 9, dx: 10, dy: 20 }, active, z,
    activeCount: cells.length, rainFactors: Float64Array.from(active),
    origin: { easting: 499955, northing: -90 },
    crs: { zone: 31, south: false, epsg: 32631 },
    wallElevation: 100, samplesPerAxis: 1,
    source: { name: "grid", attribution: "test", period: "test", verified: false },
  };
}

// Cell 40 lies on the central meridian at the equator.
const point = { lon: 3, lat: 0 };

it("snaps at the inclusive UTM limit, breaking ties by index", () => {
  const outlet = openOutlet(grid([39, 41]), { ...point, snap: { maxDistance: 10 } });
  const used = fromUtm(499990, 0, 31, false);
  expect(outlet).toMatchObject({ index: 39, snapped: true, auto: false,
    snap: { originalLon: 3, originalLat: 0, usedLon: used.lon, usedLat: used.lat, distance_m: 10 } });
});

it("keeps explicit active outlets even with snap enabled", () => {
  const outlet = openOutlet(grid([40]), { ...point, snap: { maxDistance: 10 } });
  expect(outlet).toMatchObject({ index: 40, auto: false });
  expect(outlet.snap).toBeUndefined();
});

it("keeps the outside error and identifies failed snap limits", () => {
  const code = "OUTLET_OUTSIDE_CATCHMENT";
  expect(() => openOutlet(grid([39]), point)).toThrowError(expect.objectContaining({
    code, message: "Outlet must lie inside the catchment",
  }));
  expect(() => openOutlet(grid([39]), { ...point, snap: { maxDistance: 9 } }))
    .toThrowError(expect.objectContaining({ code, message: expect.stringContaining("9") }));
});

it("walks uphill by the lowest non-decreasing steps and uses actual distances", () => {
  const t = grid([40, 41, 49, 50]);
  t.z[41] = 1;
  t.z[49] = 5;
  t.z[50] = 3;
  const outlet = openOutlet(t, point);
  expect(outlet).toMatchObject({ condition: "normalDepth", slopeSource: "dem", slope: 5 / 40 });
  expect(outlet.path.map(k => t.z[k])).toEqual([-1.25, -2.5, -3.75, -5]);
});

it("uses the scenario slope even below the DEM minimum", () => {
  const t = grid([40]);
  const outlet = openOutlet(t, point, { kind: "normalDepth", slope: 1e-7 });
  expect(outlet).toMatchObject({ slope: 1e-7, slopeSource: "scenario", condition: "normalDepth" });
  expect(t.z[outlet.path[0]]).toBeCloseTo(-1e-6, 10);
});

it("uses critical depth and a minimum drain slope on flat ground", () => {
  const t = grid([40, 41]);
  expect(openOutlet(t)).toMatchObject({ condition: "criticalDepth",
    slopeSource: "fallback-critical", slope: 0.0001 });
});

it("avoids a winding bank beside the shortest drain and preserves the wall", () => {
  const t = grid([40, 41, 50, 49, 48]);
  const outlet = openOutlet(t, point);
  expect(outlet.path).toEqual([31, 22, 13, 4]);
  expect(t.z[39]).toBe(t.wallElevation);
});

it("excludes holes from automatic selection and counts disconnected components", () => {
  const cells = [0];
  for (let j = 2; j <= 6; j++) for (let i = 2; i <= 6; i++)
    if (9 * j + i !== 40) cells.push(9 * j + i);
  const t = grid(cells);
  t.z[39] = -10;
  t.z[20] = -1;
  expect(openOutlet(t)).toMatchObject({ index: 20, auto: true, undrainedComponents: 1 });
});

it("snaps past an enclosed hole to the nearest routable cell", () => {
  const cells = [];
  for (let j = 2; j <= 6; j++) for (let i = 2; i <= 6; i++)
    if (9 * j + i !== 40) cells.push(9 * j + i);
  expect(openOutlet(grid(cells), { ...point, snap: { maxDistance: 20 } }).index).toBe(38);
});

it("keeps the wall intact when an explicit point has no isolated route", () => {
  const t = grid([40, 30, 32, 48, 50]);
  const before = t.z.slice();
  expect(() => openOutlet(t, point)).toThrow("no isolated path");
  expect(t.z).toEqual(before);
});

it("requires a positive finite snap limit even when called directly", () => {
  for (const maxDistance of [Infinity, NaN, 0, -1])
    expect(() => openOutlet(grid([39]), { ...point, snap: { maxDistance } }))
      .toThrow("maxDistance");
});

it("keeps a level drain for explicit zero-gradient runs", () => {
  const t = grid([40, 41]);
  t.z[41] = 1;
  const outlet = openOutlet(t, point, { kind: "zeroGradient" });
  expect(outlet).toMatchObject({ condition: "zeroGradient", slope: 0, slopeSource: "scenario" });
  expect(outlet.path.every(k => t.z[k] === t.z[40])).toBe(true);
});
