import { describe, expect, it } from 'vitest';
import { hillshade } from '../src/ui/viewer/hillshade';
describe('hillshade', () => {
  it('lights a flat plane uniformly and masks inactive cells', () => {
    const a = hillshade(new Float32Array(9), new Uint8Array([1,1,1,1,0,1,1,1,1]), 3, 3, 1, 1);
    expect(a[0]).toBeCloseTo(Math.SQRT1_2); expect(a[4]).toBeNaN(); expect(a[8]).toBeCloseTo(a[0]);
  });
  it('lights a northwest-facing plane more than a southeast-facing plane', () => {
    const z = Float32Array.from({length: 25}, (_, k) => k % 5 - Math.floor(k / 5));
    const active = new Uint8Array(25).fill(1);
    expect(hillshade(z, active, 5, 5, 1, 1)[12]).toBeGreaterThan(hillshade(z.map(v => -v), active, 5, 5, 1, 1)[12]);
  });
});
it('stretches gentle active relief to the [0.25, 0.85] display range', () => {
  const z = new Float32Array([0, .05, .1, 0, .1, .2, 0, .15, .3]);
  const shade = hillshade(z, new Uint8Array(9).fill(1), 3, 3, 1, 1);
  expect(Math.min(...shade)).toBeCloseTo(0.25);
  expect(Math.max(...shade)).toBeCloseTo(0.85);
});
