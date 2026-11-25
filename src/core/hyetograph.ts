import type { Rain } from "./scenario";

/** One constant-intensity rainfall block, beginning at t_s. */
export interface HyetographPoint {
  t_s: number;
  intensity_mm_h: number;
}

/** Version zero rainfall data and its source metadata. */
export interface Hyetograph {
  version: 0;
  source: string;
  period: string;
  returnPeriodYears: number | null;
  durationS: number;
  verified: boolean;
  series: readonly HyetographPoint[];
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new RangeError(`${path} must be an object`);
  return value as Record<string, unknown>;
}

function keys(value: Record<string, unknown>, allowed: string[],
  prefix: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key))
      throw new RangeError(`${prefix}${key} is unknown`);
  }
}

/** Validate unknown JSON (already parsed) and return a frozen deep copy. */
export function parseHyetograph(json: unknown): Hyetograph {
  const input = object(json, "$");
  keys(input, ["version", "source", "period", "returnPeriodYears",
    "durationS", "verified", "series"], "");
  if (input.version !== 0) throw new RangeError("version must be 0");
  if (typeof input.source !== "string" || !input.source.trim())
    throw new RangeError("source is required");
  if (input.period !== undefined && typeof input.period !== "string")
    throw new RangeError("period must be a string");
  const years = input.returnPeriodYears === undefined
    ? null : input.returnPeriodYears;
  if (years !== null && (typeof years !== "number" ||
    !Number.isFinite(years) || years <= 0))
    throw new RangeError("returnPeriodYears must be positive or null");
  if (typeof input.durationS !== "number" ||
    !Number.isFinite(input.durationS) || input.durationS <= 0)
    throw new RangeError("durationS must be positive");
  if (input.verified !== undefined && typeof input.verified !== "boolean")
    throw new RangeError("verified must be a boolean");
  if (!Array.isArray(input.series) || input.series.length === 0)
    throw new RangeError("series must be a non-empty array");
  const duration = input.durationS;
  let previous = -1;
  const series = input.series.map((entry: unknown, i: number) => {
    const path = `series[${i}]`;
    const point = object(entry, path);
    keys(point, ["t_s", "intensity_mm_h"], `${path}.`);
    const time = point.t_s;
    const intensity = point.intensity_mm_h;
    if (typeof time !== "number" || !Number.isFinite(time))
      throw new RangeError(`${path}.t_s must be finite`);
    if (i === 0 && time !== 0)
      throw new RangeError(`${path}.t_s must be zero`);
    if (i > 0 && time <= previous)
      throw new RangeError(`${path}.t_s must be greater than ` +
        `series[${i - 1}].t_s`);
    if (time >= duration)
      throw new RangeError(`${path}.t_s must be less than durationS`);
    if (typeof intensity !== "number" || !Number.isFinite(intensity) ||
      intensity < 0)
      throw new RangeError(`${path}.intensity_mm_h must be nonnegative`);
    previous = time;
    return Object.freeze({ t_s: time, intensity_mm_h: intensity });
  });
  return Object.freeze({
    version: 0, source: input.source, period: input.period ?? "",
    returnPeriodYears: years, durationS: duration,
    verified: input.verified ?? false, series: Object.freeze(series),
  });
}

/** Convert rainfall intensities to m/s and stop rain at durationS. */
export function hyetographToRain(h: Hyetograph, factors?: Float64Array): Rain {
  return {
    series: [...h.series.map((point) => ({
      time: point.t_s, value: point.intensity_mm_h / 3.6e6,
    })), { time: h.durationS, value: 0 }],
    factors,
  };
}

/** Total rainfall depth in millimetres. */
export function totalDepthMm(h: Hyetograph): number {
  return h.series.reduce((sum, point, i) => sum + point.intensity_mm_h *
    ((h.series[i + 1]?.t_s ?? h.durationS) - point.t_s) / 3600, 0);
}
