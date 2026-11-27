import { expect, it, vi } from "vitest";
import { DEMO_SCENARIO, demoDem, demoLoader } from "../src/demo/demo-scenario";
import { buildScenario } from "../src/scenario/build";
import { readDem } from "../src/terrain/dem";
it("uses a provider for glo30 and keeps file scenarios working", async () => {
  const scenario = structuredClone(DEMO_SCENARIO); scenario.terrain.dem.uri = "glo30:default";
  await expect(buildScenario(scenario, demoLoader)).rejects.toThrow(/demProvider/);
  const dem = await readDem(demoDem(), scenario.terrain.dem.source);
  const provider = vi.fn(async () => dem);
  await buildScenario(scenario, demoLoader, { demProvider: provider });
  expect(provider).toHaveBeenCalledWith(scenario.terrain.dem, { west: -68.1385, south: -38.9165, east: -68.1235, north: -38.9015 });
  expect((await buildScenario(DEMO_SCENARIO, demoLoader)).grid.nx).toBeGreaterThan(0);
});
