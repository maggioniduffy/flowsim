import { describe, expect, it } from 'vitest';
import { quantityMaximum, quantityValues } from '../src/ui/viewer/quantities';
import type { RunResult } from '../src/results/simulate';
import { orderByLuminance } from '../src/ui/viewer/theme-colours';
import { formatTime } from '../src/ui/viewer/timeline';
import { colour } from '../src/ui/viewer/colormap';

it('orders relief stops from dark to light in either theme', () => {
  const stops: [number, number, number][] = [[255, 255, 255], [0, 0, 0]];
  expect(orderByLuminance(stops)).toEqual([...stops].reverse());
  expect(orderByLuminance([...stops].reverse())).toEqual([...stops].reverse());
});
it('shows maximum time in minutes only for active cells at or above 1 cm, including time zero', () => {
  const frame = { h: new Float32Array(4), hu: new Float32Array(4), hv: new Float32Array(4) };
  const envelope = { maxH: new Float32Array([0.01, 0.009, 0.02, 0.02]), maxSpeed: new Float32Array(4),
    maxUnitQ: new Float32Array(4), tMaxH: new Float32Array([0, 120, 180, 120]) };
  const active = new Uint8Array([1, 1, 0, 1]);
  const values = quantityValues('timeOfMax', frame, envelope, active, 1);
  expect(values[0]).toBe(0);
  expect(colour(values[0], 2, [[0, 0, 0], [255, 255, 255]], -1)[3]).toBe(255);
  expect(Number.isNaN(values[1])).toBe(true);
  expect(Number.isNaN(values[2])).toBe(true);
  expect(values[3]).toBe(2);
  expect(quantityMaximum('timeOfMax', { envelope } as RunResult, active)).toBe(2);
});
describe('quantity values', () => {
  const frame = { h: new Float32Array([2, 0.01, 3]), hu: new Float32Array([6, 2, 1]), hv: new Float32Array([8, 0, 0]) };
  const envelope = { maxH: new Float32Array([4, 0.01, 3]), maxSpeed: new Float32Array([6, 0, 1]), maxUnitQ: new Float32Array([10, 0, 1]), tMaxH: new Float32Array(3) };
  const active = new Uint8Array([1, 1, 0]);
  it.each([['depth', 2], ['speed', 5], ['maxDepth', 4], ['maxSpeed', 6], ['maxUnitQ', 10]] as const)('%s', (key, value) => {
    const values = quantityValues(key, frame, envelope, active, 0.1);
    expect(values[0]).toBe(value);
    expect(Number.isNaN(values[1])).toBe(true);
    expect(Number.isNaN(values[2])).toBe(true);
  });
});
it('formats elapsed seconds', () => {
  expect(formatTime(65)).toBe('01:05 (65 s)');
});
