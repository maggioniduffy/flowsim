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
