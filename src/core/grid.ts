export interface Grid {
  nx: number;
  ny: number;
  dx: number;
  dy: number;
}
export interface State {
  z: Float64Array;
  h: Float64Array;
  hu: Float64Array;
  hv: Float64Array;
}
export function createState(grid: Grid): State {
  const { nx, ny, dx, dy } = grid;
  if (
    !Number.isInteger(nx) ||
    nx <= 0 ||
    !Number.isInteger(ny) ||
    ny <= 0 ||
    !Number.isFinite(dx) ||
    dx <= 0 ||
    !Number.isFinite(dy) ||
    dy <= 0
  )
    throw new RangeError("Grid dimensions and spacing must be positive");
  const size = nx * ny;
  return {
    z: new Float64Array(size),
    h: new Float64Array(size),
    hu: new Float64Array(size),
    hv: new Float64Array(size),
  };
}
export function totalVolume(state: State, grid: Grid): number {
  return state.h.reduce((sum, depth) => sum + depth, 0) * grid.dx * grid.dy;
}
