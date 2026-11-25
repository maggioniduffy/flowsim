import { describe, expect, it } from 'vitest';
import { colour, colourGrid } from '../src/ui/viewer/colormap';
const stops: [number, number, number][] = [[0,0,0],[100,100,100],[200,200,200]];
describe('colour map', () => {
  it('interpolates and clamps stops and masks dry or invalid values', () => {
    expect(colour(0, 2, stops, -1)).toEqual([0,0,0,255]);
    expect(colour(.5, 2, stops, 0)).toEqual([50,50,50,255]);
    expect(colour(4, 2, stops, 0)).toEqual([200,200,200,255]);
    expect(colour(NaN, 2, stops, 0)[3]).toBe(0); expect(colour(0, 2, stops, 0)[3]).toBe(0);
  });
  it('places the northern grid row at the top', () => {
    expect(Array.from(colourGrid(new Float32Array([1,2]), new Uint8Array([1,1]), 1, 2, 2, stops, 0))).toEqual([200,200,200,255,100,100,100,255]);
  });
});
it('uses the four visible ramp stops for wet data', async () => {
  const { dataRamp } = await import('../src/ui/viewer/theme-colours');
  expect(dataRamp('rain', i => [i, i, i])).toEqual([[1,1,1],[2,2,2],[3,3,3],[4,4,4]]);
});
