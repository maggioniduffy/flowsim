import { boundaryGhost } from "./open-boundary";
import type { Solver } from "../core/solver";
import type { Grid, State } from "../core/grid";
import {
  adaptiveDt,
  boundaryAt,
  clipToForcing,
  normalizeOptions,
  manningAt,
  valueAt,
  type SolverOptions,
} from "../core/scenario";
import { hydrostaticFlux, inletFlux, type Flux, type FaceCell } from "./flux";
import { secondOrderStep } from "./second-order";

type Cell = FaceCell;

export class ReferenceSolver implements Solver {
  time = 0;
  private readonly options;
  constructor(
    private readonly grid: Grid,
    private readonly current: State,
    options: SolverOptions = {},
  ) {
    this.options = normalizeOptions(grid, current, options);
  }
  state(): State {
    return this.current;
  }

  stableDt(maxDt = Infinity): number {
    if (!(maxDt > 0)) throw new RangeError("maxDt must be positive");
    const { gravity: g, dryThreshold: dry } = this.options;
    let maxSpeed = 0;
    for (let i = 0; i < this.current.h.length; i++) {
      const h = this.current.h[i];
      const velocity =
        h > dry
          ? Math.max(
              Math.abs(this.current.hu[i] / h),
              Math.abs(this.current.hv[i] / h),
            )
          : 0;
      maxSpeed = Math.max(maxSpeed, velocity + Math.sqrt(g * Math.max(0, h)));
    }
    return adaptiveDt(this.grid, this.options, this.time, maxSpeed, maxDt);
  }

  advance(duration: number): void {
    if (!Number.isFinite(duration) || duration < 0)
      throw new RangeError("Duration must be finite and nonnegative");
    const end = this.time + duration;
    if (!Number.isFinite(end)) throw new RangeError("End time must be finite");
    if (duration > 0 && end === this.time)
      throw new RangeError("Duration is too small to advance time");
    while (this.time < end) {
      const dt = clipToForcing(
        this.options,
        this.time,
        this.stableDt(end - this.time),
      );
      if (!(dt > 0) || this.time + dt === this.time)
        throw new Error("Time step did not advance");
      this.step(dt);
    }
  }

  step(dt: number): void {
    if (!Number.isFinite(dt) || dt < 0)
      throw new RangeError("Time step must be finite and nonnegative");
    if (dt === 0) return;
    if (clipToForcing(this.options, this.time, dt) < dt)
      throw new RangeError(
        "Step crosses a forcing change; use advance or split the step",
      );
    if (this.options.order === 2) {
      secondOrderStep(this.grid, this.current, this.options, this.time, dt);
      this.time += dt;
      return;
    }
    const { nx, ny, dx, dy } = this.grid;
    const { gravity: g, dryThreshold: dry } = this.options;
    const { h, hu, hv, z } = this.current;
    const dh = new Float64Array(h.length),
      dhu = new Float64Array(h.length),
      dhv = new Float64Array(h.length);
    const cell = (i: number, axis: "x" | "y"): Cell => ({
      h: h[i],
      normal: axis === "x" ? hu[i] : hv[i],
      transverse: axis === "x" ? hv[i] : hu[i],
      z: z[i],
    });
    const add = (
      index: number,
      axis: "x" | "y",
      flux: Flux,
      factor: number,
      correction: number,
    ): void => {
      if (index < 0) return;
      dh[index] += factor * flux[0];
      if (axis === "x") {
        dhu[index] += factor * (flux[1] + correction);
        dhv[index] += factor * flux[2];
      } else {
        dhv[index] += factor * (flux[1] + correction);
        dhu[index] += factor * flux[2];
      }
    };
    const face = (
      li: number,
      ri: number,
      axis: "x" | "y",
      edge: "left" | "right" | "bottom" | "top" | null,
      position: number,
    ): void => {
      const inside = li < 0 ? ri : li;
      const boundary = edge ? boundaryAt(this.options, edge, position) : null;
      const spacing = axis === "x" ? dx : dy;
      if (boundary?.type === "inflow") {
        const interior = cell(inside, axis);
        const width = axis === "x" ? dy : dx;
        const q =
          valueAt(boundary.hydrograph, this.time) /
          ((boundary.end - boundary.start) * width);
        const flux = inletFlux(q, interior.h, li < 0, g, dry);
        add(inside, axis, flux, li < 0 ? dt / spacing : -dt / spacing, 0);
        return;
      }
      const interior = edge ? cell(inside, axis) : null;
      const ghost = interior && boundary
        ? boundaryGhost(interior, boundary, li < 0 ? -1 : 1, this.options, inside)
        : null;
      if (edge && !ghost) return; // Dry controlled face.
      const left = li < 0 ? ghost! : cell(li, axis);
      const right = ri < 0 ? ghost! : cell(ri, axis);
      const { flux, leftCorrection, rightCorrection } = hydrostaticFlux(
        left,
        right,
        g,
        dry,
      );
      add(li, axis, flux, -dt / spacing, leftCorrection);
      add(ri, axis, flux, dt / spacing, rightCorrection);
    };
    for (let y = 0; y < ny; y++)
      for (let x = 0; x <= nx; x++)
        face(
          x === 0 ? -1 : y * nx + x - 1,
          x === nx ? -1 : y * nx + x,
          "x",
          x === 0 ? "left" : x === nx ? "right" : null,
          y,
        );
    for (let y = 0; y <= ny; y++)
      for (let x = 0; x < nx; x++)
        face(
          y === 0 ? -1 : (y - 1) * nx + x,
          y === ny ? -1 : y * nx + x,
          "y",
          y === 0 ? "bottom" : y === ny ? "top" : null,
          x,
        );
    const rain = this.options.rain
      ? valueAt(this.options.rain.series, this.time)
      : 0;
    for (let i = 0; i < h.length; i++) {
      h[i] = Math.max(
        0,
        h[i] + dh[i] + dt * rain * (this.options.rain?.factors?.[i] ?? 1),
      );
      hu[i] += dhu[i];
      hv[i] += dhv[i];
      if (h[i] <= dry) {
        hu[i] = 0;
        hv[i] = 0;
        continue;
      }
      const speed = Math.hypot(hu[i], hv[i]) / h[i];
      const n = manningAt(this.options, i);
      const divisor =
        1 +
        (dt * g * n * n * speed) /
          Math.pow(h[i], 4 / 3);
      hu[i] /= divisor;
      hv[i] /= divisor;
    }
    this.time += dt;
  }
}
