import { describe, expect, it } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { hllc } from "../src/cpu/flux";

describe("first-order CPU solver", () => {
  it("has the physical flux for identical states and reflects symmetrically", () => {
    const a = { h: 2, normal: 3, transverse: 1 };
    const f = hllc(a, a, 9.81, 1e-6);
    expect(f[0]).toBeCloseTo(3);
    expect(f[1]).toBeCloseTo(3 * 1.5 + 9.81 * 2);
    expect(f[2]).toBeCloseTo(1.5);
    const b = { h: 1, normal: -0.5, transverse: 0.3 };
    const forward = hllc(a, b, 9.81, 1e-6);
    const reverse = hllc(
      { ...b, normal: -b.normal },
      { ...a, normal: -a.normal },
      9.81,
      1e-6,
    );
    expect(forward[0]).toBeCloseTo(-reverse[0]);
    expect(forward[1]).toBeCloseTo(reverse[1]);
    expect(forward[2]).toBeCloseTo(-reverse[2]);
  });
  it("preserves a still lake over bed steps including dry cells", () => {
    const grid = { nx: 4, ny: 1, dx: 1, dy: 1 };
    const state = createState(grid);
    state.z.set([0, 0.3, 1.2, 0.5]);
    state.h.set([1, 0.7, 0, 0.5]);
    const solver = new ReferenceSolver(grid, state);
    solver.advance(1);
    for (let i = 0; i < 4; i++) {
      expect(state.h[i]).toBeCloseTo([1, 0.7, 0, 0.5][i], 10);
      expect(state.hu[i]).toBeCloseTo(0, 10);
    }
  });
  it("keeps a dam break nonnegative and conserves closed-domain mass", () => {
    const grid = { nx: 30, ny: 3, dx: 1, dy: 1 };
    const state = createState(grid);
    for (let i = 0; i < state.h.length; i++)
      state.h[i] = i % grid.nx < 10 ? 1 : 0;
    const initial = totalVolume(state, grid);
    new ReferenceSolver(grid, state).advance(2);
    expect(Math.min(...state.h)).toBeGreaterThanOrEqual(0);
    expect(totalVolume(state, grid)).toBeCloseTo(initial, 9);
  });
  it("integrates forcing breakpoints and exact inlet volume", () => {
    const grid = { nx: 2, ny: 2, dx: 2, dy: 3 };
    const state = createState(grid);
    const solver = new ReferenceSolver(grid, state, {
      rain: {
        series: [
          { time: 0, value: 0.1 },
          { time: 0.5, value: 0.2 },
        ],
      },
      boundaries: {
        left: {
          type: "inflow",
          start: 0,
          end: 2,
          hydrograph: [
            { time: 0, value: 2 },
            { time: 0.5, value: 4 },
          ],
        },
      },
    });
    solver.advance(1);
    expect(totalVolume(state, grid)).toBeCloseTo(3 + 0.15 * 24, 9);
  });
  it("applies Manning drag without changing depth", () => {
    const grid = { nx: 1, ny: 1, dx: 10, dy: 10 };
    const state = createState(grid);
    state.h[0] = 1;
    state.hu[0] = 1;
    const solver = new ReferenceSolver(grid, state, {
      manning: 0.1,
      boundaries: { left: { type: "outflow" }, right: { type: "outflow" } },
    });
    solver.step(0.1);
    expect(state.h[0]).toBeCloseTo(1);
    expect(state.hu[0]).toBeGreaterThan(0);
    expect(state.hu[0]).toBeLessThan(1);
  });
  it("limits initially dry forcing and propagates inflow beyond the inlet", () => {
    const grid = { nx: 4, ny: 1, dx: 1, dy: 1 };
    const state = createState(grid);
    const solver = new ReferenceSolver(grid, state, {
      boundaries: {
        left: {
          type: "inflow",
          start: 0,
          end: 1,
          hydrograph: [{ time: 0, value: 1 }],
        },
      },
    });
    expect(solver.stableDt(10)).toBeLessThan(10);
    solver.advance(1);
    expect(state.h[1]).toBeGreaterThan(0);
    expect(totalVolume(state, grid)).toBeCloseTo(1, 9);
    const rain = new ReferenceSolver(grid, createState(grid), {
      rain: { series: [{ time: 0, value: 1 }] },
    });
    expect(rain.stableDt(10)).toBeLessThan(10);
  });
  it("preserves hydrostatic pressure at subthreshold wet cells", () => {
    const grid = { nx: 2, ny: 1, dx: 1, dy: 1 };
    const state = createState(grid);
    state.z.set([0, 0.095]);
    state.h.set([0.1, 0.005]);
    new ReferenceSolver(grid, state, { dryThreshold: 0.01 }).advance(0.1);
    expect(state.hu[0]).toBeCloseTo(0, 12);
    expect(state.h[0]).toBeCloseTo(0.1, 12);
  });
  it("rejects fixed steps crossing forcing changes", () => {
    const grid = { nx: 1, ny: 1, dx: 1, dy: 1 };
    const solver = new ReferenceSolver(grid, createState(grid), {
      rain: {
        series: [
          { time: 0, value: 0 },
          { time: 0.5, value: 1 },
        ],
      },
    });
    expect(() => solver.step(1)).toThrow();
    expect(solver.time).toBe(0);
    solver.advance(1);
    expect(solver.state().h[0]).toBeCloseTo(0.5);
  });
});
