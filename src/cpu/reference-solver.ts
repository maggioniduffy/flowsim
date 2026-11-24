import type { Solver } from "../core/solver";
import type { State } from "../core/grid";

export class ReferenceSolver implements Solver {
  time = 0;
  constructor(private readonly current: State) {}
  step(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0)
      throw new RangeError("Time step must be finite and nonnegative");
    this.time += dt;
  }
  state(): State {
    return this.current;
  }
}
