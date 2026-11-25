import { expect, it } from "vitest";
import { buildDemo, DEMO_SCENARIO, demoLoader } from "../src/demo/demo-scenario";
import { parseScenario } from "../src/scenario/schema";
import { simulate } from "../src/results/simulate";

it("builds a labelled synthetic scenario that drains after rain", async () => {
  expect(() => parseScenario(DEMO_SCENARIO)).not.toThrow();
  expect(Object.isFrozen(DEMO_SCENARIO)).toBe(true);
  const built = await buildDemo();
  expect(built.terrain.activeCount).toBeGreaterThan(0);
  expect(built.outlet.edge).toBe("bottom");
  for (const entry of built.provenance) {
    expect(entry.source.trim()).not.toBe("");
    expect(entry.period.trim()).not.toBe("");
    expect(entry.verified).toBe(false);
  }
  const run = await simulate(built, { backend: "cpu", until: 1200, snapshotIntervalS: 300 });
  for (const frame of run.frames) {
    for (const values of [frame.h, frame.hu, frame.hv])
      for (const value of values) expect(Number.isFinite(value)).toBe(true);
    for (const depth of frame.h) expect(depth).toBeGreaterThanOrEqual(0);
  }
  const volume = (i: number) => run.frames[i].h.reduce((a, b) => a + b, 0) * built.grid.dx ** 2;
  expect(volume(2)).toBeGreaterThan(0);
  expect(volume(4)).toBeLessThan(volume(2));
}, 15000);

it("rejects unknown demo URIs", async () => {
  await expect(demoLoader("other.tif")).rejects.toThrow("other.tif");
});
