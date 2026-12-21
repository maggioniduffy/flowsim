import { expect, it } from "vitest";
import { runHydroCase } from "../src/hydro";
import { createHydroController, MAX_HYDRO_FILE_BYTES, type HydroSolve } from "../src/results/hydro-controller";
import { syntheticCase } from "../src/ui/hydrology/draft";

it("round-trips JSON and exports the successful comparison in both CSV formats", async () => {
  const controller = createHydroController();
  const input = syntheticCase("en");
  expect(controller.load(controller.save(input)!.content)).toEqual(input);
  await controller.run(input, [input.scenarios[0].id]);
  expect(controller.state.result?.runs).toEqual([runHydroCase(input), runHydroCase(input, input.scenarios[0].id)]);
  expect(controller.hydrograph(1, "en")?.content).toContain("Scenario");
  expect(controller.summary("es")?.content).toContain(input.scenarios[0].name);
});

it("keeps previous results stale after invalid edits and rejected files", async () => {
  const controller = createHydroController();
  const input = syntheticCase("es");
  await controller.run(input, []);
  const previous = controller.state.result;
  expect(controller.load("{")).toBeUndefined();
  expect(controller.state.result).toBe(previous);
  expect(controller.state.outdated).toBe(false);
  expect(controller.load(" ".repeat(MAX_HYDRO_FILE_BYTES + 1))).toBeUndefined();
  expect(controller.state.issue?.code).toBe("HYDRO_FILE_SIZE");
  controller.edit();
  await controller.run({ ...input, name: "" }, []);
  expect(controller.state).toMatchObject({ result: previous, outdated: true, issue: { path: "name" } });
});

it("ignores late replies from a cancelled or superseded run", async () => {
  const pending: { resolve: (value: ReturnType<typeof runHydroCase>[]) => void; signal: AbortSignal }[] = [];
  const solve: HydroSolve = (_input, _ids, signal) => new Promise(resolve => pending.push({ resolve, signal }));
  const controller = createHydroController(solve);
  const input = syntheticCase("en");
  const first = controller.run(input, []);
  controller.cancel();
  const second = controller.run({ ...input, name: "Newer" }, []);
  expect(pending[0].signal.aborted).toBe(true);
  pending[0].resolve([runHydroCase(input)]);
  await first;
  expect(controller.state.running).toBe(true);
  expect(controller.state.result).toBeUndefined();
  pending[1].resolve([runHydroCase(input)]);
  await second;
  expect(controller.state.result?.caseData.name).toBe("Newer");
});


it("preserves safe download stems and the hydrology fallback", async () => {
  const controller = createHydroController();
  const input = { ...syntheticCase("en"), name: "Ñandú – runoff" };
  expect(controller.save(input)?.name).toBe("nandu-runoff.json");
  expect(controller.save({ ...input, name: "雨" })?.name).toBe("hydrology.json");
  await controller.run(input, []);
  expect(controller.hydrograph(0, "en")?.name).toBe("nandu-runoff-base-hydrograph.csv");
  expect(controller.summary("en")?.name).toBe("nandu-runoff-summary.csv");
});
