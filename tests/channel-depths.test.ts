import { describe, expect, it } from "vitest";
import {
  criticalStage, normalStage, rectangularSection, trapezoidalSection, type Section,
} from "../src/channel";

const gravity = 9.81;
const rectangle = rectangularSection({ baseWidth: 4, height: 5, invert: 100, n: 0.03 });

const compound: Section = {
  points: [
    { s: 0, z: 3 }, { s: 0, z: 1 }, { s: 9, z: 1 }, { s: 9, z: 0 },
    { s: 11, z: 0 }, { s: 11, z: 1 }, { s: 20, z: 1 }, { s: 20, z: 3 },
  ],
  leftBank: 9,
  rightBank: 11,
  roughness: [{ start: 0, end: 20, n: 0.03 }],
};

const dividedBench: Section = {
  points: [
    { s: 0, z: 3 }, { s: 0, z: 1 }, { s: 18, z: 1 }, { s: 18, z: 0 },
    { s: 20, z: 0 }, { s: 20, z: 3 },
  ],
  leftBank: 18,
  rightBank: 20,
  roughness: [{ start: 0, end: 19, n: 0.03 }, { start: 19, end: 20, n: 0.03 }],
};

const wideningSection: Section = {
  points: [{ s: 0, z: 2 }, { s: 100, z: 1 }, { s: 100, z: 0 },
    { s: 102, z: 0 }, { s: 102, z: 2 }],
  leftBank: 100,
  rightBank: 102,
  roughness: [{ start: 0, end: 102, n: 0.03 }],
};

const zeroWidthNotch: Section = {
  points: [{ s: 0, z: 5 }, { s: 0, z: 1 }, { s: 2, z: 1 }, { s: 2, z: 0 },
    { s: 2, z: 1 }, { s: 4, z: 1 }, { s: 4, z: 5 }],
  leftBank: 0,
  rightBank: 4,
  roughness: [{ start: 0, end: 4, n: 0.03 }],
};

function expectStage(actual: number, expected: number, tolerance = 2e-6): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

function manningDischarge(area: number, perimeter: number, n: number, slope: number): number {
  return area * (area / perimeter) ** (2 / 3) * Math.sqrt(slope) / n;
}

describe("critical stage", () => {
  it("matches a rectangle's analytic critical depth", () => {
    const q = 12;
    const result = criticalStage(rectangle, q);
    expectStage(result.globalMinimum.stage, 100 + ((q / 4) ** 2 / gravity) ** (1 / 3));
    expect(result.minima).toEqual([result.globalMinimum]);
    expect(result).toMatchObject({ multipleMinima: false, endpointMinimum: false, unresolved: false });
  });

  it("matches a symmetric triangle's analytic critical depth", () => {
    const q = 15;
    const m = 2;
    const triangle = trapezoidalSection({
      baseWidth: 0, height: 6, invert: 5, n: 0.04, leftSlope: m, rightSlope: m,
    });
    expectStage(criticalStage(triangle, q).globalMinimum.stage,
      5 + (2 * q ** 2 / (gravity * m ** 2)) ** (1 / 5));
  });

  it("skips elevations where an isolated zero-width notch cannot carry water", () => {
    const q = 12;
    const result = criticalStage(zeroWidthNotch, q);
    expectStage(result.globalMinimum.stage, 1 + ((q / 4) ** 2 / gravity) ** (1 / 3));
    expect(result.unresolved).toBe(false);
  });

  it("finds both compound minima and the global minimum from an independent dense scan", () => {
    const q = 4;
    const energy = (y: number) => {
      const area = 2 * y + 18 * Math.max(0, y - 1);
      return y + (q / area) ** 2 / (2 * gravity);
    };
    const step = 2e-5;
    const minima: number[] = [];
    for (let i = 2; i < 150_000; i++) {
      const stage = i * step;
      if (energy(stage) < energy((i - 1) * step) && energy(stage) < energy((i + 1) * step)) {
        minima.push(stage);
      }
    }
    expect(minima).toHaveLength(2);
    const result = criticalStage(compound, q);
    expect(result.minima).toHaveLength(minima.length);
    result.minima.forEach(({ stage }, i) => expectStage(stage, minima[i], 1e-4));
    const global = minima.reduce((best, stage) => energy(stage) < energy(best) ? stage : best);
    expectStage(result.globalMinimum.stage, global, 1e-4);
    expect(result).toMatchObject({ multipleMinima: true, endpointMinimum: false, unresolved: false });
  });

  it("flags a minimum at the surveyed rim", () => {
    const result = criticalStage(rectangle, 1000);
    expect(result.globalMinimum.stage).toBe(105);
    expect(result).toMatchObject({ multipleMinima: false, endpointMinimum: true, unresolved: false });
  });

  it("includes the surveyed stage when activating a bench jumps to higher energy", () => {
    const result = criticalStage(dividedBench, 8);
    expect(result.minima).toContainEqual({
      stage: 1, specificEnergy: 1 + (8 / 2) ** 2 / (2 * gravity), side: "at",
    });
  });

  it("reports a distinct right-hand energy infimum when a bench jumps to lower energy", () => {
    const section = {
      ...dividedBench,
      roughness: [{ ...dividedBench.roughness[0], n: 0.01 }, dividedBench.roughness[1]],
    };
    expect(criticalStage(section, 0.5).minima).toContainEqual(expect.objectContaining({
      stage: 1, side: "right",
    }));
  });

  it("resolves closely spaced stationary points within one widening interval", () => {
    const turningPoint = (Math.sqrt(19_800_000) - 1000) / 50_000;
    const area = (x: number) => 2 + 2 * x + 50 * x ** 2;
    const width = (x: number) => 2 + 100 * x;
    const q = Math.sqrt(gravity * area(turningPoint) ** 3 / width(turningPoint)) * (1 + 1e-5);
    const result = criticalStage(wideningSection, q);
    expect(result.minima).toHaveLength(2);
    const stage = result.minima[1].stage;
    expect(stage).toBeGreaterThan(1 + turningPoint);
    expect(Math.abs(1 - q ** 2 * width(stage - 1) / (gravity * area(stage - 1) ** 3)))
      .toBeLessThan(1e-7);
    expect(result.unresolved).toBe(false);
  });

  it.each([0, -1, NaN, Infinity])("rejects discharge %s with a stable code", (q) => {
    expect(() => criticalStage(rectangle, q)).toThrow(expect.objectContaining({
      code: "SECTION_DISCHARGE",
    }));
  });
});

describe("normal stage", () => {
  it("recovers a manufactured depth in a finite rectangle", () => {
    const y = 2.3;
    const slope = 0.004;
    const q = manningDischarge(4 * y, 4 + 2 * y, 0.03, slope);
    const result = normalStage(rectangle, q, slope);
    expect(result.roots).toHaveLength(1);
    expectStage(result.roots[0], 100 + y);
    expect(result.ambiguousRoots).toBe(false);
  });

  it("recovers a manufactured depth in an asymmetric trapezoid", () => {
    const y = 1.7;
    const slope = 0.002;
    const section = trapezoidalSection({
      baseWidth: 4, height: 5, invert: 8, n: 0.035, leftSlope: 0.5, rightSlope: 2,
    });
    const q = manningDischarge(4 * y + 1.25 * y ** 2,
      4 + y * (Math.hypot(1, 0.5) + Math.hypot(1, 2)), 0.035, slope);
    const result = normalStage(section, q, slope);
    expect(result.roots).toHaveLength(1);
    expectStage(result.roots[0], 8 + y);
    expect(result.ambiguousRoots).toBe(false);
  });

  it("finds both roots across a bench and does not mistake a jump for a root", () => {
    const q = 3;
    const slope = 0.01;
    const result = normalStage(compound, q, slope);
    expect(result.ambiguousRoots).toBe(true);
    expect(result.roots).toHaveLength(2);
    expect(result.roots[0]).toBeLessThan(1);
    expect(result.roots[1]).toBeGreaterThan(1);
    for (const y of result.roots) {
      const area = 2 * y + 18 * Math.max(0, y - 1);
      const perimeter = 2 + 2 * y + (y > 1 ? 18 : 0);
      expect(Math.abs(manningDischarge(area, perimeter, 0.03, slope) - q)).toBeLessThan(2e-7);
    }
  });

  it("finds two crossings inside one smooth interval even when endpoint signs match", () => {
    const q = 3;
    const slope = 0.01;
    const { roots } = normalStage(wideningSection, q, slope);
    expect(roots).toHaveLength(3);
    expect(roots[0]).toBeLessThan(1);
    for (const y of roots.slice(1)) {
      expect(y).toBeGreaterThan(1);
      const rise = y - 1;
      const area = 2 * y + 50 * rise ** 2;
      const perimeter = 4 + (1 + Math.hypot(1, 100)) * rise;
      expect(Math.abs(manningDischarge(area, perimeter, 0.03, slope) - q)).toBeLessThan(2e-7);
    }
  });

  it("counts a tangency as one smooth-interval root", () => {
    const slope = 0.01;
    const rate = 1 + Math.hypot(1, 100);
    const linear = 2000 + 6 * rate;
    const rise = 2 * (4 * rate - 40) / (linear + Math.sqrt(linear ** 2 + 1600 * rate * (4 * rate - 40)));
    const q = manningDischarge(2 + 2 * rise + 50 * rise ** 2, 4 + rate * rise, 0.03, slope);
    const { roots } = normalStage(wideningSection, q, slope);
    expect(roots).toHaveLength(2);
    expect(roots[0]).toBeLessThan(1);
    expectStage(roots[1], 1 + rise, 1e-8);
  });

  it.each([0, -1, NaN, Infinity])("rejects slope %s with a stable code", (slope) => {
    expect(() => normalStage(rectangle, 1, slope)).toThrow(expect.objectContaining({ code: "DEPTH_SLOPE" }));
  });

  it.each([0, -1, NaN, Infinity])("rejects discharge %s with a stable code", (q) => {
    expect(() => normalStage(rectangle, q, 0.01)).toThrow(expect.objectContaining({
      code: "SECTION_DISCHARGE",
    }));
  });

  it("reports a section too low to carry the requested flow", () => {
    expect(() => normalStage(rectangle, 1000, 0.001)).toThrow(expect.objectContaining({
      code: "SECTION_TOO_LOW",
    }));
  });
});
