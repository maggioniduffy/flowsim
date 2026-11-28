import { describe, expect, it } from "vitest";
import {
  directStepWorksheet, directStepWorksheetCsv, parseChannelCase, runChannelCase, GRAVITY,
} from "../src/channel";

const geometry = { kind: "prismatic", shape: "rectangular", baseWidth: 4, wallHeight: 4, n: 0.025 } as const;
const input = { geometry, discharge: 4, bedSlope: 0.004, startDepth: 1.2, endDepth: 1.3, steps: 2 };

describe("prismatic direct-step worksheet", () => {
  it("matches hand-computed rectangular geometry, energy and distances", () => {
    const rows = directStepWorksheet(input);
    expect(rows).toHaveLength(3);
    let previousEnergy = 0;
    let previousFriction = 0;
    let expectedDistance = 0;
    for (const [i, depth] of [1.2, 1.25, 1.3].entries()) {
      const area = 4 * depth;
      const hydraulicRadius = area / (4 + 2 * depth);
      const velocity = 4 / area;
      const specificEnergy = depth + velocity ** 2 / (2 * GRAVITY);
      const frictionSlope = (0.025 * velocity / hydraulicRadius ** (2 / 3)) ** 2;
      const mean = (frictionSlope + previousFriction) / 2;
      const delta = i === 0 ? 0 : (specificEnergy - previousEnergy) / (0.004 - mean);
      expectedDistance += delta;
      expect(rows[i].depth).toBeCloseTo(depth, 12);
      expect(rows[i].area).toBeCloseTo(area, 12);
      expect(rows[i].hydraulicRadius).toBeCloseTo(hydraulicRadius, 12);
      expect(rows[i].velocity).toBeCloseTo(velocity, 12);
      expect(rows[i].specificEnergy).toBeCloseTo(specificEnergy, 12);
      expect(rows[i].frictionSlope).toBeCloseTo(frictionSlope, 12);
      if (i === 0) expect(rows[i].meanFrictionSlope).toBeNull();
      else expect(rows[i].meanFrictionSlope).toBeCloseTo(mean, 12);
      expect(rows[i].deltaX).toBeCloseTo(delta, 10);
      expect(rows[i].cumulativeX).toBeCloseTo(expectedDistance, 10);
      previousEnergy = specificEnergy;
      previousFriction = frictionSlope;
    }
    expect(directStepWorksheetCsv(rows)).toMatch(
      /^y \[m\],A \[m2\],R \[m\],V \[m\/s\],E \[m\],Sf \[m\/m\],Mean Sf \[m\/m\],Delta x \[m\],Cumulative x \[m\]\r\n1\.200,4\.800,0\.750,0\.833,1\.235,0\.000637,,0\.000,0\.000\r\n/,
    );
  });

  it("agrees within one centimetre of standard step with closely spaced depths", () => {
    const worksheet = directStepWorksheet({ ...input, steps: 100 });
    const length = worksheet.at(-1)!.cumulativeX;
    const upstreamExtension = 0.5;
    const downstreamStage = input.endDepth - input.bedSlope * length;
    const channelCase = parseChannelCase({
      kind: "channel-profile", version: 1, name: "Analytic rectangle", provenance: "Synthetic",
      geometry, bed: {
        kind: "reaches", upstreamInvert: input.bedSlope * upstreamExtension,
        reaches: [{ length: length + upstreamExtension, slope: input.bedSlope }],
      },
      spacing: 0.25, discharges: [input.discharge], regime: "subcritical",
      boundaries: { downstream: { kind: "stage", stage: downstreamStage } },
      solver: { contractionCoefficient: 0, expansionCoefficient: 0 },
    });
    const [result] = runChannelCase(channelCase);
    if (result.regime === "mixed") throw new Error("Expected a single-regime result");
    const rows = result.profile.rows;
    const depthAt = (i: number) => rows[i].waterSurface - rows[i].minBedElevation;
    const index = rows.findIndex((_, i) => depthAt(i) >= input.startDepth);
    expect(index).toBeGreaterThan(0);
    expect(rows.every(({ flags }) => !flags.includes("criticalFallback"))).toBe(true);
    const fraction = (input.startDepth - depthAt(index - 1)) / (depthAt(index) - depthAt(index - 1));
    const startChainage = rows[index - 1].chainage + fraction * (rows[index].chainage - rows[index - 1].chainage);
    const standardLength = rows.at(-1)!.chainage - startChainage;
    expect(Math.abs(standardLength - length)).toBeLessThan(0.01);
  });

  it("rejects crossing normal or critical depth", () => {
    expect(() => directStepWorksheet({ ...input, startDepth: 0.2 })).toThrow(/critical depth/);
    expect(() => directStepWorksheet({ ...input, startDepth: 0.6 })).toThrow(/normal depth/);
  });
});
