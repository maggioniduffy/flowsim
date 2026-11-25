import type { LonLat } from '../../results/geo';

/** deck.gl BitmapLayer four-corner bounds. */
export type BitmapCorners = [LonLat, LonLat, LonLat, LonLat];

/**
 * Reorder grid corners [SW, SE, NE, NW] (as returned by `gridCorners`) into the
 * BitmapLayer sequence [[left, bottom], [left, top], [right, top], [right, bottom]],
 * i.e. [SW, NW, NE, SE].
 */
export function bitmapCorners(corners: LonLat[]): BitmapCorners {
  const [sw, se, ne, nw] = corners;
  return [sw, nw, ne, se];
}
