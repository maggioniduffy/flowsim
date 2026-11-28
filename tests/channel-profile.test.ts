import { describe, expect, it } from "vitest";
import {
  criticalStage, GRAVITY, interpolateReach, normalStage, sectionHydraulics, solveProfile, trapezoidalSection,
  type ProfileOptions, type Section,
} from "../src/channel";

const fixture = { width: 6, n: 0.025, discharge: 20, length: 24 };

function friction(depth: number, sideSlope: number): number {
  const { width, n, discharge } = fixture;
  const area = depth * (width + sideSlope * depth);
  const perimeter = width + 2 * depth * Math.hypot(1, sideSlope);
  return (discharge * n / (area * (area / perimeter) ** (2 / 3))) ** 2;
}

function referenceDepth(depth: number, distance: number, slope: number, sideSlope: number): number {
  const { width, discharge } = fixture;
  const rhs = (y: number) => {
    const area = y * (width + sideSlope * y);
    const topWidth = width + 2 * sideSlope * y;
    const denominator = 1 - discharge ** 2 * topWidth / (GRAVITY * area ** 3);
    if (y <= 0 || Math.abs(denominator) < 1e-4) throw new Error("Reference reached critical or dry flow");
    return (slope - friction(y, sideSlope)) / denominator;
  };
  const rk4 = (y: number, h: number) => {
    const k1 = rhs(y);
    const k2 = rhs(y + h * k1 / 2);
    const k3 = rhs(y + h * k2 / 2);
    const k4 = rhs(y + h * k3);
    return y + h * (k1 + 2 * k2 + 2 * k3 + k4) / 6;
  };
  const integrate = (y: number, h: number, tolerance: number): number => {
    const full = rk4(y, h);
    const halves = rk4(rk4(y, h / 2), h / 2);
    const error = (halves - full) / 15;
    if (Math.abs(error) <= tolerance) return halves + error;
    return integrate(integrate(y, h / 2, tolerance / 2), h / 2, tolerance / 2);
  };
  // Bound the initial RK trial size so the stages stay on the specified branch.
  const segments = Math.max(1, Math.ceil(Math.abs(distance)));
  for (let i = 0; i < segments; i++) depth = integrate(depth, distance / segments, 1e-11 / segments);
  return depth;
}

function makeReach(slope: number, spacing: number, sideSlope = 0, length = fixture.length) {
  const { width, n } = fixture;
  return interpolateReach(
    [0, length].map((x) => trapezoidalSection({
      baseWidth: width, invert: -slope * x, n, height: 6, leftSlope: sideSlope, rightSlope: sideSlope,
    })),
    [length],
    spacing,
  );
}

describe("standard step", () => {
  const { discharge, length } = fixture;
  describe.each([0, 1])("prismatic channel with side slope %s", (sideSlope) => {
    it.each([
      { name: "M1", regime: "subcritical", normalDepth: 1.55, boundaryDepth: 1.8 },
      { name: "M2", regime: "subcritical", normalDepth: 1.55, boundaryDepth: 1.22 },
      { name: "M3", regime: "supercritical", normalDepth: 1.55, boundaryDepth: 0.63, reachLength: 12 },
      { name: "S1", regime: "subcritical", normalDepth: 0.65, boundaryDepth: 2.3, reachLength: 12 },
      { name: "S2", regime: "supercritical", normalDepth: 0.65, boundaryDepth: 0.82 },
    ] as const)("$name agrees with the adaptive ODE and converges with spacing", (testCase) => {
      const { regime, normalDepth, boundaryDepth } = testCase;
      const reachLength = testCase.reachLength ?? length;
      const slope = friction(normalDepth, sideSlope);
      const boundaryX = regime === "subcritical" ? reachLength : 0;
      const boundary = { kind: "stage", stage: boundaryDepth - slope * boundaryX } as const;
      const errors = [6, 3].map((spacing) => {
        const result = solveProfile(makeReach(slope, spacing, sideSlope, reachLength), {
          regime, discharge, boundary, contractionCoefficient: 0, expansionCoefficient: 0,
        });
        expect(result.rows.map((row) => row.chainage)).toEqual(
          Array.from({ length: reachLength / spacing + 1 }, (_, i) => i * spacing),
        );
        return Math.max(...result.rows.map((row) => {
          expect(row.regime).toBe(regime);
          expect(row.flags).not.toContain("criticalFallback");
          expect(Math.abs(row.residual ?? 0)).toBeLessThanOrEqual(1e-6);
          const reference = referenceDepth(boundaryDepth, row.chainage - boundaryX, slope, sideSlope);
          return Math.abs(row.waterSurface - (reference - slope * row.chainage));
        }));
      });
      expect(errors[0]).toBeLessThanOrEqual(0.01);
      expect(errors[1]).toBeLessThan(errors[0]);
    });
  });

  it("reproduces uniform flow with normal boundaries at both ends", () => {
    const slope = friction(1.6, 0);
    const boundary = { kind: "normal", slope } as const;
    const reach = makeReach(slope, 4);
    const result = solveProfile(reach, { regime: "subcritical", discharge, boundary, secondBoundary: boundary });
    expect(result.frictionMethod).toBe("arithmetic");
    expect(result.boundaryComparison?.agrees).toBe(true);
    for (const row of result.rows) {
      expect(row.waterSurface).toBeCloseTo(row.minBedElevation + 1.6, 6);
      expect(row.discharge).toBe(discharge);
      expect(row.frictionSlope).toBeCloseTo(slope, 8);
      expect(row.channelVelocity).toBeCloseTo(discharge / (fixture.width * 1.6), 6);
      expect(row.flowArea).toBeCloseTo(fixture.width * 1.6, 5);
      expect(row.topWidth).toBeCloseTo(fixture.width, 6);
      expect(row.channelFroude).toBeLessThan(1);
    }
  });

  it.each([
    { method: "arithmetic", bedStep: -0.03, coefficient: 0.1 },
    { method: "geometric", bedStep: 0.03, coefficient: 0.3 },
    { method: "meanConveyance", bedStep: -0.03, coefficient: 0.45 },
  ] as const)("uses $method friction and the directional velocity-head coefficient", ({ method, bedStep, coefficient }) => {
    const sections = [0, bedStep].map((invert, i) => trapezoidalSection({
      baseWidth: i === 0 ? 6 : bedStep < 0 ? 5 : 7,
      invert, n: 0.025, height: 6, leftSlope: 0, rightSlope: 0,
    }));
    const reach = interpolateReach(sections, [4], 4);
    const options: ProfileOptions = method === "meanConveyance" ? { contractionCoefficient: coefficient } : {};
    const result = solveProfile(reach, {
      regime: "subcritical", discharge, boundary: { kind: "stage", stage: 1.75 }, frictionMethod: method, ...options,
    });
    const [u, d] = result.rows.map((row, i) => sectionHydraulics(sections[i], row.waterSurface, discharge));
    const velocityDifference = (d.alpha * d.velocity ** 2 - u.alpha * u.velocity ** 2) / (2 * GRAVITY);
    expect(Math.sign(velocityDifference)).toBe(-Math.sign(bedStep));
    const expectedFriction = {
      arithmetic: (u.frictionSlope + d.frictionSlope) / 2,
      geometric: Math.sqrt(u.frictionSlope * d.frictionSlope),
      meanConveyance: (2 * discharge / (u.conveyance + d.conveyance)) ** 2,
    }[method];
    expect(result.frictionMethod).toBe(method);
    expect(Math.abs(u.energyElevation - d.energyElevation - 4 * expectedFriction -
      coefficient * Math.abs(velocityDifference))).toBeLessThanOrEqual(1e-6);
  });

  it("starts at a critical boundary and reports a distinct disagreeing boundary", () => {
    const slope = friction(1.6, 0);
    const reach = makeReach(slope, 4);
    const result = solveProfile(reach, {
      regime: "subcritical", discharge, boundary: { kind: "critical" }, secondBoundary: { kind: "normal", slope },
    });
    const last = result.rows[result.rows.length - 1];
    expect(last.regime).toBe("critical");
    expect(last.waterSurface).toBe(criticalStage(reach[reach.length - 1].section, discharge).globalMinimum.stage);
    expect(last.flags).toContain("boundary");
    expect(result.boundaryComparison).toMatchObject({
      agrees: false,
      chainage: 0,
      suppliedWaterSurface: normalStage(reach[0].section, discharge, slope).roots[0],
      computedWaterSurface: result.rows[0].waterSurface,
    });
  });

  it("bisects a step when a coarse interval cannot carry the shallow solution", () => {
    const length = 1.27;
    const sections = [0.002, 0.04].map((n) => trapezoidalSection({
      baseWidth: fixture.width, invert: 0, n, height: 6, leftSlope: 0, rightSlope: 0,
    }));
    const reach = interpolateReach(sections, [length], length);
    const result = solveProfile(reach, {
      regime: "supercritical", discharge, boundary: { kind: "stage", stage: 0.95 },
      contractionCoefficient: 0, expansionCoefficient: 0,
    });
    const row = result.rows[1];
    expect(row.flags).toContain("solved");
    expect(row.flags).toContain("subdivided");
    expect(row.waterSurface).toBeGreaterThan(result.rows[0].waterSurface);
    expect(row.waterSurface).toBeLessThan(row.criticalWaterSurface);
    expect(Math.abs(row.residual ?? Infinity)).toBeLessThanOrEqual(1e-6);
  });

  it("flags a critical fallback when even subdividing cannot reach the shallow branch", () => {
    const reach = makeReach(-0.1, fixture.length);
    const result = solveProfile(reach, {
      regime: "supercritical", discharge, boundary: { kind: "stage", stage: 0.8 },
    });
    const fallback = result.rows[1];
    expect(fallback.flags).toContain("criticalFallback");
    expect(fallback.flags).not.toContain("solved");
    expect(fallback.regime).toBe("critical");
    expect(fallback.waterSurface).toBe(fallback.criticalWaterSurface);
    expect(Math.abs(fallback.residual ?? 0)).toBeGreaterThan(1e-6);
  });

  describe("connected branches of a compound section", () => {
    const section: Section = {
      points: [
        { s: 0, z: 3 }, { s: 0, z: 1 }, { s: 9, z: 1 }, { s: 9, z: 0 },
        { s: 11, z: 0 }, { s: 11, z: 1 }, { s: 20, z: 1 }, { s: 20, z: 3 },
      ],
      leftBank: 9,
      rightBank: 11,
      roughness: [{ start: 0, end: 20, n: 0.03 }],
    };
    const reach = interpolateReach([section, section], [0.01], 0.01);
    const discharge = 4;
    const energySlope = (stage: number) => {
      const area = 2 * stage + 18 * Math.max(0, stage - 1);
      return 1 - discharge ** 2 * (stage > 1 ? 20 : 2) / (GRAVITY * area ** 3);
    };

    it("marks an incompatible compound boundary and its attempted step unresolved", () => {
      const stage = 1.025;
      expect(stage).toBeGreaterThan(criticalStage(section, discharge).globalMinimum.stage);
      expect(energySlope(stage)).toBeLessThan(0);
      const profile = solveProfile(reach, { regime: "subcritical", discharge, boundary: { kind: "stage", stage } });
      expect(profile.rows[1].flags).toContain("unresolvedBranch");
      expect(profile.rows[0].flags).toContain("unresolvedBranch");
      expect(profile.rows[0].flags).not.toContain("solved");
    });

    it("continues a negative-slope branch above the global minimum", () => {
      const profile = solveProfile(reach, {
        regime: "supercritical", discharge, boundary: { kind: "stage", stage: 1.025 },
      });
      const row = profile.rows[1];
      expect(row.flags).toContain("solved");
      expect(row.waterSurface).toBeGreaterThan(1);
      expect(energySlope(row.waterSurface)).toBeLessThan(0);
    });

    it("does not skip to the later positive-slope branch when the first one cannot carry the step", () => {
      const longReach = interpolateReach([section, section], [1], 1);
      const profile = solveProfile(longReach, {
        regime: "subcritical", discharge, boundary: { kind: "stage", stage: 0.999 },
        contractionCoefficient: 0, expansionCoefficient: 0,
      });
      expect(profile.rows[0].flags).toContain("unresolvedBranch");
      expect(profile.rows[0].flags).toContain("criticalFallback");
      expect(profile.rows[0].flags).not.toContain("solved");
    });

    it("stays on the first positive-slope branch below the shelf", () => {
      const profile = solveProfile(reach, {
        regime: "subcritical", discharge, boundary: { kind: "stage", stage: 0.9 },
      });
      const row = profile.rows[0];
      expect(row.flags).toContain("solved");
      expect(row.waterSurface).toBeLessThan(1);
      expect(energySlope(row.waterSurface)).toBeGreaterThan(0);
    });
  });

  it("rejects a boundary on the opposite branch and a negative loss coefficient", () => {
    const reach = makeReach(friction(1.6, 0), 4);
    const input = { regime: "subcritical", discharge, boundary: { kind: "stage", stage: 0.4 } } as const;
    expect(() => solveProfile(reach, input)).toThrow(/branch/);
    expect(() => solveProfile(reach, { ...input, expansionCoefficient: -0.1 })).toThrow(/coefficient/);
  });
});
