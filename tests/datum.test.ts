import { expect, test } from "vitest";
import { createState } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";

for (const order of [1, 2] as const) {
  test(`CPU flow is invariant under a synthetic datum shift, order ${order}`, () => {
    const grid = { nx: 16, ny: 8, dx: 1, dy: 1 };
    const run = (datum: number) => {
      const initial = createState(grid);
      for (let i = 0; i < initial.h.length; i++) {
        const x = i % grid.nx;
        // Synthetic elevation offset and slope, not site data (sin verificar).
        initial.z[i] = datum + 0.03 * x;
        initial.h[i] = (x < 8 ? 2 : 1) - 0.03 * x;
      }
      const solver = new ReferenceSolver(grid, initial, { order });
      for (let i = 0; i < 100; i++) solver.step(0.025);
      return solver.state();
    };
    const base = run(0), shifted = run(1000);
    for (const field of ["h", "hu", "hv"] as const) {
      const error = Math.max(...base[field].map((v, i) => Math.abs(v - shifted[field][i])));
      console.log(`CPU datum order ${order} ${field}: ${error}`);
      expect(error).toBeLessThanOrEqual(1e-9);
    }
  });
}
