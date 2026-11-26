import { fromUtm, toUtm } from "../src/terrain/utm";
import { expect, it } from "vitest";
import { fixture } from "./results-geo.test";
import { cellCentre } from "../src/results/geo";
import { simulate } from "../src/results/simulate";
import { crossSection, pointSeries } from "../src/results/sample";

it("samples a still lake, inactive cells, and nearest-cell sections", async () => {
  const built = await fixture();
  built.options = { ...built.options, rain: undefined, boundaries: {} };
  built.state.z.fill(10);
  built.state.h.fill(1);
  const result = await simulate(built, { backend: "cpu", until: 1, snapshotIntervalS: 0.5 });
  const active = built.terrain.active.findIndex((x) => x === 1);
  const inactive = built.terrain.active.findIndex((x) => x === 0);
  const location = (k: number) => cellCentre(built.terrain, k % built.grid.nx, Math.floor(k / built.grid.nx));
  const p = location(active);
  const series = pointSeries(result, built, ...p);
  expect(series?.max.tMaxH).toBe(result.envelope.tMaxH[active]);
  expect(series?.depth).toEqual([1, 1, 1]);
  expect(series?.speed).toEqual([0, 0, 0]);
  expect(pointSeries(result, built, ...location(inactive))).toBeNull();
  for (let j = 0; j < built.grid.ny; j++) for (let i = 0; i < built.grid.nx; i++) built.state.z[j * built.grid.nx + i] = 2 * (i + 0.5) + 3 * (j + 0.5);
  const section = crossSection(result, built, location(inactive), p, 0);
  expect(section[0].active).toBe(false);
  expect(Number.isNaN(section[0].bed)).toBe(true);
  expect(section.at(-1)?.bed).toBeCloseTo(2 * (active % built.grid.nx + 0.5) + 3 * (Math.floor(active / built.grid.nx) + 0.5));
});

it("clips distant sections to the grid and rejects non-intersecting sections", async () => {
  const built = await fixture();
  const result = await simulate(built, { backend: "cpu", until: 0, snapshotIntervalS: 1 });
  const { easting, northing } = built.terrain.origin;
  const { zone, south } = built.terrain.crs;
  const y = northing + built.grid.ny * built.grid.dy / 2;
  const a = fromUtm(easting - 1_000_000, y, zone, south);
  const b = fromUtm(easting + 1_000_000, y, zone, south);
  const section = crossSection(result, built, [a.lon, a.lat], [b.lon, b.lat], 0);
  expect(section.length).toBeLessThanOrEqual(4 * (built.grid.nx + built.grid.ny) + 1);
  expect(section[0].distance).toBeGreaterThan(0);
  const projectedA = toUtm(a.lon, a.lat, zone, south);
  const projectedB = toUtm(b.lon, b.lat, zone, south);
  const entry = (easting - projectedA.easting) / (projectedB.easting - projectedA.easting);
  expect(section[0].distance).toBeCloseTo(entry * Math.hypot(projectedB.easting - projectedA.easting,
    projectedB.northing - projectedA.northing), 3);
  const c = fromUtm(easting - 1000, northing - 1000, zone, south);
  const d = fromUtm(easting - 500, northing - 1000, zone, south);
  expect(crossSection(result, built, [c.lon, c.lat], [d.lon, d.lat], 0)).toEqual([]);
});
