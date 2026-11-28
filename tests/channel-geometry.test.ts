import { describe, expect, it } from "vitest";
import {
  interpolateReach,
  rectangularSection,
  trapezoidalSection,
  validateSection,
  type Section,
} from "../src/channel";

const rectangle = { baseWidth: 4, height: 3, invert: 10, n: 0.03 };
const surveyed: Section = {
  points: [{ s: 0, z: 13 }, { s: 0, z: 10 }, { s: 4, z: 10 }, { s: 4, z: 13 }],
  leftBank: 0,
  rightBank: 4,
  roughness: [{ start: 0, end: 4, n: 0.03 }],
};

function expectRelative(actual: number, expected: number): void {
  expect(Math.abs((actual - expected) / expected)).toBeLessThanOrEqual(1e-10);
}

describe("section geometry", () => {
  it("generates a rectangle with vertical walls and one roughness interval", () => {
    expect(rectangularSection(rectangle)).toEqual(surveyed);
  });

  it("generates a trapezoid from independent horizontal-to-vertical side slopes", () => {
    const section = trapezoidalSection({ ...rectangle, leftSlope: 0.5, rightSlope: 2 });
    expect(section.points).toEqual([
      { s: 0, z: 13 }, { s: 1.5, z: 10 }, { s: 5.5, z: 10 }, { s: 11.5, z: 13 },
    ]);
    expect([section.leftBank, section.rightBank]).toEqual([0, 11.5]);
  });

  it.each([
    ["SECTION_OVERHANG", { points: [{ s: 0, z: 13 }, { s: 4, z: 10 }, { s: 3, z: 13 }] }],
    ["SECTION_BANK_ORDER", { leftBank: 3, rightBank: 2 }],
    ["SECTION_BANK_ORDER", { leftBank: -1 }],
    ["SECTION_ROUGHNESS_N", { roughness: [{ start: 0, end: 4, n: 0 }] }],
    ["SECTION_ROUGHNESS_N", { roughness: [{ start: 0, end: 4, n: -0.03 }] }],
    ["SECTION_ROUGHNESS_COVERAGE", { roughness: [{ start: 1, end: 4, n: 0.03 }] }],
    ["SECTION_ROUGHNESS_COVERAGE", { roughness: [{ start: 0, end: 3, n: 0.03 }, { start: 2, end: 4, n: 0.04 }] }],
    ["SECTION_POINTS", { points: [{ s: 0, z: 13 }] }],
    ["SECTION_POINTS", { points: [{ s: 0, z: 13 }, { s: 4, z: NaN }] }],
  ] satisfies [string, Partial<Section>][])("rejects invalid section input with %s", (code, override) => {
    expect(() => validateSection({ ...surveyed, ...override }))
      .toThrow(expect.objectContaining({ name: "RangeError", code }));
  });

  it("rejects invalid generator dimensions", () => {
    expect(() => trapezoidalSection({ ...rectangle, leftSlope: -1, rightSlope: 0 }))
      .toThrow(expect.objectContaining({ name: "RangeError", code: "SECTION_DIMENSIONS" }));
  });
});

describe("reach interpolation", () => {
  it("subdivides each reach independently and retains each surveyed slope break", () => {
    const sections = [
      surveyed,
      {
        ...surveyed,
        points: [{ s: 0, z: 11 }, { s: 0, z: 8 }, { s: 6, z: 8 }, { s: 6, z: 11 }],
        rightBank: 6,
        roughness: [{ start: 0, end: 6, n: 0.06 }],
      },
      {
        ...surveyed,
        points: [{ s: 0, z: 10 }, { s: 0, z: 7 }, { s: 9, z: 7 }, { s: 9, z: 10 }],
        rightBank: 9,
        roughness: [{ start: 0, end: 9, n: 0.03 }],
      },
    ];
    const reach = interpolateReach(sections, [7, 3], 3);
    expect(reach).toHaveLength(5);
    [0, 7 / 3, 14 / 3, 7, 10].forEach((chainage, index) => {
      if (chainage === 0) expect(reach[index].chainage).toBe(0);
      else expectRelative(reach[index].chainage, chainage);
    });
    for (const [position, index] of [[0, 0], [3, 1], [4, 2]]) {
      expect(reach[position].section).toBe(sections[index]);
      expect(reach[position].provenance).toEqual({ kind: "surveyed", index });
    }
    expect(reach[1].provenance).toEqual({ kind: "interpolated", upstreamIndex: 0, downstreamIndex: 1 });
    const first = reach[1].section;
    expectRelative(first.points[1].z, 10 - 2 / 3);
    expectRelative(first.points[2].s, 4 + 2 / 3);
    expectRelative(first.rightBank, 4 + 2 / 3);
    expectRelative(first.roughness[0].end, 4 + 2 / 3);
    expectRelative(first.roughness[0].n, 0.04);
  });

  it.each([
    [{ points: [{ s: 0, z: 13 }, { s: 2, z: 10 }, { s: 4, z: 13 }] }],
    [{ roughness: [{ start: 0, end: 1, n: 0.03 }, { start: 1, end: 4, n: 0.03 }] }],
  ] satisfies [Partial<Section>][])("rejects a topology change", (override) => {
    expect(() => interpolateReach([surveyed, { ...surveyed, ...override }], [1], 2))
      .toThrow(expect.objectContaining({ name: "RangeError", code: "REACH_TOPOLOGY" }));
  });

  it.each([
    [[], 1, "REACH_LENGTHS"],
    [[0], 1, "REACH_LENGTHS"],
    [[1], 0, "REACH_SPACING"],
    [[1], Infinity, "REACH_SPACING"],
  ] as const)("rejects invalid lengths or spacing", (lengths, spacing, code) => {
    expect(() => interpolateReach([surveyed, surveyed], lengths, spacing))
      .toThrow(expect.objectContaining({ name: "RangeError", code }));
  });
});
