import type { LonLat } from '../../results/geo';

/** Keep the newest three selected points. */
export function addPoint<T>(points: T[], point: T): T[] {
  return [...points, point].slice(-3);
}

/** Add an endpoint, restarting a completed section. */
export function addSectionPoint(points: LonLat[], point: LonLat): LonLat[] {
  return points.length >= 2 ? [point] : [...points, point];
}
