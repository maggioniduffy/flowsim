import { expect, it } from "vitest";
import { createState } from "../src/core/grid";
import { runCpu } from "../scenarios/run";

it("clips steps at rain changes and includes the requested end time", () => {
  const grid = { nx: 2, ny: 2, dx: 100, dy: 100 };
  const rate = 0.00001;
  const result = runCpu({ grid, state: createState(grid), options: {
    rain: { series: [{ time: 0, value: rate }, { time: 300, value: 0 }] },
  }, outputTimes: [0, 600] }, 500);
  let time = 0;
  expect(result.dts.some((dt) => { time += dt; return time === 300; }))
    .toBe(true);
  expect(result.states.map((state) => state.time)).toEqual([0, 500]);
  const expected = rate * 300 * grid.nx * grid.ny * grid.dx * grid.dy;
  expect(Math.abs(result.snapshots.at(-1)!.volume / expected - 1))
    .toBeLessThan(1e-9);
});
