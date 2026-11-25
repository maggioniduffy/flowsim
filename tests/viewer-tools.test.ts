import { expect, it } from 'vitest';
import { addPoint, addSectionPoint } from '../src/ui/viewer/tools';

it('keeps the three newest points', () => {
  expect([1, 2, 3, 4].reduce((points, value) => addPoint(points, value), [] as number[]))
    .toEqual([2, 3, 4]);
});
it('sets section endpoints and restarts on the third click', () => {
  expect(addSectionPoint(addSectionPoint(addSectionPoint([], [1, 2]), [3, 4]), [5, 6]))
    .toEqual([[5, 6]]);
});
