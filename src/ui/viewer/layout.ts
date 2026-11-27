/** Smallest share of the layout the results area may take. */
export const minSplit = 0.2;
/** Share of the layout the map always keeps. */
export const mapMinShare = 0.35;
const step = 0.05;

/** Clamp the results fraction; `reserved` is the fixed share used by other columns (e.g. the rail). */
export function clampSplit(fraction: number, reserved: number): number {
  const max = Math.max(minSplit, 1 - mapMinShare - reserved);
  return Math.max(minSplit, Math.min(max, fraction));
}

/** Results fraction for a pointer at `position` in a layout that spans `start`..`start + size` (results at the far edge). */
export function splitFromPointer(position: number, start: number, size: number, reserved: number): number {
  return size > 0 ? clampSplit((start + size - position) / size, reserved) : minSplit;
}

/** Results fraction after an arrow key, or undefined for other keys. Left/Up grow the results. */
export function splitFromKey(fraction: number, key: string, reserved: number): number | undefined {
  if (key === 'ArrowLeft' || key === 'ArrowUp') return clampSplit(fraction + step, reserved);
  if (key === 'ArrowRight' || key === 'ArrowDown') return clampSplit(fraction - step, reserved);
  return undefined;
}
