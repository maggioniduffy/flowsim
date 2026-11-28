import { describe, expect, it } from "vitest";
import {
  buildReach, ChannelCaseRangeError, parseChannelCase, runChannelCase, serializeChannelCase, validateSection,
} from "../src/channel";

const rectangle = {
  kind: "channel-profile", version: 1, name: "Manufactured rectangle",
  geometry: { kind: "prismatic", shape: "rectangular", baseWidth: 6, wallHeight: 5, n: 0.025 },
  bed: { kind: "reaches", upstreamInvert: 10, reaches: [{ length: 10, slope: 0.01 }, { length: 10, slope: 0 }] },
  spacing: 6, discharges: [3, 4],
  boundaries: { downstream: { kind: "stage", stage: 12 } },
  regime: "subcritical", solver: { frictionMethod: "geometric", contractionCoefficient: 0, expansionCoefficient: 0 },
  provenance: "Synthetic case, generated for analytic verification",
} as const;

const surveyedSection = {
  points: [{ s: 0, z: 15 }, { s: 2, z: 10 }, { s: 4, z: 10 }, { s: 6, z: 15 }],
  leftBank: 2, rightBank: 4, roughness: [
    { start: 0, end: 2, n: 0.04 }, { start: 2, end: 4, n: 0.025 }, { start: 4, end: 6, n: 0.04 },
  ],
};
const surveyed = {
  ...rectangle,
  geometry: { kind: "surveyed", sections: [
    { ...surveyedSection, chainage: 100 }, { ...surveyedSection, chainage: 110 },
  ] },
  bed: { kind: "sectionElevations", elevations: [10, 9] },
};

describe("channel cases", () => {
  it.each([
    [{ ...rectangle, version: 2 }, "version", "CASE_VERSION"],
    [{ ...rectangle, geometry: { ...rectangle.geometry, overbankN: 0.04 } }, "geometry.overbankN", "CASE_UNKNOWN_KEY"],
    [{ ...rectangle, discharges: [3, 0] }, "discharges[1]", "CASE_POSITIVE"],
    [{ ...rectangle, boundaries: { downstream: { kind: "normal", slope: 0 } } }, "boundaries.downstream.slope", "CASE_POSITIVE"],
    [{ ...rectangle, boundaries: { downstream: { kind: "stage", stage: 16 } } }, "boundaries.downstream.stage", "SECTION_TOO_LOW"],
    [{ ...rectangle, regime: "mixed" }, "boundaries.upstream", "CASE_REQUIRED"],
    [{ ...rectangle, solver: { expansionCoefficient: -1 } }, "solver.expansionCoefficient", "CASE_NONNEGATIVE"],
    [{ ...surveyed, bed: { kind: "sectionElevations", elevations: [10] } }, "bed.elevations", "CASE_LENGTH"],
    [{ ...surveyed, geometry: { ...surveyed.geometry, sections: [
      surveyedSection, surveyedSection,
    ] } }, "geometry.sections[1].length", "CASE_REQUIRED"],
    [{ ...surveyed, geometry: { ...surveyed.geometry, sections: [
      surveyed.geometry.sections[0], { ...surveyed.geometry.sections[1], leftBank: 5 },
    ] } }, "geometry.sections[1].leftBank", "SECTION_BANK_ORDER"],
  ] as const)("reports path-prefixed validation errors", (input, path, code) => {
    expect(() => parseChannelCase(input)).toThrow(RangeError);
    try { parseChannelCase(input); }
    catch (error) {
      expect(error).toBeInstanceOf(ChannelCaseRangeError);
      expect(error).toMatchObject({ code, path });
      expect((error as Error).message.startsWith(path)).toBe(true);
    }
  });

  it("round trips through JSON text and owns a frozen copy", () => {
    const parsed = parseChannelCase(rectangle);
    expect(parseChannelCase(serializeChannelCase(parsed))).toEqual(parsed);
    expect(parseChannelCase(JSON.parse(serializeChannelCase(parsed)))).toEqual(parsed);
    expect(Object.isFrozen(parsed.boundaries.downstream)).toBe(true);
    expect(() => parseChannelCase("{")).toThrow(expect.objectContaining({ code: "CASE_JSON", path: "$" }));
  });

  it("builds a prismatic reach with slope breaks and interpolated sections", () => {
    const reach = buildReach(parseChannelCase(rectangle));
    expect(reach.map((row) => row.chainage)).toEqual([0, 5, 10, 15, 20]);
    expect(reach.map(({ section }) => validateSection(section).invert)).toEqual([10, 9.95, 9.9, 9.9, 9.9]);
    expect(reach[2].provenance).toEqual({ kind: "surveyed", index: 1 });
  });

  it("builds a trapezoidal reach from discrete bed elevations", () => {
    const reach = buildReach(parseChannelCase({
      ...rectangle, geometry: { ...rectangle.geometry, shape: "trapezoidal", leftSlope: 1, rightSlope: 2 },
      bed: { kind: "sectionElevations", elevations: [10, 9], downstreamLengths: [10] },
    }));
    expect(reach[0].section.points.at(-1)).toEqual({ s: 21, z: 15 });
    expect(validateSection(reach[1].section).invert).toBe(9.5);
  });

  it("preserves surveyed chainage and shifts elevations by the local invert", () => {
    const reach = buildReach(parseChannelCase(surveyed));
    expect(reach.map((row) => row.chainage)).toEqual([100, 105, 110]);
    expect(reach[1].section.points).toEqual(surveyedSection.points.map(({ s, z }) => ({ s, z: z - 0.5 })));
    expect(reach[1].section.roughness).toEqual(surveyedSection.roughness);
    expect(reach[1].section.leftBank).toBe(2);
  });

  it("accepts matching survey chainages and sloped reaches expressed as decimal inputs", () => {
    const reach = buildReach(parseChannelCase({
      ...surveyed,
      geometry: { kind: "surveyed", sections: [
        { ...surveyedSection, chainage: 100.1 }, { ...surveyedSection, chainage: 100.2 },
      ] },
      bed: { kind: "reaches", upstreamInvert: 10, reaches: [{ length: 0.1, slope: 0.5 }] },
    }));
    expect(reach.map((row) => row.chainage)).toEqual([100.1, 100.2]);
    expect(validateSection(reach[1].section).invert).toBeCloseTo(9.95, 12);
  });

  it("uses measured elevations and downstream lengths when supplied", () => {
    const reach = buildReach(parseChannelCase({
      ...surveyed, geometry: { kind: "surveyed", sections: [
        surveyedSection, { ...surveyedSection, length: 10 },
      ] }, bed: { kind: "sectionElevations" },
    }));
    expect(reach.map((row) => row.chainage)).toEqual([0, 5, 10]);
    expect(reach.map(({ section }) => validateSection(section).invert)).toEqual([10, 10, 10]);
  });

  it("runs every discharge and uses the downstream boundary in subcritical flow", () => {
    const results = runChannelCase(parseChannelCase(rectangle));
    expect(results.map(({ discharge }) => discharge)).toEqual([3, 4]);
    for (const { discharge, regime, profile } of results) {
      expect(regime).toBe("subcritical");
      if (regime === "mixed") throw new Error("Expected a single-regime result");
      expect(profile.frictionMethod).toBe("geometric");
      expect(profile.rows.map((row) => row.discharge)).toEqual(Array(5).fill(discharge));
      expect(profile.rows.at(-1)).toMatchObject({ chainage: 20, waterSurface: 12, flags: ["boundary"] });
    }
  });

  it("uses the upstream boundary of supercritical flow and checks the downstream boundary", () => {
    const [result] = runChannelCase(parseChannelCase({
      ...rectangle, regime: "supercritical", discharges: [3],
      boundaries: { upstream: { kind: "stage", stage: 10.1 }, downstream: { kind: "critical" } },
    }));
    expect(result.regime).toBe("supercritical");
    if (result.regime === "mixed") throw new Error("Expected a single-regime result");
    expect(result.profile.rows[0]).toMatchObject({ chainage: 0, waterSurface: 10.1, flags: ["boundary"] });
    expect(result.profile.boundaryComparison?.chainage).toBe(20);
  });

  it("preserves both sweeps and flags for mixed flow", () => {
    const [result] = runChannelCase(parseChannelCase({
      ...rectangle, regime: "mixed", discharges: [3],
      boundaries: { upstream: { kind: "stage", stage: 10.1 }, downstream: { kind: "stage", stage: 12 } },
    }));
    expect(result.regime).toBe("mixed");
    if (result.regime !== "mixed") throw new Error("Expected a mixed result");
    expect(result.profile.supercritical.rows[0].flags).toContain("boundary");
    expect(result.profile.subcritical.rows.at(-1)?.flags).toContain("boundary");
    expect(result.profile.status).toBe("unresolved");
  });
});
