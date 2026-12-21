import { boundaryGhost } from "./open-boundary";
import type { Grid, State } from "../core/grid";
import {
  boundaryAt, manningAt, valueAt, type NormalizedOptions,
} from "../core/scenario";
import { hydrostaticFlux, inletFlux, type Flux, type FaceCell } from "./flux";

type Axis = "x" | "y";
type Cell = FaceCell;
const minmod = (a: number, b: number): number =>
  a * b <= 0 ? 0 : Math.sign(a) * Math.min(Math.abs(a), Math.abs(b));

/** MUSCL reconstruction and SSP-RK2, with exact Strang-split Manning drag. */
export function secondOrderStep(
  grid: Grid,
  state: State,
  options: NormalizedOptions,
  time: number,
  dt: number,
): void {
  const { nx, ny, dx, dy } = grid;
  const { gravity: g, dryThreshold: dry } = options;
  const friction = (s: State, duration: number): void => {
    for (let i = 0; i < s.h.length; i++) {
      const h = s.h[i];
      if (h <= dry) {
        s.hu[i] = 0;
        s.hv[i] = 0;
        continue;
      }
      const speed = Math.hypot(s.hu[i], s.hv[i]) / h;
      const manning = manningAt(options, i);
      const divisor =
        1 + (duration * g * manning * manning * speed) / h ** (4 / 3);
      s.hu[i] /= divisor;
      s.hv[i] /= divisor;
    }
  };
  const euler = (s: State): State => {
    const h = s.h,
      hu = s.hu,
      hv = s.hv,
      z = s.z;
    const dh = new Float64Array(h.length),
      dhu = new Float64Array(h.length),
      dhv = new Float64Array(h.length);
    const component = (i: number, field: "h" | "eta" | "u" | "v"): number => {
      if (field === "h") return h[i];
      if (field === "eta") return h[i] + z[i];
      return h[i] > dry ? (field === "u" ? hu[i] : hv[i]) / h[i] : 0;
    };
    const slope = (
      i: number,
      axis: Axis,
      field: "h" | "eta" | "u" | "v",
    ): number => {
      const x = i % nx,
        y = Math.floor(i / nx);
      if (
        (axis === "x" && (x === 0 || x === nx - 1)) ||
        (axis === "y" && (y === 0 || y === ny - 1))
      )
        return 0;
      const stride = axis === "x" ? 1 : nx;
      if (field === "eta") {
        return minmod(
          h[i] - h[i - stride] + (z[i] - z[i - stride]),
          h[i + stride] - h[i] + (z[i + stride] - z[i]),
        );
      }
      const center = component(i, field);
      return minmod(
        center - component(i - stride, field),
        component(i + stride, field) - center,
      );
    };
    const cell = (i: number, axis: Axis, side: number): Cell => {
      const depth = Math.max(0, h[i] + 0.5 * side * slope(i, axis, "h"));
      const faceBed =
        z[i] + 0.5 * side * (slope(i, axis, "eta") - slope(i, axis, "h"));
      const u = component(i, "u") + 0.5 * side * slope(i, axis, "u");
      const v = component(i, "v") + 0.5 * side * slope(i, axis, "v");
      return {
        h: depth,
        z: faceBed,
        normal: depth * (axis === "x" ? u : v),
        transverse: depth * (axis === "x" ? v : u),
      };
    };
    const add = (
      i: number,
      axis: Axis,
      f: Flux,
      factor: number,
      correction: number,
    ): void => {
      if (i < 0) return;
      dh[i] += factor * f[0];
      if (axis === "x") {
        dhu[i] += factor * (f[1] + correction);
        dhv[i] += factor * f[2];
      } else {
        dhv[i] += factor * (f[1] + correction);
        dhu[i] += factor * f[2];
      }
    };
    const faces: {
      li: number;
      ri: number;
      axis: Axis;
      spacing: number;
      flux: Flux;
      leftCorrection: number;
      rightCorrection: number;
    }[] = [];
    const face = (
      li: number,
      ri: number,
      axis: Axis,
      edge: "left" | "right" | "bottom" | "top" | null,
      position: number,
    ): void => {
      const inside = li < 0 ? ri : li;
      const boundary = edge ? boundaryAt(options, edge, position) : null;
      const spacing = axis === "x" ? dx : dy;
      if (boundary?.type === "inflow") {
        const interior = cell(inside, axis, li < 0 ? -1 : 1);
        const width = axis === "x" ? dy : dx;
        const q =
          valueAt(boundary.hydrograph, time) /
          ((boundary.end - boundary.start) * width);
        add(
          inside,
          axis,
          inletFlux(q, interior.h, li < 0, g, dry),
          li < 0 ? dt / spacing : -dt / spacing,
          0,
        );
        return;
      }
      const interior = edge ? cell(inside, axis, li < 0 ? -1 : 1) : null;
      const ghost = interior && boundary
        ? boundaryGhost(interior, boundary, li < 0 ? -1 : 1, options, inside)
        : null;
      if (edge && !ghost) return; // Dry controlled face.
      const left = li < 0 ? ghost! : cell(li, axis, 1);
      const right = ri < 0 ? ghost! : cell(ri, axis, -1);
      const { flux, leftCorrection, rightCorrection } = hydrostaticFlux(
        left,
        right,
        g,
        dry,
      );
      faces.push({
        li,
        ri,
        axis,
        spacing,
        flux,
        leftCorrection,
        rightCorrection,
      });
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
    // Limit each donor's total outgoing mass to its available depth. A shared
    // face factor maintains conservation, even at an initially dry front.
    const outgoing = new Float64Array(h.length);
    for (const f of faces) {
      const donor = f.flux[0] > 0 ? f.li : f.flux[0] < 0 ? f.ri : -1;
      if (donor >= 0) outgoing[donor] += Math.abs(f.flux[0]) / f.spacing;
    }
    for (const f of faces) {
      const donor = f.flux[0] > 0 ? f.li : f.flux[0] < 0 ? f.ri : -1;
      const scale =
        donor >= 0 && outgoing[donor] > 0
          ? Math.min(1, h[donor] / (dt * outgoing[donor]))
          : 1;
      const flux: Flux = [
        f.flux[0] * scale,
        f.flux[1] * scale,
        f.flux[2] * scale,
      ];
      add(f.li, f.axis, flux, -dt / f.spacing, f.leftCorrection);
      add(f.ri, f.axis, flux, dt / f.spacing, f.rightCorrection);
    }
    const rain = options.rain ? valueAt(options.rain.series, time) : 0;
    const out: State = {
      z,
      h: new Float64Array(h.length),
      hu: new Float64Array(h.length),
      hv: new Float64Array(h.length),
    };
    for (let i = 0; i < h.length; i++) {
      dhu[i] -=
        (dt * g * h[i] * (slope(i, "x", "eta") - slope(i, "x", "h"))) / dx;
      dhv[i] -=
        (dt * g * h[i] * (slope(i, "y", "eta") - slope(i, "y", "h"))) / dy;
      out.h[i] = Math.max(
        0,
        h[i] + dh[i] + dt * rain * (options.rain?.factors?.[i] ?? 1),
      );
      out.hu[i] = hu[i] + dhu[i];
      out.hv[i] = hv[i] + dhv[i];
      if (out.h[i] <= dry) {
        out.hu[i] = 0;
        out.hv[i] = 0;
      }
    }
    return out;
  };
  friction(state, dt / 2);
  const first = euler(state);
  const second = euler(first);
  for (let i = 0; i < state.h.length; i++) {
    state.h[i] = 0.5 * (state.h[i] + second.h[i]);
    state.hu[i] = 0.5 * (state.hu[i] + second.hu[i]);
    state.hv[i] = 0.5 * (state.hv[i] + second.hv[i]);
  }
  friction(state, dt / 2);
}
