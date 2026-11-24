import type { State } from "./grid";

export interface Solver {
  step(dt: number): void;
  state(): State;
  readonly time: number;
}
