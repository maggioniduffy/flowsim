import { expect, it } from 'vitest';
import { wetBoundaryPaths } from '../src/ui/viewer/wet-boundary';

it('surrounds a single displayed cell with separate wet/dry edges and skips inactive terrain', () => {
  const values = Float32Array.of(NaN, NaN, NaN, NaN, 0.01, NaN, NaN, NaN, NaN);
  const active = Uint8Array.of(1, 1, 1, 0, 1, 1, 1, 1, 1);
  expect(wetBoundaryPaths(values, active, 3, 3, (x, y) => [x, y])).toEqual([
    [[2, 1], [2, 2]],
    [[1, 1], [2, 1]],
    [[1, 2], [2, 2]],
  ]);
});
