import { describe, expect, it } from "vitest";
import { GRAVITY, interpolateReach, rectangularSection, solveMixedProfile, type MixedProfileInput } from "../src/channel";

const width = 6;
const discharge = 20;
const n = 0.025;

function friction(y: number): number {
  const area = width * y;
  return (discharge * n / (area * (area / (width + 2 * y)) ** (2 / 3))) ** 2;
}

function froudeSquared(y: number): number {
  return discharge ** 2 / (GRAVITY * width ** 2 * y ** 3);
}

function conjugate(y: number): number {
  return y * (Math.sqrt(1 + 8 * froudeSquared(y)) - 1) / 2;
}

/** Independent adaptive RK4 for the positive-depth rectangle on one side of critical. */
function integrate(y: number, distance: number, slope: number, tolerance = 1e-10): number {
  const derivative = (depth: number) => {
    const denominator = 1 - froudeSquared(depth);
    if (depth <= 0 || denominator * (1 - froudeSquared(y)) <= 0) {
      throw new Error("Reference crossed critical or dry flow");
    }
    return (slope - friction(depth)) / denominator;
  };
  const step = (depth: number, h: number) => {
    const k1 = derivative(depth);
    const k2 = derivative(depth + h * k1 / 2);
    const k3 = derivative(depth + h * k2 / 2);
    const k4 = derivative(depth + h * k3);
    return depth + h * (k1 + 2 * k2 + 2 * k3 + k4) / 6;
  };
  const full = step(y, distance);
  const half = step(step(y, distance / 2), distance / 2);
  if (Math.abs(full - half) <= 15 * tolerance) return half + (half - full) / 15;
  return integrate(integrate(y, distance / 2, slope, tolerance / 2), distance / 2, slope, tolerance / 2);
}

function makeCase(lengths: readonly number[], slopes: readonly number[], spacing: number) {
  const inverts = [0];
  lengths.forEach((length, i) => { inverts.push(inverts[i] - length * slopes[i]); });
  const sections = inverts.map((invert) => rectangularSection({ baseWidth: width, n, height: 6, invert }));
  return { reach: interpolateReach(sections, lengths, spacing), downstreamInvert: inverts[inverts.length - 1] };
}

function flow(upstreamStage: number, downstreamStage: number): MixedProfileInput {
  return {
    discharge,
    upstreamBoundary: { kind: "stage", stage: upstreamStage },
    downstreamBoundary: { kind: "stage", stage: downstreamStage },
    contractionCoefficient: 0,
    expansionCoefficient: 0,
  };
}

describe("mixed flow", () => {
  it("locates a stationary Bélanger jump using boundary stages integrated away from it", () => {
    const expectedChainage = 4.3;
    const length = 12;
    const spacing = 1.5;
    const shallowDepth = 0.65;
    const deepDepth = conjugate(shallowDepth);
    const slope = friction(1.6);
    const { reach, downstreamInvert } = makeCase([length], [slope], spacing);
    const upstreamDepth = integrate(shallowDepth, -expectedChainage, slope);
    const downstreamDepth = integrate(deepDepth, length - expectedChainage, slope);
    const result = solveMixedProfile(reach, { ...flow(upstreamDepth, downstreamDepth + downstreamInvert),
      frictionMethod: "arithmetic" });
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    const { jump } = result;
    expect(Math.abs(jump.chainage - expectedChainage)).toBeLessThanOrEqual(spacing);
    const computedRatio = (jump.downstream.waterSurface - jump.downstream.minBedElevation) /
      (jump.upstream.waterSurface - jump.upstream.minBedElevation);
    expect(Math.abs(computedRatio / (deepDepth / shallowDepth) - 1)).toBeLessThanOrEqual(0.01);
    expect(jump.headLoss).toBeGreaterThan(0);
    expect(jump.headLoss).toBeCloseTo(jump.upstream.energyElevation - jump.downstream.energyElevation, 10);
    expect(jump.normalizedForceMismatch).toBeLessThanOrEqual(1e-5);
    expect(jump.normalizedForceMismatch).toBeCloseTo(
      Math.abs(jump.upstream.specificForce - jump.downstream.specificForce) /
      Math.max(jump.upstream.specificForce, jump.downstream.specificForce), 12,
    );
    expect(jump.upstream.regime).toBe("supercritical");
    expect(jump.downstream.regime).toBe("subcritical");
    expect(result.rows.filter(({ chainage }) => chainage === jump.chainage)).toEqual([jump.upstream, jump.downstream]);
    expect(result.rows.every((row, i) => i === 0 || row.chainage >= result.rows[i - 1].chainage)).toBe(true);
    expect(reach.some(({ chainage }) => chainage === jump.chainage)).toBe(false);
    expect(result.supercritical.frictionMethod).toBe("arithmetic");
    expect(result.subcritical.frictionMethod).toBe("arithmetic");
  });

  it("reports no overlap when the shallow sweep encounters a critical fallback", () => {
    const { reach, downstreamInvert } = makeCase([24], [-0.1], 24);
    const result = solveMixedProfile(reach, flow(0.8, 1.9 + downstreamInvert));
    expect(result).toMatchObject({ status: "unresolved", reason: "noOverlap" });
    expect(result.supercritical.rows[1].flags).toContain("criticalFallback");
  });

  it("reports no crossing when both profiles overlap with the same force ordering throughout", () => {
    const { reach, downstreamInvert } = makeCase([2], [friction(1.6)], 1);
    expect(solveMixedProfile(reach, flow(0.6, 2.4 + downstreamInvert))).toMatchObject({
      status: "unresolved", reason: "noCrossing",
    });
  });

  it("reports a single reverse crossing as unresolved", () => {
    const slope = -0.08;
    const { reach, downstreamInvert } = makeCase([2], [slope], 0.5);
    const y1 = 0.6;
    const result = solveMixedProfile(reach, flow(integrate(y1, -1, slope),
      integrate(conjugate(y1), 1, slope) + downstreamInvert));
    expect(result).toMatchObject({ status: "unresolved", reason: "noCrossing" });
  });

  it("reports multiple crossings instead of choosing one", () => {
    const slopes = [0.08, -0.08, 0.08];
    const { reach, downstreamInvert } = makeCase([2, 3, 3], slopes, 0.5);
    const y1 = 0.6;
    const downstreamDepth = integrate(integrate(integrate(conjugate(y1), 1, slopes[0]), 3, slopes[1]), 3, slopes[2]);
    expect(solveMixedProfile(reach, flow(integrate(y1, -1, slopes[0]), downstreamDepth + downstreamInvert)))
      .toMatchObject({ status: "unresolved", reason: "multipleCrossings" });
  });

  it("accepts a conjugate match at the downstream end of overlap", () => {
    const { reach, downstreamInvert } = makeCase([4], [friction(1.6)], 1);
    const result = solveMixedProfile(reach, flow(0.61, 1.5616074019522879 + downstreamInvert));
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.jump.chainage).toBe(4);
    expect(result.jump.headLoss).toBeGreaterThan(0);
    expect(result.jump.normalizedForceMismatch).toBeLessThanOrEqual(1e-5);
    expect(result.rows.filter((row) => row.chainage === 4)).toEqual([result.jump.upstream, result.jump.downstream]);
  });

  it("marches away from a critical control and compares normal stages at the outside boundaries", () => {
    const [mild, steep] = [friction(1.6), friction(0.65)];
    const { reach, downstreamInvert } = makeCase([4, 4], [mild, steep], 2);
    const result = solveMixedProfile(reach, {
      discharge,
      upstreamBoundary: { kind: "normal", slope: mild },
      downstreamBoundary: { kind: "normal", slope: steep },
    });
    expect(result.status).toBe("controlled");
    expect(result.criticalControls.map((control) => control.chainage)).toEqual([4]);
    if (result.status !== "controlled") return;
    expect(result.rows.map((row) => row.chainage)).toEqual([0, 2, 4, 6, 8]);
    expect(result.subcritical.rows.map((row) => [row.chainage, row.regime])).toEqual(
      [[0, "subcritical"], [2, "subcritical"], [4, "critical"]],
    );
    expect(result.supercritical.rows.map((row) => [row.chainage, row.regime])).toEqual(
      [[4, "critical"], [6, "supercritical"], [8, "supercritical"]],
    );
    expect(result.subcritical.boundaryComparison?.agrees).toBe(false);
    expect(result.subcritical.boundaryComparison?.suppliedWaterSurface).toBeCloseTo(1.6, 6);
    expect(result.supercritical.boundaryComparison?.agrees).toBe(false);
    expect(result.supercritical.boundaryComparison?.suppliedWaterSurface).toBeCloseTo(downstreamInvert + 0.65, 6);
  });

  it("identifies a critical control at a mild-to-steep normal-depth transition", () => {
    const { reach, downstreamInvert } = makeCase([4, 4], [friction(1.6), friction(0.65)], 2);
    const result = solveMixedProfile(reach, flow(0.72, 1.8 + downstreamInvert));
    expect(result.criticalControls).toHaveLength(1);
    const [control] = result.criticalControls;
    expect(control.chainage).toBe(4);
    expect(control.upstreamNormalWaterSurface).toBeGreaterThan(control.criticalWaterSurface);
    expect(control.downstreamNormalWaterSurface).toBeLessThan(control.criticalWaterSurface);
    expect(control.criticalWaterSurface).toBeCloseTo(reach[2].section.points[1].z +
      Math.cbrt(discharge ** 2 / (GRAVITY * width ** 2)), 6);
  });
});
