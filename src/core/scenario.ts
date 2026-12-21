import type { Grid, State } from "./grid";

/** Values apply from their time until the next point; series begin at zero. */
export interface TimePoint {
  time: number;
  value: number;
}
export type Edge = "left" | "right" | "bottom" | "top";
/** Inflow Q is positive inward and uniform over [start, end). The face mass
 * flux is exactly Q / segment width; transverse momentum flux is zero. Normal
 * momentum flux is q²/h_in + g*h_interior²/2, with h_in = max(h_interior,
 * cbrt(q²/g), dryThreshold) for nonzero Q. On [start, end), normalDepth
 * imposes a positive energy slope using local Manning n, and criticalDepth
 * imposes critical flow. Zero-gradient outflow spans the entire edge unless
 * both start and end are given. The rest of each segmented edge is wall.
 */
export type Boundary =
  | { type: "wall" }
  | { type: "outflow"; start?: number; end?: number }
  | { type: "inflow"; start: number; end: number; hydrograph: TimePoint[] }
  | { type: "normalDepth"; start: number; end: number; slope: number }
  | { type: "criticalDepth"; start: number; end: number };
export interface Rain {
  series: TimePoint[];
  factors?: Float64Array;
}
export interface SolverOptions {
  order?: 1 | 2;
  gravity?: number;
  dryThreshold?: number;
  cfl?: number;
  manning?: number | Float64Array;
  rain?: Rain;
  boundaries?: Partial<Record<Edge, Boundary>>;
}
export interface NormalizedOptions {
  order: 1 | 2;
  gravity: number;
  dryThreshold: number;
  cfl: number;
  /** Scalar value, or maximum of the field. */
  manning: number;
  manningField: Float64Array | null;
  maxRainFactor: number;
  rain?: Rain;
  boundaries: Record<Edge, Boundary>;
}

const edges: Edge[] = ["left", "right", "bottom", "top"];
function finiteNonnegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0)
    throw new RangeError(`${name} must be finite and nonnegative`);
}
function validateSeries(series: TimePoint[], name: string): void {
  if (!Array.isArray(series) || !series.length || series[0].time !== 0)
    throw new RangeError(`${name} must start at time zero`);
  let previous = -1;
  for (const point of series) {
    if (!Number.isFinite(point.time) || point.time <= previous)
      throw new RangeError(
        `${name} times must be finite and strictly increasing`,
      );
    finiteNonnegative(point.value, `${name} value`);
    previous = point.time;
  }
}

/** Validate grid, initial state and forcing, and fill in solver defaults. */
export function normalizeOptions(
  grid: Grid,
  state: State,
  options: SolverOptions = {},
): NormalizedOptions {
  if (
    !Number.isSafeInteger(grid.nx) ||
    grid.nx <= 0 ||
    !Number.isSafeInteger(grid.ny) ||
    grid.ny <= 0 ||
    !Number.isSafeInteger(grid.nx * grid.ny) ||
    !Number.isFinite(grid.dx) ||
    grid.dx <= 0 ||
    !Number.isFinite(grid.dy) ||
    grid.dy <= 0
  )
    throw new RangeError("Invalid grid");
  const size = grid.nx * grid.ny;
  for (const key of ["z", "h", "hu", "hv"] as const) {
    const values = state[key];
    if (!(values instanceof Float64Array) || values.length !== size)
      throw new RangeError(`Invalid ${key} array`);
    for (const value of values) {
      if (!Number.isFinite(value) || (key === "h" && value < 0))
        throw new RangeError(`Invalid ${key} value`);
    }
  }
  const order = options.order ?? 1;
  if (order !== 1 && order !== 2) throw new RangeError("order must be 1 or 2");
  const gravity = options.gravity ?? 9.81;
  const dryThreshold = options.dryThreshold ?? 1e-6;
  const cfl = options.cfl ?? 0.5;
  const inputManning = options.manning ?? 0;
  let manning = 0;
  let manningField: Float64Array | null = null;
  if (inputManning instanceof Float64Array) {
    if (inputManning.length !== size)
      throw new RangeError("Invalid manning field");
    for (const value of inputManning) {
      finiteNonnegative(value, "manning field");
      manning = Math.max(manning, value);
    }
    manningField = inputManning.slice();
  } else {
    manning = inputManning;
  }
  if (!Number.isFinite(gravity) || gravity <= 0)
    throw new RangeError("gravity must be positive");
  if (!Number.isFinite(dryThreshold) || dryThreshold <= 0)
    throw new RangeError("dryThreshold must be positive");
  if (!Number.isFinite(cfl) || cfl <= 0 || cfl > 0.5)
    throw new RangeError("cfl must be in (0, 0.5]");
  finiteNonnegative(manning, "manning");
  if (options.rain) {
    validateSeries(options.rain.series, "rain");
    if (options.rain.factors) {
      if (
        !(options.rain.factors instanceof Float64Array) ||
        options.rain.factors.length !== size
      )
        throw new RangeError("Invalid rain factors");
      for (const factor of options.rain.factors)
        finiteNonnegative(factor, "rain factor");
    }
  }
  const boundaries = {} as Record<Edge, Boundary>;
  for (const edge of edges) {
    const boundary = options.boundaries?.[edge] ?? { type: "wall" };
    if (
      boundary.type === "inflow" ||
      boundary.type === "normalDepth" ||
      boundary.type === "criticalDepth" ||
      (boundary.type === "outflow" &&
        (boundary.start !== undefined || boundary.end !== undefined))
    ) {
      const length = edge === "left" || edge === "right" ? grid.ny : grid.nx;
      if (
        boundary.start === undefined ||
        boundary.end === undefined ||
        !Number.isInteger(boundary.start) ||
        !Number.isInteger(boundary.end) ||
        boundary.start < 0 ||
        boundary.end > length ||
        boundary.start >= boundary.end
      )
        throw new RangeError(`Invalid ${edge} ${boundary.type} segment`);
      if (boundary.type === "inflow")
        validateSeries(boundary.hydrograph, `${edge} hydrograph`);
      if (boundary.type === "normalDepth") {
        if (!Number.isFinite(boundary.slope) || boundary.slope <= 0)
          throw new RangeError(`Invalid ${edge} normalDepth slope`);
        for (let i = boundary.start; i < boundary.end; i++) {
          const index =
            edge === "left" ? i * grid.nx :
            edge === "right" ? (i + 1) * grid.nx - 1 :
            edge === "bottom" ? i : size - grid.nx + i;
          if (manningAt({ manningField, manning }, index) <= 0)
            throw new RangeError(`${edge} normalDepth requires positive Manning n`);
        }
      }
    } else if (boundary.type !== "wall" && boundary.type !== "outflow")
      throw new RangeError(`Invalid ${edge} boundary`);
    boundaries[edge] =
      boundary.type === "inflow"
        ? {
            ...boundary,
            hydrograph: boundary.hydrograph.map((point) => ({ ...point })),
          }
        : { ...boundary };
  }
  const rain = options.rain && {
    series: options.rain.series.map((point) => ({ ...point })),
    factors: options.rain.factors?.slice(),
  };
  const maxRainFactor = rain?.factors
    ? rain.factors.reduce((max, factor) => Math.max(max, factor), 0)
    : 1;
  return {
    order,
    gravity,
    dryThreshold,
    cfl,
    manning,
    manningField,
    maxRainFactor,
    rain,
    boundaries,
  };
}

/** Return the Manning coefficient for a grid cell. */
export function manningAt(
  options: Pick<NormalizedOptions, "manningField" | "manning">,
  index: number,
): number {
  return options.manningField?.[index] ?? options.manning;
}

export function valueAt(series: readonly TimePoint[], time: number): number {
  let value = series[0].value;
  for (let i = 1; i < series.length && series[i].time <= time; i++)
    value = series[i].value;
  return value;
}
/** Clip a step so it ends at the next rain or inflow change. */
export function clipToForcing(
  options: NormalizedOptions,
  time: number,
  dt: number,
): number {
  let clipped = dt;
  const series: readonly TimePoint[][] = [
    ...(options.rain ? [options.rain.series] : []),
    ...edges.flatMap((edge) =>
      options.boundaries[edge].type === "inflow"
        ? [
            (options.boundaries[edge] as Extract<Boundary, { type: "inflow" }>)
              .hydrograph,
          ]
        : [],
    ),
  ];
  for (const points of series) {
    for (const point of points) {
      const distance = point.time - time;
      if (distance > 0 && distance < clipped) clipped = distance;
    }
  }
  return clipped;
}
/** Boundary segment indices are [start, end); the remainder of that edge is wall. */
export function boundaryAt(
  options: NormalizedOptions,
  edge: Edge,
  index: number,
): Boundary {
  const boundary = options.boundaries[edge];
  return boundary.type !== "wall" &&
    boundary.start !== undefined && boundary.end !== undefined &&
    (index < boundary.start || index >= boundary.end)
    ? { type: "wall" }
    : boundary;
}

/** Apply common CFL and forcing bounds to the measured maximum wave speed. */
export function adaptiveDt(
  grid: Grid,
  options: NormalizedOptions,
  time: number,
  maxSpeed: number,
  maxDt: number,
): number {
  if (!(maxDt > 0)) throw new RangeError("maxDt must be positive");
  const { gravity, cfl } = options;
  const length = Math.min(grid.dx, grid.dy);
  // CPU and GPU share this conservative ghost bound (derivation sin verificar).
  // V <= sqrt(gH), so V + sqrt(gH) <= 2R/3 <= 4(u + c)/3.
  // A wet cell can produce a ghost below the dry threshold. In that case
  // HLLC uses |u| + 2c, bounded by twice the measured interior speed.
  if (edges.some((edge) => {
    const type = options.boundaries[edge].type;
    return type === "normalDepth" || type === "criticalDepth";
  })) maxSpeed *= 2;
  for (const edge of edges) {
    const boundary = options.boundaries[edge];
    if (boundary.type !== "inflow") continue;
    const width = edge === "left" || edge === "right" ? grid.dy : grid.dx;
    const q =
      valueAt(boundary.hydrograph, time) /
      ((boundary.end - boundary.start) * width);
    // A dry inlet still creates waves at its critical-depth speed.
    maxSpeed = Math.max(
      maxSpeed,
      2 * Math.sqrt(gravity * Math.cbrt((q * q) / gravity)),
    );
  }
  let limit = maxSpeed > 0 ? (cfl * length) / maxSpeed : Infinity;
  if (options.rain) {
    const rate = valueAt(options.rain.series, time) * options.maxRainFactor;
    // Bound the depth and wave speed that rain can add within this step.
    if (rate > 0)
      limit = Math.min(
        limit,
        Math.cbrt((cfl * length) ** 2 / (gravity * rate)),
      );
  }
  return Math.min(maxDt, limit);
}
