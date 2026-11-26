import { expect, it } from 'vitest';
import { cornersToClip, packDepthUniforms } from '../src/ui/viewer/gpu-depth-overlay';

it('projects the four bitmap corners into clip coordinates', () => {
  expect(Array.from(cornersToClip([[0, 0], [0, 10], [20, 10], [20, 0]], p => p, 20, 10)))
    .toEqual([-1, 1, -1, -1, 1, -1, 1, 1]);
});

it('packs grid parameters and normalized ramp stops', () => {
  const raw = packDepthUniforms(2, 3, 4, 0.5, [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]);
  expect(Array.from(new Uint32Array(raw, 0, 2))).toEqual([2, 3]);
  expect(Array.from(new Float32Array(raw, 8, 2))).toEqual([4, 0.5]);
  expect(Array.from(new Float32Array(raw, 16, 4))).toEqual([1, 0, 0, 1]);
});
