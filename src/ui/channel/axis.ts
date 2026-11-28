/** Round outward to a grid with about five intervals and steps of 1, 2 or 5 times a power of ten. */
export function niceTicks(min: number, max: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    const padding = Math.max(Math.abs(min) * 0.05, 1e-6);
    min -= padding;
    max += padding;
  }

  const span = max - min;
  const target = Number.isFinite(span) ? span / 5 : max / 5 - min / 5;
  const power = Math.floor(Math.log10(target));
  const scale = 10 ** power;
  const ratio = target / scale;
  const step = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10) * scale;
  if (!Number.isFinite(step) || step <= 0) return [min, max];
  const first = Math.floor(min / step);
  const last = Math.ceil(max / step);
  if (last <= first) return [min, max];
  const decimals = Math.max(0, -power);
  const ticks = Array.from({ length: last - first + 1 }, (_, index) => {
    const value = (first + index) * step;
    return decimals <= 100 ? Number(value.toFixed(decimals)) : value;
  });
  if (!ticks.every(Number.isFinite) || ticks[0] === ticks.at(-1)) return [min, max];
  return ticks;
}
