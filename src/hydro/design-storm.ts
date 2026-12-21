import { parseHyetograph, type Hyetograph } from "../core/hyetograph";

export interface IdfTable {
  readonly durationsMinutes: readonly number[];
  readonly returnPeriodsYears: readonly number[];
  /** Rows match durations and columns match return periods. */
  readonly intensitiesMmH: readonly (readonly number[])[];
  readonly source: string;
  readonly period: string;
}

export type DesignStormErrorCode =
  | "IDF_TABLE_INVALID"
  | "IDF_DURATION_OUT_OF_RANGE"
  | "IDF_RETURN_PERIOD_UNAVAILABLE"
  | "IDF_DECREASING_DEPTH"
  | "STORM_BLOCK_COUNT"
  | "RATIONAL_INPUT_INVALID";

export class DesignStormRangeError extends RangeError {
  constructor(readonly code: DesignStormErrorCode, message: string) {
    super(message);
    this.name = "DesignStormRangeError";
  }
}

const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function requireValidIdf(table: IdfTable): void {
  const { durationsMinutes, returnPeriodsYears, intensitiesMmH } = table;
  if (durationsMinutes.length === 0 || returnPeriodsYears.length === 0 ||
      new Set(returnPeriodsYears).size !== returnPeriodsYears.length ||
      [...returnPeriodsYears].some((period) => !isPositiveFinite(period)) ||
      [...durationsMinutes].some((duration, index) => !isPositiveFinite(duration) ||
        (index > 0 && duration <= durationsMinutes[index - 1])) ||
      intensitiesMmH.length !== durationsMinutes.length ||
      [...intensitiesMmH].some((row) => !Array.isArray(row) || row.length !== returnPeriodsYears.length ||
        [...row].some((intensity) => !isPositiveFinite(intensity))) ||
      typeof table.source !== "string" || !table.source.trim() || typeof table.period !== "string") {
    throw new DesignStormRangeError("IDF_TABLE_INVALID", "The IDF table requires increasing positive durations, unique positive return periods, positive intensities, a source and a period.");
  }
}

function findReturnPeriod(table: IdfTable, returnPeriodYears: number): number {
  const column = table.returnPeriodsYears.indexOf(returnPeriodYears);
  if (column === -1) {
    throw new DesignStormRangeError("IDF_RETURN_PERIOD_UNAVAILABLE", "The return period must be listed in the IDF table.");
  }
  return column;
}

function requireSupportedDuration(durations: readonly number[], minutes: number): void {
  if (!Number.isFinite(minutes) || minutes < durations[0] || minutes > durations[durations.length - 1]) {
    throw new DesignStormRangeError("IDF_DURATION_OUT_OF_RANGE", "The duration is outside the IDF table.");
  }
}

function logRatio(larger: number, smaller: number): number {
  const relativeDifference = (larger - smaller) / smaller;
  return Number.isFinite(relativeDifference) ? Math.log1p(relativeDifference) : Math.log(larger) - Math.log(smaller);
}

function interpolateLogLog(durations: readonly number[], values: readonly number[], minutes: number): number {
  let lo = 0;
  let hi = durations.length - 1;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (durations[mid] < minutes) lo = mid + 1;
    else hi = mid;
  }
  const right = values[lo];
  if (durations[lo] === minutes) return right;
  const left = values[lo - 1];
  if (left === right) return left;
  const fraction = logRatio(minutes, durations[lo - 1]) / logRatio(durations[lo], durations[lo - 1]);
  const logLeft = Math.log(left);
  const interpolated = Math.exp(logLeft + fraction * (Math.log(right) - logLeft));
  return Math.max(Math.min(left, right), Math.min(Math.max(left, right), interpolated));
}

/** Log-log interpolation in duration at a tabulated return period. */
export function interpolateIdfIntensityMmH(table: IdfTable, durationMinutes: number, returnPeriodYears: number): number {
  requireValidIdf(table);
  requireSupportedDuration(table.durationsMinutes, durationMinutes);
  const column = findReturnPeriod(table, returnPeriodYears);
  return interpolateLogLog(table.durationsMinutes, table.intensitiesMmH.map((row) => row[column]), durationMinutes);
}

export interface AlternatingBlockStorm {
  readonly hyetograph: Hyetograph;
  readonly blockDepthsMm: readonly number[];
}

// Chow, Maidment and Mays, Applied Hydrology (1988), §14.4, Example and Table 14.4.1.
/** Place the largest block at the centre (left centre for an even count), then alternate right and left. */
export function alternatingBlockStorm(
  table: IdfTable, blockDurationMinutes: number, totalDurationMinutes: number, returnPeriodYears: number,
): AlternatingBlockStorm {
  requireValidIdf(table);
  const { durationsMinutes, intensitiesMmH } = table;
  requireSupportedDuration(durationsMinutes, blockDurationMinutes);
  requireSupportedDuration(durationsMinutes, totalDurationMinutes);
  const column = findReturnPeriod(table, returnPeriodYears);
  const blockRatio = totalDurationMinutes / blockDurationMinutes;
  const count = Math.round(blockRatio);
  // Decimal minute inputs can round just off an integer in binary.
  if (count < 1 || count > 0xffff_ffff || Math.abs(blockRatio - count) > 4 * Number.EPSILON * count) {
    throw new DesignStormRangeError("STORM_BLOCK_COUNT", "The total duration must contain a whole number of blocks.");
  }

  const depthRows = intensitiesMmH.map((row, index) =>
    row.map((intensity) => intensity * (durationsMinutes[index] / MINUTES_PER_HOUR)));
  for (const [i, depths] of depthRows.entries()) {
    for (const [j, depth] of depths.entries()) {
      if (!isPositiveFinite(depth)) {
        throw new DesignStormRangeError("IDF_TABLE_INVALID", "The IDF table must produce finite positive depths.");
      }
      if (i > 0 && depth < depthRows[i - 1][j]) {
        throw new DesignStormRangeError("IDF_DECREASING_DEPTH", "Cumulative IDF depth decreases with duration.");
      }
    }
  }

  const tabulatedDepths = depthRows.map((row) => row[column]);
  const increments: number[] = [];
  let previousDepth = 0;
  for (let block = 1; block <= count; block++) {
    const minutes = block === count ? totalDurationMinutes : block * blockDurationMinutes;
    // Log(depth) equals log(intensity) plus log(duration) minus a constant,
    // so interpolation in depth preserves the specified log-log intensity curve.
    const depth = interpolateLogLog(durationsMinutes, tabulatedDepths, minutes);
    increments.push(depth - previousDepth);
    previousDepth = depth;
  }
  increments.sort((a, b) => b - a);
  const centre = Math.floor((count - 1) / 2);
  const blockDepthsMm: number[] = [];
  increments.forEach((depth, rank) => {
    const offset = Math.ceil(rank / 2) * (rank % 2 === 1 ? 1 : -1);
    blockDepthsMm[centre + offset] = depth;
  });

  const blockDurationHours = blockDurationMinutes / MINUTES_PER_HOUR;
  const hyetograph = parseHyetograph({
    version: 0,
    source: table.source,
    period: table.period,
    returnPeriodYears,
    durationS: totalDurationMinutes * SECONDS_PER_MINUTE,
    series: blockDepthsMm.map((depth, index) => ({
      t_s: index * blockDurationMinutes * SECONDS_PER_MINUTE,
      intensity_mm_h: depth / blockDurationHours,
    })),
  });
  return { hyetograph, blockDepthsMm };
}

/** HDS-2 (2024), eq. 6.10. The SI denominator 360 for hectares becomes 3.6 for km². */
// https://www.fhwa.dot.gov/engineering/hydraulics/pubs/hif24007.pdf
export function rationalPeakDischargeM3s(runoffCoefficient: number, intensityMmH: number, areaKm2: number): number {
  if (!isPositiveFinite(runoffCoefficient) || runoffCoefficient > 1 ||
      !Number.isFinite(intensityMmH) || intensityMmH < 0 || !isPositiveFinite(areaKm2)) {
    throw new DesignStormRangeError("RATIONAL_INPUT_INVALID", "The rational method requires 0 < C ≤ 1, a nonnegative intensity and a positive area.");
  }
  return runoffCoefficient * intensityMmH * areaKm2 / 3.6;
}
