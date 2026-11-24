export function axpy(
  a: number,
  x: Float64Array,
  y: Float64Array,
): Float64Array {
  if (x.length !== y.length) throw new RangeError("Input lengths must match");
  return Float64Array.from(x, (value, index) => a * value + y[index]);
}
