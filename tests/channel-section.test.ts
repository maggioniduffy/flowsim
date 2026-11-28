import { describe, expect, it } from "vitest";
import { sectionHydraulics, type Section } from "../src/channel";

const gravity = 9.81;
const rectangular = { baseWidth: 4, invert: 100, n: 0.03 };
const rectangle: Section = {
  points: [{ s: 0, z: 105 }, { s: 0, z: 100 }, { s: 4, z: 100 }, { s: 4, z: 105 }],
  leftBank: 0,
  rightBank: 4,
  roughness: [{ start: 0, end: 4, n: 0.03 }],
};

function expectRelative(actual: number, expected: number): void {
  expect(Math.abs((actual - expected) / expected)).toBeLessThanOrEqual(1e-10);
}

describe("section hydraulics", () => {
  it("matches rectangular geometry, energy and specific force", () => {
    const { baseWidth: b, invert, n } = rectangular;
    const y = 2;
    const q = 12;
    const area = b * y;
    const perimeter = b + 2 * y;
    const k = area * (area / perimeter) ** (2 / 3) / n;
    const energy = y + (q / area) ** 2 / (2 * gravity);
    const result = sectionHydraulics(rectangle, invert + y, q);
    expectRelative(result.depth, y);
    expectRelative(result.area, area);
    expectRelative(result.wettedPerimeter, perimeter);
    expectRelative(result.topWidth, b);
    expectRelative(result.conveyance, k);
    expectRelative(result.alpha, 1);
    expectRelative(result.beta, 1);
    expectRelative(result.frictionSlope, (q / k) ** 2);
    expectRelative(result.specificEnergy, energy);
    expectRelative(result.energyElevation, invert + energy);
    expectRelative(result.specificForce, b * y ** 2 / 2 + q ** 2 / (gravity * b * y));
    expectRelative(result.channel.froude, q / area / Math.sqrt(gravity * y));
  });

  it("matches the clipped trapezoid formulas with unequal side slopes", () => {
    const { baseWidth: b, invert, n } = rectangular;
    const leftSlope = 0.5;
    const rightSlope = 2;
    const y = 3;
    const sideSlope = leftSlope + rightSlope;
    const area = b * y + sideSlope * y ** 2 / 2;
    const perimeter = b + y * (Math.hypot(1, leftSlope) + Math.hypot(1, rightSlope));
    const section: Section = {
      points: [{ s: 0, z: 105 }, { s: 2.5, z: 100 }, { s: 6.5, z: 100 }, { s: 16.5, z: 105 }],
      leftBank: 0,
      rightBank: 16.5,
      roughness: [{ start: 0, end: 16.5, n }],
    };
    const result = sectionHydraulics(section, invert + y, 0);
    expectRelative(result.area, area);
    expectRelative(result.wettedPerimeter, perimeter);
    expectRelative(result.topWidth, b + y * sideSlope);
    expectRelative(result.conveyance, area * (area / perimeter) ** (2 / 3) / n);
    expectRelative(result.specificForce, b * y ** 2 / 2 + sideSlope * y ** 3 / 6);
    expect(result.frictionSlope).toBe(0);
  });

  it("retains the wetted widths of both sides of a shallow triangular section", () => {
    const y = 1e-12;
    const result = sectionHydraulics({
      points: [{ s: 0, z: 1 }, { s: 1, z: 0 }, { s: 2, z: 1 }],
      leftBank: 0,
      rightBank: 2,
      roughness: [{ start: 0, end: 2, n: 0.03 }],
    }, y, 0);
    expectRelative(result.area, y ** 2);
    expectRelative(result.topWidth, 2 * y);
    expectRelative(result.wettedPerimeter, 2 * Math.SQRT2 * y);
  });

  it("clips one sloped segment at the stage, roughness boundary and channel banks", () => {
    const result = sectionHydraulics({
      points: [{ s: 0, z: 4 }, { s: 4, z: 0 }, { s: 4, z: 4 }],
      leftBank: 2.5,
      rightBank: 3.5,
      roughness: [{ start: 0, end: 2, n: 0.06 }, { start: 2, end: 4, n: 0.03 }],
    }, 3, 0);
    expectRelative(result.zones[0].area, 0.5);
    expectRelative(result.zones[0].wettedPerimeter, Math.SQRT2);
    expectRelative(result.zones[0].topWidth, 1);
    expectRelative(result.zones[1].area, 4);
    expectRelative(result.zones[1].wettedPerimeter, 2 * Math.SQRT2 + 3);
    expectRelative(result.zones[1].topWidth, 2);
    expectRelative(result.channel.area, 2);
    expectRelative(result.channel.topWidth, 1);
    expectRelative(result.specificForce, 4.5);
  });

  it("counts a vertical face at a zone boundary once on the lower side", () => {
    const result = sectionHydraulics({
      points: [{ s: 0, z: 5 }, { s: 0, z: 2 }, { s: 2, z: 2 }, { s: 2, z: 0 },
        { s: 6, z: 0 }, { s: 6, z: 5 }],
      leftBank: 2,
      rightBank: 6,
      roughness: [{ start: 0, end: 2, n: 0.06 }, { start: 2, end: 6, n: 0.03 }],
    }, 3, 6);
    expectRelative(result.zones[0].wettedPerimeter, 1 + 2);
    expectRelative(result.zones[1].wettedPerimeter, 2 + 4 + 3);
    expectRelative(result.wettedPerimeter, 12);
  });

  it("subdivides a compound section and uses zone velocities between the banks", () => {
    const section = {
      points: [{ s: 0, z: 5 }, { s: 0, z: 2 }, { s: 2, z: 2 }, { s: 2, z: 0 },
        { s: 6, z: 0 }, { s: 6, z: 1 }, { s: 10, z: 1 }, { s: 10, z: 5 }],
      leftBank: 1,
      rightBank: 8,
      roughness: [{ start: 0, end: 2, n: 0.07 }, { start: 2, end: 6, n: 0.03 },
        { start: 6, end: 10, n: 0.05 }],
    };
    const q = 12;
    const areas = [2, 12, 8];
    const perimeters = [3, 7, 6];
    const ks = [
      2 * (2 / 3) ** (2 / 3) / 0.07,
      12 * (12 / 7) ** (2 / 3) / 0.03,
      8 * (8 / 6) ** (2 / 3) / 0.05,
    ];
    const area = 22;
    const k = ks[0] + ks[1] + ks[2];
    const flows = ks.map((zoneK) => q * zoneK / k);
    const velocities = flows.map((flow, i) => flow / areas[i]);
    const velocity = q / area;
    const correction = (power: number) =>
      areas.reduce((sum, a, i) => sum + a * velocities[i] ** power, 0) / (area * velocity ** power);
    const result = sectionHydraulics(section, 3, q);
    expectRelative(result.area, area);
    expectRelative(result.topWidth, 10);
    expectRelative(result.wettedPerimeter, 16);
    expectRelative(result.conveyance, k);
    expectRelative(result.alpha, correction(3));
    expectRelative(result.beta, correction(2));
    expectRelative(result.specificForce, correction(2) * q ** 2 / (gravity * area) + 27);
    for (let i = 0; i < ks.length; i++) {
      expectRelative(result.zones[i].area, areas[i]);
      expectRelative(result.zones[i].wettedPerimeter, perimeters[i]);
      expectRelative(result.zones[i].conveyance, ks[i]);
      expectRelative(result.zones[i].discharge, flows[i]);
    }
    const channelArea = 1 + 12 + 4;
    const channelWidth = 7;
    const channelFlow = velocities[0] + flows[1] + 4 * velocities[2];
    expectRelative(result.channel.area, channelArea);
    expectRelative(result.channel.topWidth, channelWidth);
    expectRelative(result.channel.discharge, channelFlow);
    expectRelative(result.channel.velocity, channelFlow / channelArea);
    expectRelative(result.channel.froude, channelFlow / channelArea / Math.sqrt(gravity * channelArea / channelWidth));
    expectRelative(sectionHydraulics(section, 3, 0).alpha, correction(3));
  });

  it("allows the lower endpoint stage and rejects overtopping it", () => {
    const section = rectangle;
    const unequal = { ...section, points: [...section.points.slice(0, 3), { s: 4, z: 104 }] };
    expectRelative(sectionHydraulics(unequal, 104, 1).area, 16);
    expect(() => sectionHydraulics(unequal, 104.01, 1))
      .toThrow(expect.objectContaining({ name: "RangeError", code: "SECTION_TOO_LOW" }));
  });

  it("reports dry geometry at the invert and rejects finite flow through it", () => {
    const section = rectangle;
    const dry = sectionHydraulics(section, rectangular.invert, 0);
    expect(dry).toMatchObject({
      area: 0, wettedPerimeter: 0, topWidth: 0, conveyance: 0, specificForce: 0,
      channel: { area: 0, topWidth: 0, discharge: 0, velocity: 0, froude: 0 },
    });
    expect(() => sectionHydraulics(section, rectangular.invert, 1))
      .toThrow(expect.objectContaining({ name: "RangeError", code: "SECTION_DRY_DISCHARGE" }));
  });

  it.each([
    [NaN, 0, "SECTION_STAGE"],
    [102, Infinity, "SECTION_DISCHARGE"],
  ] as const)("rejects non-finite stage or discharge", (stage, discharge, code) => {
    expect(() => sectionHydraulics(rectangle, stage, discharge))
      .toThrow(expect.objectContaining({ name: "RangeError", code }));
  });
});
