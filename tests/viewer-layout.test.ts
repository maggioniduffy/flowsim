import { expect, it } from 'vitest';
import { clampSplit, splitFromPointer, splitFromKey } from '../src/ui/viewer/layout';

it('clamps the results fraction so the map keeps its minimum share', () => {
  expect(clampSplit(0.9, 0)).toBeCloseTo(0.65);
  expect(clampSplit(0.9, 0.2)).toBeCloseTo(0.45);
  expect(clampSplit(0.05, 0)).toBe(0.2);
  expect(clampSplit(0.4, 0)).toBe(0.4);
});
it('never returns less than the minimum even when the rail leaves little room', () => {
  expect(clampSplit(0.5, 0.6)).toBe(0.2);
});
it('derives the fraction from the pointer distance to the far edge', () => {
  expect(splitFromPointer(700, 100, 1000, 0)).toBeCloseTo(0.4);
  expect(splitFromPointer(100, 100, 1000, 0)).toBeCloseTo(0.65);
});
it('maps arrow keys to resize steps and ignores other keys', () => {
  expect(splitFromKey(0.4, 'ArrowLeft', 0)).toBeCloseTo(0.45);
  expect(splitFromKey(0.4, 'ArrowUp', 0)).toBeCloseTo(0.45);
  expect(splitFromKey(0.4, 'ArrowRight', 0)).toBeCloseTo(0.35);
  expect(splitFromKey(0.4, 'ArrowDown', 0)).toBeCloseTo(0.35);
  expect(splitFromKey(0.4, 'a', 0)).toBeUndefined();
  expect(splitFromKey(0.64, 'ArrowLeft', 0)).toBeCloseTo(0.65);
  expect(splitFromPointer(0, 0, 0, 0)).toBe(0.2);
});
