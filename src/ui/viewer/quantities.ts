import type { Frame, RunResult } from '../../results/simulate';

export type Quantity = 'depth' | 'speed' | 'maxDepth' | 'maxSpeed' | 'maxUnitQ' | 'timeOfMax';
export const quantities: Quantity[] = ['depth', 'speed', 'maxDepth', 'maxSpeed', 'maxUnitQ', 'timeOfMax'];
// Display choice from plan/04-viewer.md L16, not a physical constant.
export const TIME_OF_MAX_MIN_DEPTH = 0.01;
const storedMinDepth = Math.fround(TIME_OF_MAX_MIN_DEPTH);

/** Extract a display field, masking inactive and dry cells. */
export function quantityValues(
  quantity: Quantity, frame: Frame, envelope: RunResult['envelope'],
  active: Uint8Array, dry: number,
): Float32Array {
  const values = new Float32Array(active.length);
  for (let i = 0; i < values.length; i++) {
    const h = quantity === 'maxDepth' ? envelope.maxH[i] : frame.h[i];
    let value: number;
    switch (quantity) {
      case 'depth': value = frame.h[i]; break;
      case 'speed': value = Math.hypot(frame.hu[i], frame.hv[i]) / frame.h[i]; break;
      case 'maxDepth': value = envelope.maxH[i]; break;
      case 'maxSpeed': value = envelope.maxSpeed[i]; break;
      case 'maxUnitQ': value = envelope.maxUnitQ[i]; break;
      case 'timeOfMax': value = envelope.tMaxH[i] / 60; break;
    }
    const wet = quantity === 'timeOfMax' ? envelope.maxH[i] >= storedMinDepth
      : quantity.startsWith('max') ? envelope.maxH[i] > dry : h > dry;
    values[i] = active[i] && wet && Number.isFinite(value) && (quantity === 'timeOfMax' ? value >= 0 : value > 0) ? value : NaN;
  }
  return values;
}

/** Find a stable scale in the corresponding envelope over active cells. */
export function quantityMaximum(quantity: Quantity, result: RunResult, active: Uint8Array): number {
  // Time scale is the maximum among the displayed cells, in minutes.
  if (quantity === 'timeOfMax') {
    let max = 0;
    for (let i = 0; i < active.length; i++) {
      const time = result.envelope.tMaxH[i];
      if (active[i] && result.envelope.maxH[i] >= storedMinDepth && Number.isFinite(time)) max = Math.max(max, time / 60);
    }
    return max;
  }
  const field = quantity === 'depth' || quantity === 'maxDepth' ? result.envelope.maxH
    : quantity === 'speed' || quantity === 'maxSpeed' ? result.envelope.maxSpeed
      : result.envelope.maxUnitQ;
  let max = 0;
  for (let i = 0; i < field.length; i++) if (active[i]) max = Math.max(max, field[i]);
  return max;
}
