/**
 * Visit runs of cell edges shared by wet and dry active cells. Coordinates are
 * grid corners, with the origin at the lower left, as in the result bitmap.
 */
export function wetBoundaryPaths<T>(
  values: Float32Array, active: Uint8Array, nx: number, ny: number,
  corner: (x: number, y: number) => T,
): T[][] {
  const paths: T[][] = [];
  function scan(vertical: boolean, across: number, along: number, stride: number): void {
    for (let edge = 1; edge < across; edge++) {
      let start = -1;
      for (let offset = 0; offset <= along; offset++) {
        const a = vertical ? offset * nx + edge - 1 : (edge - 1) * nx + offset;
        const b = a + stride;
        const boundary = offset < along && active[a] && active[b]
          && Number.isFinite(values[a]) !== Number.isFinite(values[b]);
        if (boundary && start === -1) start = offset;
        if (!boundary && start !== -1) {
          paths.push(vertical ? [corner(edge, start), corner(edge, offset)]
            : [corner(start, edge), corner(offset, edge)]);
          start = -1;
        }
      }
    }
  }
  scan(true, nx, ny, 1);
  scan(false, ny, nx, nx);
  return paths;
}
