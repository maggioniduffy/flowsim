import { expect, it } from "vitest";
import { parseHydroCase } from "../src/hydro";
import { draftInput, flowOrder, hydroDraft, removalReferences, syntheticCase } from "../src/ui/hydrology/draft";

it("round-trips complete cases and keeps invalid typed values intact", () => {
  const example = syntheticCase("en");
  const draft = hydroDraft(example);
  expect(parseHydroCase(draftInput(draft))).toEqual(example);
  draft.control.timeStepMinutes = "0.";
  expect(() => parseHydroCase(draftInput(draft))).toThrow();
  expect(draft.control.timeStepMinutes).toBe("0.");
});

it("converts depth blocks at their actual durations without changing the draft", () => {
  const draft = hydroDraft(syntheticCase("es"));
  const rain = draft.hyetographs[0];
  rain.mode = "depth";
  rain.durationS = "180";
  rain.series = [{ t_s: "0", amount: "2" }, { t_s: "60", amount: "4" }];
  expect(parseHydroCase(draftInput(draft)).hyetographs[0].data.series)
    .toEqual([{ t_s: 0, intensity_mm_h: 120 }, { t_s: 60, intensity_mm_h: 120 }]);
  expect(rain.series[1].amount).toBe("4");
});

it("orders upstream before downstream and exposes the dependents of removal", () => {
  const draft = hydroDraft(syntheticCase("en"));
  expect(flowOrder([...draft.elements].reverse()).map(({ id }) => id)).toEqual(["basin", "reach", "outlet"]);
  expect(removalReferences(draft, "reach").map(({ name }) => name)).toEqual(["Basin"]);
  draft.elements.find(({ id }) => id === "reach")!.downstream = "reach";
  expect(flowOrder(draft.elements)).toHaveLength(3);
});
