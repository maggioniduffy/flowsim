import type { Solver } from "../core/solver";
import type { Grid, State } from "../core/grid";
import {
  adaptiveDt,
  boundaryAt,
  clipToForcing,
  normalizeOptions,
  valueAt,
  type SolverOptions,
} from "../core/scenario";
import { hllc, type Flux, type FluxState } from "./flux";

interface Cell extends FluxState {
  z: number;
}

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
      const interior = cell(inside, axis);
      const boundary = edge ? boundaryAt(this.options, edge, position) : null;
      const spacing = axis === "x" ? dx : dy;
      if (boundary?.type === "inflow") {
        const width = axis === "x" ? dy : dx;
        const q =
          valueAt(boundary.hydrograph, this.time) /
          ((boundary.end - boundary.start) * width);
        const signedQ = li < 0 ? q : -q;
        const inletDepth = Math.max(interior.h, Math.cbrt((q * q) / g), dry);
        const flux: Flux = [
          signedQ,
          (q * q) / inletDepth + 0.5 * g * interior.h * interior.h,
          0,
        ];
        add(inside, axis, flux, li < 0 ? dt / spacing : -dt / spacing, 0);
        return;
      }
      const ghost = {
        ...interior,
        normal: boundary?.type === "wall" ? -interior.normal : interior.normal,
      };
      const left = li < 0 ? ghost : cell(li, axis),
        right = ri < 0 ? ghost : cell(ri, axis);
      const bed = Math.max(left.z, right.z);
      const hl = Math.max(0, left.h - (bed - left.z)),
        hr = Math.max(0, right.h - (bed - right.z));
      const reconstruct = (c: Cell, depth: number): FluxState => ({
        h: depth,
        normal: c.h > dry ? (c.normal * depth) / c.h : 0,
        transverse: c.h > dry ? (c.transverse * depth) / c.h : 0,
      });
      const flux = hllc(reconstruct(left, hl), reconstruct(right, hr), g, dry);
      add(li, axis, flux, -dt / spacing, 0.5 * g * (left.h * left.h - hl * hl));
      add(
        ri,
        axis,
        flux,
        dt / spacing,
        0.5 * g * (right.h * right.h - hr * hr),
      );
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
      const divisor =
        1 +
        (dt * g * this.options.manning * this.options.manning * speed) /
          Math.pow(h[i], 4 / 3);
      hu[i] /= divisor;
      hv[i] /= divisor;
    }
    this.time += dt;
  }
}
