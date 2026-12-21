import { describe, expect, it } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import { boundaryAt, normalizeOptions, type Boundary } from "../src/core/scenario";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { hllc } from "../src/cpu/flux";

const grid = { nx: 3, ny: 3, dx: 1, dy: 1 };
const normal = { type: "normalDepth", slope: 0.001, start: 1, end: 2 } as const;
const critical = { type: "criticalDepth", start: 1, end: 2 } as const;

for (const order of [1, 2] as const) {
  describe(`order ${order}`, () => {
    for (const edge of ["left", "right", "bottom", "top"] as const) {
      for (const boundary of [normal, critical, { type: "wall" }, { type: "outflow" }] as const) {
        it(`${edge} ${boundary.type} from rest`, () => {
          const state = createState(grid);
          state.h.fill(0.1);
          const solver = new ReferenceSolver(grid, state, {
            order, manning: 0.035, boundaries: { [edge]: boundary },
          });
          solver.advance(30);
          expect(Math.min(...state.h)).toBeGreaterThanOrEqual(0);
          if ("start" in boundary) {
            expect(Math.max(...state.h)).toBeLessThan(0.08);
          } else {
            expect([...state.h]).toEqual(Array(9).fill(0.1));
            expect(Math.max(...state.hu.map(Math.abs), ...state.hv.map(Math.abs))).toBe(0);
          }
        });
      }
    }

    it("balances storage against the integrated critical face flux", () => {
      const cell = { nx: 1, ny: 1, dx: 2, dy: 3 };
      const state = createState(cell);
      state.h[0] = 0.1;
      const solver = new ReferenceSolver(cell, state, {
        order, boundaries: { right: { ...critical, start: 0, end: 1 } },
      });
      const g = 9.81, dt = 0.1;
      const flux = (h: number, q: number) => {
        const v = (q / h + 2 * Math.sqrt(g * h)) / 3;
        return hllc({ h, normal: q, transverse: 0 },
          { h: v ** 2 / g, normal: v ** 3 / g, transverse: 0 }, g, 1e-6);
      };
      const [mass, momentum] = flux(0.1, 0);
      const stageH = 0.1 - dt * mass / cell.dx;
      const stageQ = dt * (0.5 * g * 0.1 ** 2 - momentum) / cell.dx;
      const rate = order === 1 ? mass : (mass + flux(stageH, stageQ)[0]) / 2;
      expect(solver.stableDt()).toBeLessThanOrEqual(0.5 * cell.dx / (4 * Math.sqrt(g * 0.1) / 3) + 1e-12);
      const initial = totalVolume(state, cell);
      solver.step(dt);
      expect(initial - totalVolume(state, cell)).toBeCloseTo(dt * cell.dy * rate, 9);
    });

    it("retains prescribed inflow on a segment", () => {
      const state = createState(grid);
      new ReferenceSolver(grid, state, { order, boundaries: {
        left: { type: "inflow", start: 1, end: 2, hydrograph: [{ time: 0, value: 0.1 }] },
      } }).advance(1);
      expect(totalVolume(state, grid)).toBeCloseTo(0.1, 9);
    });
  });
}

function options(right: Boundary, manning: number | Float64Array = 0.035) {
  return normalizeOptions(grid, createState(grid), { boundaries: { right }, manning });
}

for (const boundary of [normal, critical]) {
  it(`limits ${boundary.type} to the half-open segment`, () => {
    const opts = options(boundary);
    expect([0, 1, 2].map(i => boundaryAt(opts, "right", i).type))
      .toEqual(["wall", boundary.type, "wall"]);
    for (const [start, end] of [[-1, 1], [1, 1], [0.5, 2], [0, 4], [0, 1.5]])
      expect(() => options({ ...boundary, start, end })).toThrow(/right.*segment/);
  });
}
it("requires finite positive slope and positive local roughness", () => {
  for (const slope of [0, -1, NaN, Infinity])
    expect(() => options({ ...normal, slope })).toThrow(/right.*slope/);
  expect(() => options(normal, 0)).toThrow(/right.*[Mm]anning/);
  const field = new Float64Array(9).fill(0.035);
  field[5] = 0;
  expect(() => options(normal, field)).toThrow(/right.*[Mm]anning/);
  field.fill(0);
  field[5] = 0.035;
  expect(() => options(normal, field)).not.toThrow();
});

for (const order of [1, 2] as const) {
  it(`order ${order} reflects reverse flow, extrapolates fast flow and caps steep slopes`, () => {
    function step(right: Boundary, velocity: number) {
      const state = createState(grid);
      state.h.fill(0.1);
      state.hu.fill(0.1 * velocity);
      state.hv.fill(0.01);
      new ReferenceSolver(grid, state, {
        order, manning: 0.035, boundaries: { right },
      }).step(0.01);
      return state;
    }
    const edge = { ...normal, start: 0, end: grid.ny };
    const free = { ...critical, start: 0, end: grid.ny };
    for (const right of [edge, free]) {
      expect(step(right, -0.3)).toEqual(step({ type: "wall" }, -0.3));
      expect(step(right, 2)).toEqual(step({ type: "outflow" }, 2));
    }
    expect(step({ ...edge, slope: 1 }, 0)).toEqual(step(free, 0));
  });
}

it("limits zero-gradient outflow to a valid pair of segment endpoints", () => {
  const right = { type: "outflow", start: 1, end: 2 } as const;
  for (const segment of [
    { start: 1 }, { end: 2 }, { start: -1, end: 1 }, { start: 1, end: 1 },
    { start: 0.5, end: 2 }, { start: 1, end: 2.5 }, { start: 1, end: 4 },
  ]) {
    expect(() => options({ type: "outflow", ...segment })).toThrow(/right outflow segment/);
  }
  for (const order of [1, 2] as const) {
    const state = createState(grid);
    state.h.fill(0.1);
    state.hu.fill(0.02);
    const initial = totalVolume(state, grid);
    new ReferenceSolver(grid, state, { order, boundaries: { right } }).step(0.01);
    expect(initial - totalVolume(state, grid)).toBeCloseTo(0.0002, 9);
  }
});

it("bounds a near-dry critical outlet by the HLLC dry-neighbour speed", () => {
  const state = createState(grid);
  const depth = 1.5e-6, dryThreshold = 1e-6, gravity = 9.81, cfl = 0.5;
  state.h[5] = depth;
  // At rest the critical ghost has depth 4h/9, below the dry cutoff.
  const solver = new ReferenceSolver(grid, state, {
    boundaries: { right: critical }, gravity, dryThreshold, cfl,
  });
  const drySpeed = 2 * Math.sqrt(gravity * depth);
  expect(solver.stableDt()).toBeLessThanOrEqual(cfl * grid.dx / drySpeed);
});
