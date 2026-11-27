import { expect, it } from "vitest";
import { buildDemo, demoDem, DEMO_SCENARIO } from "../src/demo/demo-scenario";
import { fileLoader, loadScenarioFiles } from "../src/results/load";

it("resolves basenames and reports missing or ambiguous files", async () => {
  const a = new File(["one"], "dem.tif");
  expect(new TextDecoder().decode(await fileLoader([a])("path/dem.tif"))).toBe("one");
  await expect(fileLoader([a])("path/missing.tif")).rejects.toThrow("missing file: missing.tif");
  await expect(fileLoader([a, new File(["two"], "dem.tif")])("dem.tif"))
    .rejects.toThrow("ambiguous file: dem.tif");
});

it("requires one JSON and preserves parsing errors", async () => {
  await expect(loadScenarioFiles([])).rejects.toThrow("expected one scenario JSON file, got 0");
  await expect(loadScenarioFiles([new File([], "a.json"), new File([], "b.json")]))
    .rejects.toThrow("expected one scenario JSON file, got 2");
  await expect(loadScenarioFiles([new File(["{"], "a.json")])).rejects.toThrow(/^scenario JSON: /);
  await expect(loadScenarioFiles([new File(['{"version":1}'], "a.json")]))
    .rejects.toThrow(/^version must be 0/);
});

it("loads a complete demo from files", async () => {
  const built = await loadScenarioFiles([
    new File([JSON.stringify(DEMO_SCENARIO)], "scenario.json"),
    new File([demoDem()], "demo-dem.tif"),
  ]);
  const demo = await buildDemo();
  expect([built.grid.nx, built.grid.ny]).toEqual([demo.grid.nx, demo.grid.ny]);
});

it("loads a GLO-30 scenario using its provider without a DEM file", async () => {
  const { readDem, COPERNICUS_GLO30 } = await import("../src/terrain/dem");
  const scenario = { ...DEMO_SCENARIO, terrain: { ...DEMO_SCENARIO.terrain,
    dem: { ...DEMO_SCENARIO.terrain.dem, uri: "glo30:auto" } } };
  const file = new File([JSON.stringify(scenario)], "scenario.json");
  const provider = async () => ({ ...await readDem(demoDem(), COPERNICUS_GLO30),
    missingTiles: ["S39_00_W069_00"] });
  const built = await loadScenarioFiles([file], { demProvider: provider });
  expect(built.provenance.find(p => p.input === "terrain")).toMatchObject({
    source: COPERNICUS_GLO30.attribution, missingTiles: ["S39_00_W069_00"],
  });
  await expect(loadScenarioFiles([file])).rejects.toThrow(/glo30/i);
});
