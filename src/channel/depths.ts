import { SectionRangeError, validateSection, type Section } from "./geometry";
import { GRAVITY, sectionHydraulics, type SectionHydraulics } from "./section";

const CRITICAL_STAGE_TOLERANCE = 1e-7;
const NORMAL_STAGE_TOLERANCE = 1e-8;
const MAX_REFINEMENTS = 128;
const MAX_SEARCH_NODES = 8192;
const GOLDEN_FRACTION = (Math.sqrt(5) - 1) / 2;

export type DepthErrorCode = "DEPTH_SLOPE" | "DEPTH_NUMERICAL";

export class DepthRangeError extends RangeError {
  constructor(readonly code: DepthErrorCode, message: string) {
    super(message);
  }
}

export interface CriticalMinimum {
  readonly stage: number;
  readonly specificEnergy: number;
  /** A right-hand limit has the same reported stage as the shelf but is not attained there. */
  readonly side: "at" | "right";
}

export interface CriticalStageResult {
  /** Local minima in increasing stage order, including one-sided limits at surveyed breaks. */
  readonly minima: readonly CriticalMinimum[];
  readonly globalMinimum: CriticalMinimum;
  readonly multipleMinima: boolean;
  /** The global minimum is at the upper end of the surveyed domain. */
  readonly endpointMinimum: boolean;
  /** The reported minimum is unattained or could not be resolved to the stage tolerance. */
  readonly unresolved: boolean;
}

export interface NormalStageResult {
  readonly roots: readonly number[];
  readonly ambiguousRoots: boolean;
}

function stageDomain(section: Section, discharge: number): {
  readonly stages: readonly number[];
  readonly shelves: ReadonlySet<number>;
} {
  const { invert, maxStage } = validateSection(section);
  if (!Number.isFinite(discharge) || discharge <= 0) {
    throw new SectionRangeError("SECTION_DISCHARGE", "Discharge must be finite and positive");
  }
  const breaks = new Set([maxStage]);
  const shelves = new Set<number>();
  const add = (stage: number) => {
    if (stage >= invert && stage < maxStage) breaks.add(stage);
  };
  const { points, roughness } = section;
  let wetStart = maxStage;
  let zone = 0;
  for (let i = 1; i < points.length; i++) {
    const left = points[i - 1];
    const right = points[i];
    if (left.s < right.s) {
      wetStart = Math.min(wetStart, left.z, right.z);
      if (left.z === right.z) shelves.add(right.z);
    }
    add(right.z);
    while (zone < roughness.length - 1 && roughness[zone].end <= right.s) {
      const station = roughness[zone++].end;
      // A sloping segment changes which zone receives newly wetted ground here.
      if (station > left.s && station < right.s) {
        add(between(left.z, right.z, (station - left.s) / (right.s - left.s)));
      }
    }
  }
  if (wetStart >= maxStage) {
    throw new SectionRangeError("SECTION_TOO_LOW", "Section has no surveyed depth to carry discharge");
  }
  // An isolated low point bounded by vertical faces can have zero wetted width.
  breaks.add(wetStart);
  return { stages: [...breaks].filter((stage) => stage >= wetStart).sort((a, b) => a - b), shelves };
}

function between(left: number, right: number, fraction: number): number {
  const width = right - left;
  return Number.isFinite(width) ? left + width * fraction : left * (1 - fraction) + right * fraction;
}

function nextStage(stage: number): number {
  if (stage === 0) return Number.MIN_VALUE;
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, stage);
  bits.setBigUint64(0, bits.getBigUint64(0) + (stage < 0 ? -1n : 1n));
  return bits.getFloat64(0);
}

interface StageBracket {
  readonly left: number;
  readonly right: number;
}

function minimize(
  evaluate: (stage: number) => number, left: number, right: number, tolerance: number,
): StageBracket {
  let innerLeft = between(left, right, 1 - GOLDEN_FRACTION);
  let innerRight = between(left, right, GOLDEN_FRACTION);
  let valueLeft = evaluate(innerLeft);
  let valueRight = evaluate(innerRight);
  for (let i = 0; i < MAX_REFINEMENTS && right - left > tolerance && innerLeft < innerRight; i++) {
    if (valueLeft > valueRight) {
      left = innerLeft;
      innerLeft = innerRight;
      valueLeft = valueRight;
      innerRight = between(left, right, GOLDEN_FRACTION);
      valueRight = evaluate(innerRight);
    } else {
      right = innerRight;
      innerRight = innerLeft;
      valueRight = valueLeft;
      innerLeft = between(left, right, 1 - GOLDEN_FRACTION);
      valueLeft = evaluate(innerLeft);
    }
  }
  return { left, right };
}

function bisect(
  evaluate: (stage: number) => number, left: number, right: number, leftValue: number, tolerance: number,
): StageBracket {
  for (let i = 0; i < MAX_REFINEMENTS && right - left > tolerance; i++) {
    const mid = between(left, right, 0.5);
    if (mid === left || mid === right) break;
    const value = evaluate(mid);
    if (value === 0) return { left: mid, right: mid };
    if (Math.sign(value) === Math.sign(leftValue)) left = mid;
    else right = mid;
  }
  return { left, right };
}

function midpoint({ left, right }: StageBracket): number {
  return between(left, right, 0.5);
}

function energyDerivative(hydraulics: SectionHydraulics, perimeterSlopes: readonly number[]): number {
  const { area, topWidth, conveyance, velocity, zones } = hydraulics;
  if (zones.filter((zone) => zone.conveyance > 0).length === 1) {
    return 1 - velocity ** 2 * (topWidth / area) / GRAVITY;
  }
  let weightedConveyanceSlope = 0;
  let head = 0;
  let weightedHeadSlope = 0;
  for (const [i, zone] of zones.entries()) {
    if (zone.conveyance === 0) continue;
    const flowFraction = zone.conveyance / conveyance;
    const zoneHead = flowFraction * zone.velocity ** 2 / (2 * GRAVITY);
    const areaSlope = zone.topWidth / zone.area;
    const perimeterSlope = perimeterSlopes[i] / zone.wettedPerimeter;
    // K ∝ A^(5/3) P^(-2/3), and K^3 / A^2 ∝ A^3 P^(-2).
    weightedConveyanceSlope += flowFraction * (5 * areaSlope - 2 * perimeterSlope);
    weightedHeadSlope += zoneHead * (3 * areaSlope - 2 * perimeterSlope);
    head += zoneHead;
  }
  return 1 + (weightedHeadSlope - head * weightedConveyanceSlope);
}

type Range = readonly [low: number, high: number];

function addRange(a: Range, b: Range): Range {
  return [a[0] + b[0], a[1] + b[1]];
}

function subtractRange(a: Range, b: Range): Range {
  return [a[0] - b[1], a[1] - b[0]];
}

function scaleRange([low, high]: Range, factor: number): Range {
  return [low * factor, high * factor];
}

function multiplyRange(a: Range, b: Range): Range {
  const products = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
  return [Math.min(...products), Math.max(...products)];
}

/** Bound the sign of E' over a smooth interval using its endpoint geometries. */
function derivativeSign(
  section: Section, lower: SectionHydraulics, upper: SectionHydraulics,
  perimeterSlopes: readonly number[], discharge: number, span: number,
): number {
  if (upper.zones.filter((zone) => zone.area > 0).length === 1) {
    // With one wet zone, E' has the sign of A^3 - Q^2 T/g.
    const factor = discharge ** 2 / GRAVITY;
    const areaCubed: Range = [lower.area ** 3, upper.area ** 3];
    const widthTerm = scaleRange([lower.topWidth, upper.topWidth], factor);
    if (lower.area > 0) {
      // A^3 - Q^2 T/g is convex because A is convex and T is affine.
      const widthSlopeTerm = factor * (upper.topWidth - lower.topWidth) / span;
      const leftSign = compareRoundoff(areaCubed[0], widthTerm[0]);
      const rightSign = compareRoundoff(areaCubed[1], widthTerm[1]);
      if (compareRoundoff(3 * lower.area ** 2 * lower.topWidth, widthSlopeTerm) > 0) {
        return leftSign > 0 ? 1 : rightSign < 0 ? -1 : 0;
      }
      if (compareRoundoff(3 * upper.area ** 2 * upper.topWidth, widthSlopeTerm) < 0) {
        return rightSign > 0 ? 1 : leftSign < 0 ? -1 : 0;
      }
    }
    return rangeSign(areaCubed, widthTerm);
  }

  let k: Range = [0, 0];
  let kDerivative: Range = [0, 0];
  let numerator: Range = [0, 0];
  let numeratorDerivative: Range = [0, 0];
  for (const [index, high] of upper.zones.entries()) {
    if (high.wettedPerimeter === 0) continue;
    const low = lower.zones[index];
    const n = section.roughness[index].n;
    const area: Range = [low.area, high.area];
    const width: Range = [low.topWidth, high.topWidth];
    // A and P are nondecreasing. A/P is also bounded by the maximum depth.
    const radius: Range = [low.area / high.wettedPerimeter,
      Math.min(upper.depth, low.wettedPerimeter > 0 ? high.area / low.wettedPerimeter : Infinity)];
    const radiusTwoThirds = scaleRange([radius[0] ** (2 / 3), radius[1] ** (2 / 3)], 1 / n);
    const radiusSquared = scaleRange([radius[0] ** 2, radius[1] ** 2], 1 / n ** 3);
    const perimeterTerm = scaleRange(radius, 2 * perimeterSlopes[index]);
    k = addRange(k, multiplyRange(area, radiusTwoThirds));
    kDerivative = addRange(kDerivative,
      multiplyRange(radiusTwoThirds, subtractRange(scaleRange(width, 5), perimeterTerm)));
    numerator = addRange(numerator, multiplyRange(area, radiusSquared));
    numeratorDerivative = addRange(numeratorDerivative,
      multiplyRange(radiusSquared, subtractRange(scaleRange(width, 3), perimeterTerm)));
  }
  // E = depth + Q² N / (2g K³). kDerivative above bounds 3K'.
  const factor = discharge ** 2 / (2 * GRAVITY);
  return rangeSign(
    addRange([k[0] ** 4, k[1] ** 4], scaleRange(multiplyRange(numeratorDerivative, k), factor)),
    scaleRange(multiplyRange(numerator, kDerivative), factor),
  );
}

function rangeSign(left: Range, right: Range): number {
  if (compareRoundoff(left[0], right[1]) > 0) return 1;
  if (compareRoundoff(left[1], right[0]) < 0) return -1;
  return 0;
}

interface IntervalTrends {
  readonly left: number;
  readonly right: number;
}

function compareRoundoff(a: number, b: number): number {
  if (a === b) return 0;
  const difference = a - b;
  const roundoff = 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
  return Number.isFinite(difference) && Math.abs(difference) <= roundoff ? 0 : difference;
}

/**
 * Search for minima of the subdivision-corrected specific energy (SI).
 * Subdivide smooth intervals until the derivative has a definite sign or the
 * remaining stage range is small enough to resolve a stationary point.
 */
export function criticalStage(section: Section, discharge: number): CriticalStageResult {
  const { stages: breaks, shelves } = stageDomain(section, discharge);
  const wetStart = breaks[0];
  const rim = breaks[breaks.length - 1];
  const hydraulicsAt = (stage: number) => sectionHydraulics(section, stage, discharge);
  const energy = (stage: number) => stage === wetStart ? Infinity : hydraulicsAt(stage).specificEnergy;
  const minima: CriticalMinimum[] = [];
  const trends: IntervalTrends[] = [];
  let unresolved = false;
  for (let i = 1; i < breaks.length; i++) {
    const left = breaks[i - 1];
    const right = breaks[i];
    const first = between(left, right, 0.25);
    const last = between(left, right, 0.75);
    if (!(left < first && first < last && last < right)) {
      unresolved = true;
      trends.push({ left: 0, right: 0 });
      continue;
    }
    const firstZones = hydraulicsAt(first).zones;
    const perimeterSlopes = hydraulicsAt(last).zones.map((zone, index) =>
      Math.max(0, (zone.wettedPerimeter - firstZones[index].wettedPerimeter) / (last - first)));
    const derivative = (stage: number) => energyDerivative(hydraulicsAt(stage), perimeterSlopes);
    let leftTrend = 0;
    let rightTrend = 0;
    let previousStage = left;
    let previousValue = 0;
    const probe = (stage: number, value: number) => {
      if (Number.isNaN(value)) {
        unresolved = true;
        return;
      }
      if (value === 0 || (previousValue !== 0 && stage <= previousStage)) return;
      if (leftTrend === 0) leftTrend = Math.sign(value);
      rightTrend = Math.sign(value);
      if (previousValue < 0 && value > 0) {
        const bracket = minimize(energy, previousStage, stage, CRITICAL_STAGE_TOLERANCE);
        // Energy can round flat near a stationary point. Use the derivative to verify the bracket.
        const low = bracket.left === wetStart ? -Infinity : derivative(bracket.left);
        const high = derivative(bracket.right);
        const stationary = low <= 0 && high >= 0
          ? bracket
          : bisect(derivative, previousStage, stage, previousValue, CRITICAL_STAGE_TOLERANCE);
        const minimum = midpoint(stationary);
        unresolved ||= stationary.right - stationary.left > CRITICAL_STAGE_TOLERANCE;
        minima.push({ stage: minimum, specificEnergy: energy(minimum), side: "at" });
      }
      previousStage = stage;
      previousValue = value;
    };
    const openLeft = left > wetStart && shelves.has(left) ? nextStage(left) : left;
    let searchNodes = 0;
    const search = (lo: number, hi: number, lower: SectionHydraulics, upper: SectionHydraulics): void => {
      searchNodes++;
      const mid = between(lo, hi, 0.5);
      const sign = derivativeSign(section, lower, upper, perimeterSlopes, discharge, hi - lo);
      if (sign !== 0) {
        probe(mid, sign);
      } else if (hi - lo <= CRITICAL_STAGE_TOLERANCE / 8 || mid === lo || mid === hi
        || searchNodes >= MAX_SEARCH_NODES) {
        unresolved ||= hi - lo > CRITICAL_STAGE_TOLERANCE / 8;
        probe(lo, lo === wetStart ? -Infinity : energyDerivative(lower, perimeterSlopes));
        if (lo < mid && mid < hi) probe(mid, derivative(mid));
        probe(hi, energyDerivative(upper, perimeterSlopes));
      } else {
        const middle = hydraulicsAt(mid);
        search(lo, mid, lower, middle);
        search(mid, hi, middle, upper);
      }
    };
    const lower = openLeft === wetStart ? sectionHydraulics(section, wetStart, 0) : hydraulicsAt(openLeft);
    search(openLeft, right, lower, hydraulicsAt(right));
    unresolved ||= leftTrend === 0 || rightTrend === 0;
    trends.push({ left: leftTrend, right: rightTrend });
  }

  for (let i = 1; i < breaks.length - 1; i++) {
    const stage = breaks[i];
    const atEnergy = energy(stage);
    const rightStage = nextStage(stage);
    const rightEnergy = shelves.has(stage) && rightStage < breaks[i + 1] ? energy(rightStage) : atEnergy;
    const jump = compareRoundoff(rightEnergy, atEnergy);
    const risingRight = trends[i].left > 0;
    if (trends[i - 1].right < 0 && (jump > 0 || (jump === 0 && risingRight))) {
      minima.push({ stage, specificEnergy: atEnergy, side: "at" });
    }
    if (jump < 0 && risingRight) {
      minima.push({ stage, specificEnergy: rightEnergy, side: "right" });
    }
  }
  if (trends[trends.length - 1].right < 0) minima.push({ stage: rim, specificEnergy: energy(rim), side: "at" });
  if (minima.length === 0) {
    minima.push({ stage: rim, specificEnergy: energy(rim), side: "at" });
    unresolved = true;
  }
  minima.sort((a, b) => a.stage - b.stage);
  const globalMinimum = minima.reduce((best, candidate) =>
    candidate.specificEnergy < best.specificEnergy ? candidate : best);
  return {
    minima,
    globalMinimum,
    multipleMinima: minima.length > 1,
    endpointMinimum: globalMinimum.stage === rim,
    unresolved: unresolved || globalMinimum.side === "right" || !Number.isFinite(globalMinimum.specificEnergy),
  };
}

/** Find all stages with Manning conveyance equal to the requested positive SI discharge. */
export function normalStage(section: Section, discharge: number, slope: number): NormalStageResult {
  const { stages: breaks, shelves } = stageDomain(section, discharge);
  if (!Number.isFinite(slope) || slope <= 0) {
    throw new DepthRangeError("DEPTH_SLOPE", "Slope must be finite and positive");
  }
  const slopeFactor = Math.sqrt(slope);
  const residual = (stage: number) => {
    const capacity = sectionHydraulics(section, stage, 0).conveyance * slopeFactor;
    if (Number.isNaN(capacity)) throw new DepthRangeError("DEPTH_NUMERICAL", "Conveyance is not representable");
    return capacity - discharge;
  };
  const roots: number[] = [];
  const addCrossing = (left: number, right: number, leftValue: number, rightValue: number) => {
    if (!(leftValue < 0 && rightValue > 0) && !(leftValue > 0 && rightValue < 0)) return;
    const bracket = bisect(residual, left, right, leftValue, NORMAL_STAGE_TOLERANCE);
    if (bracket.right - bracket.left > NORMAL_STAGE_TOLERANCE) {
      throw new DepthRangeError("DEPTH_NUMERICAL", "Root cannot be resolved to the stage tolerance");
    }
    roots.push(midpoint(bracket));
  };
  let leftValue = -discharge;
  for (let i = 1; i < breaks.length; i++) {
    const boundary = breaks[i - 1];
    const right = breaks[i];
    const hasJump = i > 1 && shelves.has(boundary);
    const left = hasJump ? nextStage(boundary) : boundary;
    const rightValue = residual(right);
    if (left < right) {
      const lowerValue = hasJump ? residual(left) : leftValue;
      // Within this interval A is convex and P is affine. A^(5/3)/P^(2/3)
      // is a convex perspective, increasing in A, so the sum of zone K is convex.
      if (lowerValue < 0 || rightValue < 0) {
        addCrossing(left, right, lowerValue, rightValue);
      } else {
        const minimum = minimize(residual, left, right, NORMAL_STAGE_TOLERANCE);
        if (minimum.right - minimum.left > NORMAL_STAGE_TOLERANCE) {
          throw new DepthRangeError("DEPTH_NUMERICAL", "Conveyance minimum cannot be resolved to the stage tolerance");
        }
        const middle = midpoint(minimum);
        const middleValue = residual(middle);
        addCrossing(left, middle, lowerValue, middleValue);
        if (middleValue === 0 && middle > left && middle < right) roots.push(middle);
        addCrossing(middle, right, middleValue, rightValue);
      }
      if (hasJump && lowerValue === 0) roots.push(left);
    }
    if (rightValue === 0) roots.push(right);
    leftValue = rightValue;
  }
  if (roots.length === 0) {
    throw new SectionRangeError("SECTION_TOO_LOW", "Section cannot carry the requested discharge at normal stage");
  }
  return { roots, ambiguousRoots: roots.length > 1 };
}
