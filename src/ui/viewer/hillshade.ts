/**
 * Horn (1981) hillshade, azimuth 315°, altitude 45°, followed by a display-only linear
 * stretch over the active cells to [0.25, 0.85] (not a physical quantity).
 * Horn, B. K. P. (1981). Hill shading and the reflectance map. Proc. IEEE 69(1), 14–47.
 */
export function hillshade(z: Float32Array | Float64Array, active: Uint8Array, nx: number, ny: number, dx: number, dy: number): Float32Array {
  const out = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (!active[k]) { out[k] = NaN; continue; }
    const sample = (x: number, y: number) => {
      const n = Math.max(0, Math.min(ny - 1, y)) * nx + Math.max(0, Math.min(nx - 1, x));
      return active[n] ? z[n] : z[k];
    };
    const gx = (sample(i+1,j-1)+2*sample(i+1,j)+sample(i+1,j+1)-sample(i-1,j-1)-2*sample(i-1,j)-sample(i-1,j+1))/(8*dx);
    const gy = (sample(i-1,j+1)+2*sample(i,j+1)+sample(i+1,j+1)-sample(i-1,j-1)-2*sample(i,j-1)-sample(i+1,j-1))/(8*dy);
    out[k] = Math.max(0, (Math.SQRT1_2 + gx * 0.5 - gy * 0.5) / Math.hypot(gx, gy, 1));
  }
  let min = Infinity, max = -Infinity;
  for (const value of out) if (Number.isFinite(value)) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (max - min >= 1e-6) {
    // Map the stretched range to [0.25, 0.85] so planar slopes do not turn black or white.
    for (let i = 0; i < out.length; i++)
      if (active[i]) out[i] = 0.25 + 0.6 * (out[i] - min) / (max - min);
  }
  return out;
}
