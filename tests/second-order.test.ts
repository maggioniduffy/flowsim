import { describe, expect, it } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { normalizeOptions, type SolverOptions } from "../src/core/scenario";

function wave(n: number, order: 1 | 2): Float64Array {
  const grid = { nx: n, ny: 1, dx: 1 / n, dy: 1 };
  const state = createState(grid);
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) / n;
    state.h[i] = 1 + 0.1 * Math.exp(-200 * (x - 0.5) ** 2);
  }
  new ReferenceSolver(grid, state, { order }).advance(0.04);
  return state.h;
}
function difference(coarse: Float64Array, fine: Float64Array): number {
  let error = 0;
  for (let i = 0; i < coarse.length; i++)
    error += Math.abs(coarse[i] - (fine[2 * i] + fine[2 * i + 1]) / 2);
  return error / coarse.length;
}

describe("second-order CPU solver", () => {
  it("defaults to first order and rejects invalid orders", () => {
    const grid = { nx: 1, ny: 1, dx: 1, dy: 1 };
    expect(normalizeOptions(grid, createState(grid)).order).toBe(1);
    expect(normalizeOptions(grid, createState(grid), { order: 2 }).order).toBe(
      2,
    );
    expect(() =>
      normalizeOptions(grid, createState(grid), {
        order: 3,
      } as unknown as SolverOptions),
    ).toThrow();
  });
  it("improves smooth-wave self-convergence over first order", () => {
    const first = difference(wave(40, 1), wave(80, 1));
    const coarse = difference(wave(40, 2), wave(80, 2));
    const fine = difference(wave(80, 2), wave(160, 2));
    expect(coarse).toBeLessThan(first);
    expect(fine).toBeLessThan(coarse / 2.5);
  });
  it("balances a still lake over variable bed and dry cells", () => {
    const grid = { nx: 4, ny: 1, dx: 1, dy: 1 };
    const state = createState(grid);
    state.z.set([0, 0.3, 1.2, 0.5]);
    state.h.set([1, 0.7, 0, 0.5]);
    new ReferenceSolver(grid, state, { order: 2 }).advance(0.5);
    for (let i = 0; i < 4; i++) {
      expect(state.h[i]).toBeCloseTo([1, 0.7, 0, 0.5][i], 9);
      expect(state.hu[i]).toBeCloseTo(0, 9);
    }
  });
  it("conserves volume and remains nonnegative across a wet/dry front", () => {
    const grid = { nx: 30, ny: 2, dx: 1, dy: 1 };
    const state = createState(grid);
    for (let i = 0; i < state.h.length; i++)
      state.h[i] = i % grid.nx < 10 ? 1 : 0;
    const initial = totalVolume(state, grid);
    new ReferenceSolver(grid, state, { order: 2 }).advance(2);
    expect(Math.min(...state.h)).toBeGreaterThanOrEqual(0);
    expect(totalVolume(state, grid)).toBeCloseTo(initial, 9);
  });
  it("integrates forcing changes and dampens momentum with friction", () => {
    const grid = { nx: 2, ny: 1, dx: 10, dy: 10 };
    const state = createState(grid);
    state.h.fill(1);
    state.hu.fill(1);
    const solver = new ReferenceSolver(grid, state, {
      order: 2,
      manning: 0.1,
      boundaries: { left: { type: "outflow" }, right: { type: "outflow" } },
      rain: {
        series: [
          { time: 0, value: 0 },
          { time: 0.5, value: 0.1 },
        ],
      },
    });
    expect(() => solver.step(1)).toThrow();
    solver.advance(1);
    expect(state.h[0]).toBeCloseTo(1.05, 8);
    expect(state.hu[0]).toBeGreaterThan(0);
    expect(state.hu[0]).toBeLessThan(1);
  });
});

it("conserves volume through both RK stages for fast wet-dry flow", () => {
  const grid = { nx: 6, ny: 6, dx: 1, dy: 1 };
  const state = createState(grid);
  let seed = 3;
  const random = () =>
    (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < state.h.length; i++) {
    const h = random() < 0.5 ? 0 : random() ** 3;
    state.h[i] = h;
    state.hu[i] = h * (random() * 2 - 1) * 20;
    state.hv[i] = h * (random() * 2 - 1) * 20;
  }
  const volume = totalVolume(state, grid);
  const solver = new ReferenceSolver(grid, state, { order: 2 });
  solver.step(solver.stableDt());
  expect(Math.min(...state.h)).toBeGreaterThanOrEqual(0);
  expect(totalVolume(state, grid)).toBeCloseTo(volume, 10);
});
