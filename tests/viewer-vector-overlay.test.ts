import { expect, it, vi } from 'vitest';
import { drawVectorOverlay } from '../src/ui/viewer/vector-overlay';
it('projects and draws vector paths, markers and labels', () => {
  const ctx = { clearRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillText: vi.fn() };
  const project = vi.fn(([x, y]: [number, number]) => [x + 10, y + 20]);
  drawVectorOverlay(ctx as unknown as CanvasRenderingContext2D, 100, 100, project, {
    catchment: [[[0, 0], [1, 1]]], outlet: [2, 2], points: [[3, 3]], section: [[4, 4], [5, 5]],
    colours: { text: [1, 2, 3], water: [4, 5, 6], casing: [7, 8, 9] },
  });
  expect(project).toHaveBeenCalledWith([3, 3]);
  expect(ctx.moveTo).toHaveBeenCalledWith(10, 20);
  expect(ctx.lineTo).toHaveBeenCalledWith(11, 21);
  expect(ctx.arc).toHaveBeenCalled();
  expect(ctx.fillText).toHaveBeenCalledWith('1', 13, 23);
});
