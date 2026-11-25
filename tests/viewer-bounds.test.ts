import { expect, it } from 'vitest';
import { bitmapCorners } from '../src/ui/viewer/bounds';

it('orders grid corners as deck.gl BitmapLayer expects (BL, TL, TR, BR)', () => {
  const sw: [number, number] = [0, 0], se: [number, number] = [1, 0];
  const ne: [number, number] = [1, 1], nw: [number, number] = [0, 1];
  expect(bitmapCorners([sw, se, ne, nw])).toEqual([sw, nw, ne, se]);
});
