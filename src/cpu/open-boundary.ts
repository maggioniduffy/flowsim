import { manningAt, type Boundary, type NormalizedOptions } from "../core/scenario";
import type { FaceCell } from "./flux";

/** Ghost on the same bed, with side pointing outward. Null denotes zero
 * flux on a dry control. Derivation sin verificar. */
export function boundaryGhost(
  cell: FaceCell,
  boundary: Exclude<Boundary, { type: "inflow" }>,
  side: number,
  options: NormalizedOptions,
  index: number,
): FaceCell | null {
  if (boundary.type === "outflow") return cell;
  if (boundary.type === "wall")
    return { ...cell, normal: -cell.normal };

  if (cell.h <= options.dryThreshold) return null;
  const g = options.gravity;
  const u = side * cell.normal / cell.h;
  const c = Math.sqrt(g * cell.h);
  if (u < 0) return { ...cell, normal: -cell.normal };
  if (u >= c) return cell;

  // Preserve the outgoing invariant, even at rest. At critical flow V = c_ghost.
  const r = u + 2 * c;
  let v = r / 3;
  let h = v * v / g;
  if (boundary.type === "normalDepth") {
    const k = Math.sqrt(boundary.slope) / manningAt(options, index);
    // V(H) + 2 sqrt(gH) increases monotonically. A root below critical
    // depth would be supercritical, so retain the critical state there.
    if (k * h ** (2 / 3) < v) {
      let lo = h;
      let hi = r * r / (4 * g); // zero velocity
      for (let i = 0; i < 32; i++) {
        const mid = (lo + hi) / 2;
        if (k * mid ** (2 / 3) + 2 * Math.sqrt(g * mid) < r) lo = mid;
        else hi = mid;
      }
      h = (lo + hi) / 2;
      v = k * h ** (2 / 3);
    }
  }
  return {
    h,
    normal: side * h * v,
    transverse: h * (cell.transverse / cell.h),
    z: cell.z,
  };
}
