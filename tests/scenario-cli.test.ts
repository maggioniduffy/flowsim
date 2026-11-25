import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { writeArrayBuffer } from "geotiff";
import { afterAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "flowsim-scenario-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const raster = writeArrayBuffer(new Float32Array(400).fill(10), {
  width: 20, height: 20, GeographicTypeGeoKey: 4326,
  ModelPixelScale: [0.01, 0.01, 0],
  ModelTiepoint: [0, 0, 0, -68.2, -38.9, 0], GTRasterTypeGeoKey: 1,
});
writeFileSync(join(dir, "dem.tif"), Buffer.from(raster));
const scenario = {
  version: 0, name: "synthetic", terrain: {
    dem: { uri: "dem.tif", source: { name: "Synthetic",
      attribution: "terrain source", period: "terrain period",
      verified: false } },
    catchment: { type: "Polygon", coordinates: [[
      [-68.11, -39.01], [-68.09, -39.01], [-68.09, -38.99],
      [-68.11, -38.99], [-68.11, -39.01],
    ]] },
    catchmentSource: "catchment source", cellSize: 300,
  },
  manning: { kind: "constant", n: 0.03, source: "manning source" },
  storm: { version: 0, source: "storm source", period: "storm period",
    durationS: 10, series: [{ t_s: 0, intensity_mm_h: 36 }] },
  output: { times_s: [0, 5, 10] },
};
const path = join(dir, "scenario.json");
const out = join(dir, "report.json");
const summary = join(dir, "summary.md");
function run(...args: string[]) {
  return spawnSync(process.execPath, ["scenarios/cli.mjs", ...args], {
    cwd: process.cwd(), encoding: "utf8", timeout: 60000,
  });
}
it.each(["Synthetic", "Copernicus DEM GLO-30"])(
  "reports provenance and notices for %s", (name) => {
    scenario.terrain.dem.source.name = name;
    writeFileSync(path, JSON.stringify(scenario));
    const result = run("--scenario", path, "--backend", "cpu", "--out",
      out, "--summary", summary);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const report = JSON.parse(readFileSync(out, "utf8"));
    expect(report.provenance.map((p: { input: string }) => p.input))
      .toEqual(["terrain", "catchment", "manning", "storm"]);
    expect(report.notice).toBe("sin verificar para sitios reales");
    expect(report.licenceNotices).toHaveLength(name === "Synthetic" ? 0 : 2);
    expect(report.checks).toEqual({ finite: true, nonnegative: true,
      volumeWithinInput: true, gpuAgreement: null });
    expect(report.backends.cpu.snapshots.map((s: { time: number }) => s.time))
      .toEqual([0, 5, 10]);
    expect(report.backends.gpu).toBeUndefined();
    const text = readFileSync(summary, "utf8");
    for (const source of ["sin verificar para sitios reales", "terrain source",
      "catchment source", "manning source", "storm source"])
      expect(text).toContain(source);
  }, 60000);
it("requires an output path and supports help", () => {
  const missing = run("--scenario", path);
  expect(missing.status).not.toBe(0);
  expect(missing.stderr).toContain("--out");
  expect(run("--help").status).toBe(0);
});
it("validates the until operand and accepts zero", () => {
  writeFileSync(path, JSON.stringify(scenario));
  for (const value of ["", "   ", "abc", "-1", "NaN", "Infinity"]) {
    const result = run("--scenario", path, "--out", out, "--until", value);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--until");
  }
  const zero = run("--scenario", path, "--out", out, "--until", "0");
  expect(zero.status).toBe(0);
  expect(JSON.parse(readFileSync(out, "utf8")).backends.cpu.snapshots
    .map((s: { time: number }) => s.time)).toEqual([0]);
}, 60000);
