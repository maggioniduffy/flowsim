export type RGB = [number, number, number];
export function colour(value: number, max: number, stops: RGB[], dry: number): [number, number, number, number] {
  if (!Number.isFinite(value) || value <= dry) return [0, 0, 0, 0];
  const pos = Math.max(0, Math.min(1, max > 0 ? value / max : 0)) * (stops.length - 1);
  const lo = Math.floor(pos), hi = Math.min(lo + 1, stops.length - 1), f = pos - lo;
  return [0, 1, 2].map(i => Math.round(stops[lo][i] * (1 - f) + stops[hi][i] * f)).concat(255) as [number, number, number, number];
}
export function colourGrid(values: Float32Array, active: Uint8Array, nx: number, ny: number, max: number, stops: RGB[], dry: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(nx * ny * 4);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (active[k]) pixels.set(colour(values[k], max, stops, dry), ((ny - 1 - j) * nx + i) * 4);
  }
  return pixels;
}
