import { describe, expect, it, vi } from "vitest";
import { parseChannelCase, type ChannelCase } from "../src/channel";
import { createChannelController } from "../src/results/channel-controller";
import { channelDraft, channelInput } from "../src/ui/channel/draft";

const rectangle = {
  kind: "channel-profile", version: 1, name: "Canal de prueba", provenance: "Synthetic test data",
  geometry: { kind: "prismatic", shape: "rectangular", baseWidth: 4, wallHeight: 3, n: 0.03 },
  bed: { kind: "reaches", upstreamInvert: 0, reaches: [{ length: 100, slope: 0.001 }] },
  spacing: 50, discharges: [2, 4], regime: "subcritical",
  boundaries: { downstream: { kind: "stage", stage: 1 } }, solver: {},
} as const satisfies ChannelCase;

describe("channel controller", () => {
  it("publishes the run states, selects a discharge by index and invalidates results on edit", async () => {
    const controller = createChannelController();
    const phases: string[] = [];
    controller.subscribe(({ phase }) => phases.push(phase));
    await controller.run(rectangle);
    expect(phases).toEqual(["idle", "running", "done"]);
    expect(controller.state).toMatchObject({ phase: "done", index: 0, results: [{ discharge: 2 }, { discharge: 4 }] });
    controller.select(12);
    expect(controller.state).toMatchObject({ index: 0 });
    controller.select(1);
    expect(controller.state).toMatchObject({ index: 1 });
    controller.edit();
    expect(controller.state).toEqual({ phase: "idle" });
    expect(controller.profileDownload("en")).toBeUndefined();
  });

  it("maps bad JSON and invalid geometry to stable codes and paths before solving", async () => {
    const solve = vi.fn();
    const controller = createChannelController(solve);
    expect(controller.load("{")).toBeUndefined();
    expect(controller.state).toEqual({ phase: "error", issue: { code: "CASE_JSON", path: "$" } });
    await controller.run({ ...rectangle, spacing: 0 });
    expect(controller.state).toEqual({ phase: "error", issue: { code: "CASE_POSITIVE", path: "spacing" } });
    expect(solve).not.toHaveBeenCalled();
  });

  it("keeps the path of a rejected boundary stage", async () => {
    const controller = createChannelController();
    await controller.run({ ...rectangle, boundaries: { downstream: { kind: "stage", stage: 4 } } });
    expect(controller.state).toEqual({
      phase: "error", issue: { code: "SECTION_TOO_LOW", path: "boundaries.downstream.stage" },
    });
  });

  it("maps unexpected solver exceptions to a stable issue and can retry", async () => {
    const solve = vi.fn().mockRejectedValueOnce(new RangeError("Solver failed")).mockResolvedValueOnce([]);
    const controller = createChannelController(solve);
    await controller.run(rectangle);
    expect(controller.state).toEqual({ phase: "error", issue: { code: "CHANNEL_RUN", path: "$" } });
    await controller.run(rectangle);
    expect(controller.state.phase).toBe("done");
  });

  it("discards an in-flight result after the draft changes", async () => {
    const controller = createChannelController(async () => []);
    const pending = controller.run(rectangle);
    controller.edit();
    await pending;
    expect(controller.state).toEqual({ phase: "idle" });
  });

  it("loads, saves and validates the JSON without solving", () => {
    const solve = vi.fn();
    const controller = createChannelController(solve);
    expect(controller.load(JSON.stringify(rectangle))).toEqual(rectangle);
    const file = controller.caseDownload(rectangle);
    expect(file?.name).toBe("canal-de-prueba.json");
    expect(parseChannelCase(file?.content)).toEqual(rectangle);
    expect(solve).not.toHaveBeenCalled();
    expect(controller.caseDownload({ ...rectangle, name: "" })).toBeUndefined();
    expect(controller.state).toEqual({ phase: "error", issue: { code: "CASE_STRING", path: "name" } });
  });

  it("downloads the selected profile with a safe filename, provenance and localized headers", async () => {
    const controller = createChannelController();
    await controller.run(rectangle);
    controller.select(1);
    const en = controller.profileDownload("en");
    const es = controller.profileDownload("es");
    expect(en?.name).toBe("canal-de-prueba-q4.csv");
    expect(en?.content).toContain("Chainage [m],Discharge [m3/s]");
    expect(en?.content).toContain("0.000,4.000,");
    expect(en?.content).toContain("Synthetic test data");
    expect(es?.content).toContain("Progresiva [m],Caudal [m3/s]");
  });

  it("exports a validated direct-step worksheet with the selected discharge", async () => {
    const controller = createChannelController();
    await controller.run(rectangle);
    controller.select(1);
    const worksheet = controller.worksheet({ startDepth: 1, endDepth: 1.2, bedSlope: 0, steps: 2 });
    expect(worksheet).toMatchObject({
      ok: true, rows: [{ depth: 1, velocity: 1 }, { depth: 1.1 }, { depth: 1.2 }],
      download: { name: "canal-de-prueba-q4-direct-step.csv" },
    });
    if (worksheet.ok) expect(worksheet.download.content).toContain("Mean Sf [m/m]");
    expect(controller.worksheet({ startDepth: 1, endDepth: 1.2, bedSlope: 0, steps: 0 }))
      .toEqual({ ok: false, issue: { code: "WORKSHEET_STEPS", path: "steps" } });
    expect(controller.worksheet({ startDepth: 1, endDepth: 1, bedSlope: 0, steps: 2 }))
      .toEqual({ ok: false, issue: { code: "WORKSHEET_DEPTHS", path: "endDepth" } });
  });
});


describe("channel editor draft", () => {
  const section = {
    points: [{ s: 0, z: 3 }, { s: 1, z: 0 }, { s: 4, z: 0 }, { s: 5, z: 3 }],
    leftBank: 1, rightBank: 4,
    roughness: [{ start: 0, end: 1, n: 0.05 }, { start: 1, end: 4, n: 0.03 }, { start: 4, end: 5, n: 0.05 }],
  };
  const surveyed = { kind: "surveyed", sections: [{ ...section, chainage: 100 }, { ...section, chainage: 200 }] };

  it.each([
    rectangle,
    {
      ...rectangle,
      geometry: { ...rectangle.geometry, shape: "trapezoidal", leftSlope: 1, rightSlope: 2 },
      bed: { kind: "sectionElevations", elevations: [0, -0.1], downstreamLengths: [100] },
      regime: "supercritical", boundaries: { upstream: { kind: "critical" } },
      solver: { frictionMethod: "meanConveyance", contractionCoefficient: 0, expansionCoefficient: 0 },
    },
    { ...rectangle, geometry: surveyed },
    {
      ...rectangle, geometry: { kind: "surveyed", sections: [section, { ...section, length: 100 }] },
      bed: { kind: "sectionElevations" }, regime: "mixed",
      boundaries: { upstream: { kind: "normal", slope: 0.03 }, downstream: { kind: "stage", stage: 1 } },
    },
    { ...rectangle, geometry: surveyed, bed: { kind: "sectionElevations", elevations: [0, -0.1] } },
  ])("round-trips a supported JSON case through the editor", (input) => {
    const parsed = parseChannelCase(input);
    expect(parseChannelCase(channelInput(channelDraft(parsed)))).toEqual(parsed);
  });

  it("keeps blank required numbers invalid without converting them to zero", () => {
    const draft = channelDraft(rectangle);
    draft.upstreamInvert = "";
    expect(() => parseChannelCase(channelInput(draft))).toThrow(expect.objectContaining({
      code: "CASE_FINITE", path: "bed.upstreamInvert",
    }));
  });
});
