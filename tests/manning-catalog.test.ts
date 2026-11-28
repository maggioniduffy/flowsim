import { describe, expect, it } from "vitest";
import type { ClippedTerrain } from "../src/terrain/clip";
import { classManning } from "../src/terrain/manning";
import { uncManningCatalog, uncManningClassTable } from "../src/terrain/manning-catalog";

const citation = "Grosso Ribero, Olivieri, Viotti (2026), informe UNC, no publicado";

describe("UNC Manning catalogue", () => {
  it("preserves every configuration and control from Tables 2–8", () => {
    const reported = [
      [2, "Río Suquía at Centro Cívico", 1, [[0.025, 0.010], [0.035, 0.01], [0.035, 0.01]]],
      [3, "Río Suquía at Centro Cívico", 2, [[0.025, 0.010], [0.04, 0.01], [0.04, 0.01]]],
      [4, "Río Cosquín", 1, [[0.03, 0.01], [0.04, 0.01], [0.04, 0.01]]],
      [5, "Río Cosquín", 2, [[0.05, 0.03], [0.04, 0.02], [0.03, 0.01]]],
      [6, "Río San Antonio", 1, [[0.05, 0.01], [0.03, 0.01], [0.1, 0.05], [0.1, 0.05]]],
      [7, "Río San Antonio", 2, [[0.05, 0.01], [0.05, 0.01]]],
      [8, "Río San Antonio", 3, [[0.04, 0.05], [0.07, 0.05]]],
    ] as const;
    const expected = reported.flatMap(([table, reach, configuration, values]) =>
      values.map(([n, uncertainty], index) => ({
        table, reach, configuration, control: index + 1, n, uncertainty,
      })),
    );
    expect(Object.values(uncManningCatalog).map(
      ({ table, reach, configuration, control, n, uncertainty }) =>
        ({ table, reach, configuration, control, n, uncertainty }),
    )).toEqual(expected);
  });

  it("preserves both reported Table 9 values for each compared control", () => {
    const compared = Object.entries(uncManningCatalog).flatMap(([key, entry]) =>
      entry.comparison ? [[key, entry.comparison.table,
        entry.comparison.baRatinN, entry.comparison.piecewiseManningN]] : [],
    );
    expect(compared).toEqual([
      ["t3-c1", 9, 0.025, 0.03],
      ["t3-c2", 9, 0.04, 0.015],
      ["t3-c3", 9, 0.04, 0.017],
      ["t5-c1", 9, 0.05, 0.2],
      ["t5-c2", 9, 0.04, 0.06],
      ["t5-c3", 9, 0.03, 0.046],
      ["t6-c1", 9, 0.005, 0.03],
      ["t6-c2", 9, 0.03, 0.033],
      ["t6-c3", 9, 0.1, 0.037],
      ["t6-c4", 9, 0.1, 0.045],
    ]);
  });

  it("attributes each control and comparison and retains the geographic limitation", () => {
    for (const entry of Object.values(uncManningCatalog)) {
      expect(entry.source).toBe(
        `${citation}, Tabla ${entry.table}, control ${entry.control}, sin verificar fuera de los tramos del informe`,
      );
      if (entry.comparison) {
        expect(entry.comparison.source).toBe(
          `${citation}, Tabla 9, control ${entry.control}, sin verificar fuera de los tramos del informe`,
        );
      }
    }
    expect(Object.keys(uncManningCatalog)).toHaveLength(20);
  });

  it("flags the San Antonio control 1 contradiction as unresolved", () => {
    const flagged = Object.entries(uncManningCatalog).filter(([, entry]) =>
      entry.table9Conflict !== undefined,
    );
    expect(flagged).toEqual([
      ["t6-c1", expect.objectContaining({
        n: 0.05,
        comparison: expect.objectContaining({ baRatinN: 0.005 }),
        table9Conflict: "unresolved",
      })],
    ]);
  });

  it("supplies coefficients and attribution to classManning", () => {
    const terrain: ClippedTerrain = {
      grid: { nx: 2, ny: 1, dx: 100, dy: 100 },
      z: new Float64Array(2),
      active: new Uint8Array([1, 1]),
      rainFactors: new Float64Array([1, 1]),
      activeCount: 2,
      origin: { easting: 499900, northing: 0 },
      crs: { epsg: 32631, zone: 31, south: false },
      wallElevation: 0,
      samplesPerAxis: 1,
      source: { name: "test", attribution: "test", period: "test", verified: false },
    };
    const raster = {
      width: 2, height: 1, classes: new Uint8Array([10, 20]), crs: { epsg: 4326 },
      geotransform: { originX: 2.99, originY: 0.01, pixelWidth: 0.01, pixelHeight: 0.02 },
    };

    const table = uncManningClassTable({ "10": "t2-c1", "20": "t6-c1" });
    expect(classManning(terrain, raster, table)).toEqual({
      field: new Float64Array([0.025, 0.05]),
      provenance: [
        { key: "10", n: 0.025, source: uncManningCatalog["t2-c1"].source,
          verified: true, cells: 1 },
        { key: "20", n: 0.05, source: uncManningCatalog["t6-c1"].source,
          verified: true, cells: 1 },
      ],
    });
  });

  it.each(["t6-c5", "constructor"])("throws for an invalid selection key %s", (key) => {
    expect(() => uncManningClassTable({ "10": key })).toThrow(
      `Unknown UNC Manning catalogue key: ${key}`,
    );
  });
});
