/** One-dimensional shallow-water state: normal and transverse momentum. */
export interface FluxState {
  h: number;
  normal: number;
  transverse: number;
}
export type Flux = [number, number, number];

/** HLLC flux with wet-state local characteristic min/max bounds and single-dry rarefaction estimates (Toro, 2001). */
export function hllc(
  left: FluxState,
  right: FluxState,
  gravity: number,
  dry: number,
): Flux {
  const hl = Math.max(0, left.h),
    hr = Math.max(0, right.h);
  if (hl <= dry && hr <= dry)
    return [0, 0.25 * gravity * (hl * hl + hr * hr), 0];
  const ul = hl > dry ? left.normal / hl : 0;
  const ur = hr > dry ? right.normal / hr : 0;
  const vl = hl > dry ? left.transverse / hl : 0;
  const vr = hr > dry ? right.transverse / hr : 0;
  const cl = Math.sqrt(gravity * hl),
    cr = Math.sqrt(gravity * hr);
  let sl = Math.min(ul - cl, ur - cr),
    sr = Math.max(ul + cl, ur + cr);
  if (hl <= dry) {
    sl = ur - 2 * cr;
    sr = ur + cr;
  }
  if (hr <= dry) {
    sl = ul - cl;
    sr = ul + 2 * cl;
  }
  const ql = hl * ul,
    qr = hr * ur;
  const pl = 0.5 * gravity * hl * hl,
    pr = 0.5 * gravity * hr * hr;
  const fl: Flux = [ql, ql * ul + pl, ql * vl];
  const fr: Flux = [qr, qr * ur + pr, qr * vr];
  if (sl >= 0) return fl;
  if (sr <= 0) return fr;
  const denom = hl * (sl - ul) - hr * (sr - ur);
  const sm =
    Math.abs(denom) > 1e-15
      ? (pr - pl + ql * (sl - ul) - qr * (sr - ur)) / denom
      : 0;
  if (sm >= 0) {
    const hs = (hl * (sl - ul)) / (sl - sm);
    return [
      fl[0] + sl * (hs - hl),
      fl[1] + sl * (hs * sm - ql),
      fl[2] + sl * (hs * vl - hl * vl),
    ];
  }
  const hs = (hr * (sr - ur)) / (sr - sm);
  return [
    fr[0] + sr * (hs - hr),
    fr[1] + sr * (hs * sm - qr),
    fr[2] + sr * (hs * vr - hr * vr),
  ];
}
