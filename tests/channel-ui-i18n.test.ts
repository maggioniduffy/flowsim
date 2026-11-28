import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choice, field } from "../src/ui/channel/controls";
import { channelProfileChart } from "../src/ui/channel/profile-chart";
import { stationFlagLabels } from "../src/ui/channel/profile-view";
import { niceTicks } from "../src/ui/plot/axis";
import { channelIssues, channelStrings, dictionaries } from "../src/ui/i18n";

describe("channel localization", () => {
  it("provides a navigation label and the same nonempty UI keys in Spanish and English", () => {
    expect(dictionaries.es.channel).toBe("Perfiles de canal");
    expect(dictionaries.en.channel).toBe("Channel profiles");
    expect(Object.keys(channelStrings.es)).toEqual(Object.keys(channelStrings.en));
    for (const language of ["es", "en"] as const) {
      for (const value of Object.values(channelStrings[language])) expect(value.trim()).not.toBe("");
    }
    expect(channelStrings.es.userData).toContain("datos ingresados por el usuario");
    expect(channelStrings.en.userData).toContain("user-entered data");
    expect(channelStrings.es.notice).toContain("sin verificar");
  });

  it("uses Argentine hydraulic terminology throughout the channel UI", () => {
    const es = channelStrings.es;
    expect([es.startDepth, es.endDepth, es.steps]).toEqual([
      "Tirante inicial (m)", "Tirante final (m)", "Cantidad de intervalos de tirante",
    ]);
    expect([...Object.values(es), ...Object.values(channelIssues.es)].join(" ")).not.toMatch(/\bcalados?\b/i);
  });

  it("distinguishes the geometry heading from the geometry type field in both languages", () => {
    expect(channelStrings.es.geometryType).toBe("Tipo de geometría");
    expect(channelStrings.en.geometryType).toBe("Geometry type");
  });

  it("provides nonempty messages for stable validation and runtime issue codes", () => {
    expect(Object.keys(channelIssues.es)).toEqual(Object.keys(channelIssues.en));
    for (const language of ["es", "en"] as const) {
      for (const value of Object.values(channelIssues[language])) expect(value.trim()).not.toBe("");
    }
    expect(channelIssues.es.CASE_JSON).not.toBe(channelIssues.en.CASE_JSON);
    expect(channelIssues.en.SECTION_TOO_LOW).toBeTruthy();
    expect(channelIssues.en.CHANNEL_RUN).toBeTruthy();
  });
});

describe("channel plot ticks", () => {
  it.each([
    [-0.1572, 0.4716, [-0.2, 0, 0.2, 0.4, 0.6]],
    [13, 89, [0, 20, 40, 60, 80, 100]],
    [0, 100, [0, 20, 40, 60, 80, 100]],
    [3.1, 4.9, [3, 3.5, 4, 4.5, 5]],
    [0, 1.7e-8, [0, 5e-9, 1e-8, 1.5e-8, 2e-8]],
  ] as const)("rounds the range %s to %s to 1-2-5 ticks", (min, max, expected) => {
    expect(niceTicks(min, max)).toEqual(expected);
  });

  it("provides a usable domain when all values are equal", () => {
    const ticks = niceTicks(42, 42);
    expect(ticks[0]).toBeLessThan(42);
    expect(ticks.at(-1)).toBeGreaterThan(42);
  });
});


describe("exceptional station flags", () => {
  it("omits convergence and subdivision badges from ordinary solved rows", () => {
    expect(stationFlagLabels(["solved", "subdivided"])).toEqual([]);
  });

  it("shows boundary and problematic rows plus jump or control markers", () => {
    expect(stationFlagLabels(["boundary", "criticalFallback", "unresolvedCritical"]))
      .toEqual(["flagBoundary", "criticalFallback", "unresolvedCritical"]);
    expect(stationFlagLabels(["solved"], "interiorControl")).toEqual(["interiorControl"]);
    expect(stationFlagLabels(["solved"], "jump")).toEqual(["jump"]);
  });
});

describe("channel control and legend markup", () => {
  class MockElement {
    children: MockElement[] = [];
    className = "";
    id = "";
    htmlFor = "";
    textContent = "";
    dataset: Record<string, string> = {};
    attributes: Record<string, string> = {};
    style = { setProperty() {} };
    constructor(readonly tag: string) {}
    append(...children: MockElement[]) { this.children.push(...children); }
    setAttribute(key: string, value: string) { this.attributes[key] = value; }
    addEventListener() {}
  }

  function descendants(node: MockElement, tag: string): MockElement[] {
    return [...(node.tag === tag ? [node] : []), ...node.children.flatMap((child) => descendants(child, tag))];
  }

  beforeEach(() => {
    vi.stubGlobal("document", {
      createElement: (tag: string) => new MockElement(tag),
      createElementNS: (_ns: string, tag: string) => new MockElement(tag),
    });
    vi.stubGlobal("HTMLInputElement", MockElement);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("leaves number fields in the control font", () => {
    const label = field("Reach length", "100", () => {}, "number", "reach-length") as unknown as MockElement;
    expect(descendants(label, "input")[0].className).not.toContain("num");
  });

  it("associates the select with only its visible label text", () => {
    const field = choice("Régimen", "subcritical", [
      ["subcritical", "Subcrítico"], ["mixed", "Mixto"],
    ], () => {}, "regime") as unknown as MockElement;
    const select = descendants(field, "select")[0];
    const label = descendants(field, "label")[0];
    expect(select.id).toBe("channel-regime");
    expect(label.htmlFor).toBe(select.id);
    expect(label.textContent).toBe("Régimen");
    expect(descendants(label, "select")).toHaveLength(0);
    expect(descendants(label, "option")).toHaveLength(0);
  });

  it("uses the same mark classes on the critical and energy legend strokes", () => {
    const chart = channelProfileChart({
      title: "Profile", xLabel: "Chainage", yLabel: "Elevation", language: "en",
      series: [
        { name: "Critical", values: [[0, 1], [1, 1]], style: "max" },
        { name: "Energy", values: [[0, 2], [1, 2]], style: "surface" },
      ],
    }) as unknown as MockElement;
    const spans = descendants(chart, "span");
    expect(spans.filter(({ className }) => className.split(" ").includes("channel-axis-title"))).toHaveLength(2);
    expect(spans.some(({ className }) => className.split(" ").includes("channel-tick"))).toBe(true);
    const swatches = descendants(chart, "figcaption").flatMap((caption) => descendants(caption, "line"));
    expect(swatches.map(({ attributes }) => attributes.class)).toEqual(["max", "surface"]);
    expect(descendants(chart, "polyline").map(({ attributes }) => attributes.class)).toEqual(["max", "surface"]);
  });
});
