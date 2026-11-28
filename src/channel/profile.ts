import { criticalStage, normalStage, type CriticalStageResult } from "./depths";
import { interpolateReach, validateSection, type ReachSection, type Section } from "./geometry";
import { GRAVITY, sectionHydraulics, type SectionHydraulics } from "./section";

const STAGE_TOLERANCE = 1e-6;
const HEAD_TOLERANCE = 1e-6;
const MAX_ITERATIONS = 80;
const MAX_SUBDIVISIONS = 8;

export type ProfileBranch = "subcritical" | "supercritical";
/** Arithmetic or geometric friction-slope mean, or slope from the mean conveyance. */
export type FrictionMethod = "arithmetic" | "geometric" | "meanConveyance";
export type ProfileBoundary =
  | { readonly kind: "stage"; readonly stage: number }
  | { readonly kind: "normal"; readonly slope: number }
  | { readonly kind: "critical" };

export interface ProfileOptions {
  readonly frictionMethod?: FrictionMethod;
  readonly contractionCoefficient?: number;
  readonly expansionCoefficient?: number;
}

export interface ProfileInput extends ProfileOptions {
  readonly regime: ProfileBranch;
  readonly discharge: number;
  /** Downstream in subcritical flow and upstream in supercritical flow. */
  readonly boundary: ProfileBoundary;
  /** Optional boundary at the other end, used to check the computed profile. */
  readonly secondBoundary?: ProfileBoundary;
}

export type ProfileFlag =
  | "boundary"
  | "solved"
  | "subdivided"
  | "unresolvedBranch"
  | "criticalFallback"
  | "afterCriticalFallback"
  | "multipleCriticalMinima"
  | "unresolvedCritical"
  | "criticalAtSectionLimit"
  | "ambiguousNormalBoundary";

export interface ProfileRow {
  readonly chainage: number;
  readonly discharge: number;
  readonly minBedElevation: number;
  readonly waterSurface: number;
  readonly criticalWaterSurface: number;
  readonly energyElevation: number;
  readonly frictionSlope: number;
  readonly channelVelocity: number;
  readonly flowArea: number;
  readonly topWidth: number;
  readonly channelFroude: number;
  readonly specificForce: number;
  readonly regime: ProfileBranch | "critical";
  readonly flags: readonly ProfileFlag[];
  /** Total root iterations for this step, including rejected trials and subdivisions. */
  readonly iterations: number;
  /** Signed head residual of the last accepted substep, or of the original interval at fallback. */
  readonly residual: number | null;
}

export interface ProfileBoundaryComparison {
  readonly chainage: number;
  readonly suppliedWaterSurface: number;
  readonly computedWaterSurface: number;
  readonly difference: number;
  readonly agrees: boolean;
  readonly ambiguousNormalBoundary: boolean;
}

export interface ProfileResult {
  readonly rows: readonly ProfileRow[];
  readonly frictionMethod: FrictionMethod;
  readonly boundaryComparison?: ProfileBoundaryComparison;
}

interface Station {
  readonly geometry: ReachSection;
  readonly invert: number;
  readonly maxStage: number;
  readonly critical: CriticalStageResult;
  readonly stageBreaks: readonly number[];
  readonly energyBreaks: readonly number[];
}

interface State {
  readonly stage: number;
  readonly hydraulics: SectionHydraulics;
}

interface Sample {
  readonly stage: number;
  readonly residual: number;
}

interface Step {
  readonly state: State;
  readonly residual: number;
  readonly subdivided: boolean;
}

function stationAt(geometry: ReachSection, discharge: number): Station {
  const { section } = geometry;
  const limits = validateSection(section);
  const stageBreaks = new Set(section.points.map(({ z }) => z));
  const energyBreaks = new Set<number>();
  const wet = wetStart(section);
  // The perimeter slope can change where the waterline reaches a roughness boundary.
  for (let i = 1; i < section.points.length; i++) {
    const a = section.points[i - 1];
    const b = section.points[i];
    if (a.s === b.s) continue;
    if (a.z === b.z && section.roughness.length > 1 && a.z > wet && a.z < limits.maxStage) {
      const above = a.z + Math.max(1, Math.abs(a.z)) * Number.EPSILON;
      if (above <= limits.maxStage) {
        const belowEnergy = sectionHydraulics(section, a.z, discharge).specificEnergy;
        const aboveEnergy = sectionHydraulics(section, above, discharge).specificEnergy;
        if (Math.abs(aboveEnergy - belowEnergy) > HEAD_TOLERANCE) energyBreaks.add(a.z);
      }
    }
    for (const { end } of section.roughness) {
      if (a.s < end && end < b.s) stageBreaks.add(a.z + (b.z - a.z) * (end - a.s) / (b.s - a.s));
    }
  }
  return {
    geometry, ...limits, critical: criticalStage(section, discharge),
    energyBreaks: [...energyBreaks],
    stageBreaks: [...stageBreaks].sort((a, b) => a - b),
  };
}

function stateAt(station: Station, stage: number, discharge: number): State {
  return { stage, hydraulics: sectionHydraulics(station.geometry.section, stage, discharge) };
}

function energySlope(station: Station, state: State): number {
  const { area, velocity, topWidth, zones, discharge, depth, specificEnergy } = state.hydraulics;
  if (zones.filter(({ conveyance }) => conveyance > 0).length === 1) {
    return 1 - velocity ** 2 * topWidth / (GRAVITY * area);
  }
  // Differentiate on the local smooth segment. Exact shelf stages use their wetted left side.
  const { stage } = state;
  const delta = Math.min(depth / 4, STAGE_TOLERANCE / 4);
  let low = Math.max(wetStart(station.geometry.section), stage - delta);
  let high = Math.min(station.maxStage, stage + delta);
  for (const boundary of station.stageBreaks) {
    if (boundary < stage) low = Math.max(low, boundary);
    else {
      high = Math.min(high, boundary);
      break;
    }
  }
  // If the lower sample lands exactly on a shelf, stay inside the current segment.
  low = (low + stage) / 2;
  const e0 = low < stage ? stateAt(station, low, discharge).hydraulics.specificEnergy : specificEnergy;
  const e1 = high > stage ? stateAt(station, high, discharge).hydraulics.specificEnergy : specificEnergy;
  return (e1 - e0) / (high - low);
}

function branchSign(branch: ProfileBranch): number {
  return branch === "subcritical" ? 1 : -1;
}

function atCriticalMinimum(station: Station, stage: number): boolean {
  return station.critical.minima.some((minimum) =>
    minimum.side === "at" && Math.abs(stage - minimum.stage) <= STAGE_TOLERANCE);
}

function boundaryStage(station: Station, boundary: ProfileBoundary, discharge: number, branch: ProfileBranch) {
  if (boundary.kind !== "normal") {
    return {
      stage: boundary.kind === "stage" ? boundary.stage : station.critical.globalMinimum.stage,
      ambiguous: false,
    };
  }
  const normal = normalStage(station.geometry.section, discharge, boundary.slope);
  const onBranch = normal.roots.filter((stage) => atCriticalMinimum(station, stage) ||
    Math.sign(energySlope(station, stateAt(station, stage, discharge))) === branchSign(branch));
  const roots = onBranch.length > 0 ? onBranch : normal.roots;
  return {
    stage: branch === "subcritical" ? roots[roots.length - 1] : roots[0],
    ambiguous: normal.ambiguousRoots,
  };
}

function headResidual(upstream: State, downstream: State, length: number, options: Required<ProfileOptions>): number {
  const u = upstream.hydraulics;
  const d = downstream.hydraulics;
  let slope: number;
  switch (options.frictionMethod) {
    case "arithmetic":
      slope = u.frictionSlope / 2 + d.frictionSlope / 2;
      break;
    case "geometric":
      slope = Math.sqrt(u.frictionSlope) * Math.sqrt(d.frictionSlope);
      break;
    case "meanConveyance":
      slope = (u.discharge / (u.conveyance / 2 + d.conveyance / 2)) ** 2;
      break;
  }
  const velocityHeadChange = (d.alpha * d.velocity ** 2 - u.alpha * u.velocity ** 2) / (2 * GRAVITY);
  const coefficient = velocityHeadChange > 0 ? options.contractionCoefficient : options.expansionCoefficient;
  return (upstream.stage - downstream.stage) - velocityHeadChange - length * slope -
    coefficient * Math.abs(velocityHeadChange);
}

/** Bisect when a secant step would leave the bracket or hug an endpoint. */
function refine(
  evaluate: (stage: number) => number,
  left: Sample,
  right: Sample,
  onBranch: (stage: number) => boolean,
  countIteration: () => void,
): Sample | undefined {
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const width = right.stage - left.stage;
    if (width <= STAGE_TOLERANCE) {
      const [best, other] = Math.abs(left.residual) < Math.abs(right.residual) ? [left, right] : [right, left];
      if (onBranch(best.stage) && Math.abs(best.residual) <= HEAD_TOLERANCE) return best;
      if (onBranch(other.stage) && Math.abs(other.residual) <= HEAD_TOLERANCE) return other;
    }
    const secant = left.stage - left.residual * width / (right.residual - left.residual);
    const stage = secant > left.stage + width / 4 && secant < right.stage - width / 4
      ? secant : left.stage + width / 2;
    if (stage <= left.stage || stage >= right.stage) break;
    countIteration();
    const residual = evaluate(stage);
    if (!Number.isFinite(residual)) break;
    if (residual === 0) return { stage, residual };
    const sameSign = Math.sign(residual) === Math.sign(left.residual);
    if (sameSign) left = { stage, residual };
    else right = { stage, residual };
  }
  return undefined;
}

function wetStart(section: Section): number {
  // A point below the first sloping or horizontal bed segment can be dry.
  let start = Infinity;
  for (let i = 1; i < section.points.length; i++) {
    const a = section.points[i - 1];
    const b = section.points[i];
    if (a.s < b.s) start = Math.min(start, a.z, b.z);
  }
  return start;
}

function solveBranch(
  station: Station,
  branch: ProfileBranch,
  predictedStage: number,
  fromCritical: boolean,
  discharge: number,
  evaluate: (stage: number) => number,
  countIteration: () => void,
): Sample | undefined {
  const { critical, geometry, maxStage } = station;
  if (critical.unresolved) return undefined;
  const deep = branch === "subcritical";
  const minima = critical.minima.map(({ stage }) => stage);
  const wet = wetStart(geometry.section);
  const nearestMinimum = minima.reduce((best, stage) =>
    Math.abs(stage - predictedStage) < Math.abs(best - predictedStage) ? stage : best);
  const startAtMinimum = fromCritical || minima.length === 1;
  const anchor = startAtMinimum ? nearestMinimum : Math.min(maxStage, predictedStage);
  const low = startAtMinimum && deep ? anchor : (minima.filter((stage) => stage < anchor).at(-1) ?? wet);
  const high = startAtMinimum && !deep ? anchor : (minima.find((stage) => stage > anchor) ?? maxStage);
  if (!(low < high) || anchor <= wet) return undefined;
  const sign = branchSign(branch);
  const onBranch = (stage: number) => stage > wet && !minima.includes(stage) &&
    Math.sign(energySlope(station, stateAt(station, stage, discharge))) === sign;
  if (!startAtMinimum && !onBranch(anchor)) return undefined;

  const stages = new Set<number>([anchor, Math.max(low, Math.min(high, predictedStage)), low, high, ...station.stageBreaks]);
  // Probe close to energy minima and on both sides of geometry breaks.
  const breaks = [low, ...station.stageBreaks.filter((stage) => stage > low && stage < high), high];
  for (let j = 1; j < breaks.length; j++) {
    const left = breaks[j - 1];
    const right = breaks[j];
    for (let i = 1; i < 24; i++) stages.add(left + (right - left) * i / 24);
    for (let fraction = 1 / 32; fraction >= 2 ** -40; fraction /= 2) {
      stages.add(left + (right - left) * fraction);
      stages.add(right - (right - left) * fraction);
    }
  }
  const ordered = [...stages].filter((stage) => stage > wet && stage >= low && stage <= high).sort((a, b) => a - b);
  const center = ordered.indexOf(anchor);
  // Stop at the first change of sign in either direction. A different root beyond that
  // turning point belongs to a different connected branch, even if its derivative agrees.
  let first = center;
  let last = center;
  const withinMinimumTolerance = (stage: number) => startAtMinimum && Math.abs(stage - anchor) <= STAGE_TOLERANCE;
  const connected = (stage: number) => withinMinimumTolerance(stage) || onBranch(stage);
  const continuous = (left: number, right: number) =>
    !station.energyBreaks.some((stage) => left <= stage && stage < right);
  while (first > 0 && continuous(ordered[first - 1], ordered[first]) && connected(ordered[first - 1])) first--;
  while (last + 1 < ordered.length && continuous(ordered[last], ordered[last + 1]) && connected(ordered[last + 1])) last++;
  // Include the first opposite-sign sample as a bracket limit only on a continuous energy curve.
  if (first > 0 && continuous(ordered[first - 1], ordered[first])) first--;
  if (last + 1 < ordered.length && continuous(ordered[last], ordered[last + 1])) last++;
  const samples = ordered.slice(first, last + 1);
  let best: Sample | undefined;
  let previous: Sample | undefined;
  const consider = (sample: Sample | undefined) => {
    if (sample && onBranch(sample.stage) &&
      (!best || Math.abs(sample.stage - predictedStage) < Math.abs(best.stage - predictedStage))) {
      best = sample;
    }
  };
  for (const stage of samples) {
    const residual = evaluate(stage);
    if (!Number.isFinite(residual)) {
      previous = undefined;
      continue;
    }
    if (residual === 0) consider({ stage, residual });
    if (previous && previous.residual !== 0 && residual !== 0 && Math.sign(previous.residual) !== Math.sign(residual)) {
      consider(refine(evaluate, previous, { stage, residual }, onBranch, countIteration));
    }
    previous = { stage, residual };
  }
  return best;
}

/** A midpoint in physical chainage with the same geometry interpolation as reach sampling. */
export function profileMidpoint(a: ReachSection, b: ReachSection): ReachSection | undefined {
  const [u, d] = a.chainage < b.chainage ? [a, b] : [b, a];
  const length = d.chainage - u.chainage;
  const chainage = u.chainage + length / 2;
  if (chainage <= u.chainage || chainage >= d.chainage ||
    u.section.points.length !== d.section.points.length || u.section.roughness.length !== d.section.roughness.length) {
    return undefined;
  }
  const midpoint = interpolateReach([u.section, d.section], [length], length / 2)[1];
  return { ...midpoint, chainage };
}

function marchInterval(
  from: Station,
  to: Station,
  known: State,
  input: ProfileInput,
  options: Required<ProfileOptions>,
  subdivisions: number,
  countIteration: () => void,
): Step | undefined {
  const upstream = from.geometry.chainage < to.geometry.chainage;
  const length = Math.abs(from.geometry.chainage - to.geometry.chainage);
  const evaluate = (stage: number) => {
    const trial = stateAt(to, stage, input.discharge);
    return upstream ? headResidual(known, trial, length, options) : headResidual(trial, known, length, options);
  };
  const root = solveBranch(to, input.regime, to.invert + known.hydraulics.depth,
    atCriticalMinimum(from, known.stage), input.discharge, evaluate, countIteration);
  if (root) return { state: stateAt(to, root.stage, input.discharge), residual: root.residual, subdivided: false };
  if (subdivisions === 0) return undefined;
  const geometry = profileMidpoint(from.geometry, to.geometry);
  if (!geometry) return undefined;
  const midpoint = stationAt(geometry, input.discharge);
  const first = marchInterval(from, midpoint, known, input, options, subdivisions - 1, countIteration);
  const second = first && marchInterval(midpoint, to, first.state, input, options, subdivisions - 1, countIteration);
  return second && { ...second, subdivided: true };
}

function profileRow(
  station: Station,
  state: State,
  regime: ProfileRow["regime"],
  flags: readonly ProfileFlag[],
  iterations: number,
  residual: number | null,
): ProfileRow {
  const { critical } = station;
  const { hydraulics } = state;
  return {
    chainage: station.geometry.chainage,
    discharge: hydraulics.discharge,
    minBedElevation: station.invert,
    waterSurface: state.stage,
    criticalWaterSurface: critical.globalMinimum.stage,
    energyElevation: hydraulics.energyElevation,
    frictionSlope: hydraulics.frictionSlope,
    channelVelocity: hydraulics.channel.velocity,
    flowArea: hydraulics.area,
    topWidth: hydraulics.topWidth,
    channelFroude: hydraulics.channel.froude,
    specificForce: hydraulics.specificForce,
    regime,
    flags: [
      ...flags,
      ...(critical.multipleMinima ? ["multipleCriticalMinima" as const] : []),
      ...(critical.unresolved ? ["unresolvedCritical" as const] : []),
      ...(critical.endpointMinimum ? ["criticalAtSectionLimit" as const] : []),
    ],
    iterations,
    residual,
  };
}

export function validateProfileChainages(reach: readonly ReachSection[]): void {
  if (reach.length === 0 || reach.some(({ chainage }, i) =>
    !Number.isFinite(chainage) || (i > 0 && (chainage <= reach[i - 1].chainage ||
      !Number.isFinite(chainage - reach[i - 1].chainage))))) {
    throw new RangeError("Profile requires finite, increasing downstream chainages");
  }
}

/** Solve steady positive flow at the supplied stations in increasing downstream chainage. */
export function solveProfile(reach: readonly ReachSection[], input: ProfileInput): ProfileResult {
  validateProfileChainages(reach);
  const options: Required<ProfileOptions> = {
    frictionMethod: input.frictionMethod ?? "arithmetic",
    contractionCoefficient: input.contractionCoefficient ?? 0.1,
    expansionCoefficient: input.expansionCoefficient ?? 0.3,
  };
  for (const coefficient of [options.contractionCoefficient, options.expansionCoefficient]) {
    if (!Number.isFinite(coefficient) || coefficient < 0) throw new RangeError("Invalid velocity-head loss coefficient");
  }
  const stations = reach.map((geometry) => stationAt(geometry, input.discharge));
  const deep = input.regime === "subcritical";
  if (deep) stations.reverse();
  const initial = stations[0];
  const boundary = boundaryStage(initial, input.boundary, input.discharge, input.regime);
  const initialState = stateAt(initial, boundary.stage, input.discharge);
  const atCritical = atCriticalMinimum(initial, boundary.stage);
  const localSign = atCritical ? 0 : Math.sign(energySlope(initial, initialState));
  const incompatible = !atCritical && localSign !== branchSign(input.regime);
  if (incompatible && !initial.critical.multipleMinima && !initial.critical.unresolved) {
    throw new RangeError("Boundary stage is on the opposite branch");
  }
  const initialFlags: ProfileFlag[] = ["boundary"];
  if (boundary.ambiguous) initialFlags.push("ambiguousNormalBoundary");
  if (incompatible || initial.critical.unresolved) initialFlags.push("unresolvedBranch");
  const localRegime = localSign > 0 ? "subcritical" : localSign < 0 ? "supercritical" : "critical";
  const rows = [profileRow(initial, initialState, localRegime, initialFlags, 0, null)];

  let known = initialState;
  let afterFallback = false;
  let branchLost = incompatible || initial.critical.unresolved;
  for (let i = 1; i < stations.length; i++) {
    const from = stations[i - 1];
    const to = stations[i];
    let iterations = 0;
    const countIteration = () => { iterations++; };
    const step = branchLost ? undefined : marchInterval(from, to, known, input, options, MAX_SUBDIVISIONS, countIteration);
    const flags: ProfileFlag[] = afterFallback ? ["afterCriticalFallback"] : [];
    if (step) {
      flags.push("solved");
      if (step.subdivided) flags.push("subdivided");
      known = step.state;
      rows.push(profileRow(to, known, input.regime, flags, iterations, step.residual));
    } else {
      const fallback = stateAt(to, to.critical.globalMinimum.stage, input.discharge);
      const length = Math.abs(to.geometry.chainage - from.geometry.chainage);
      const residual = deep ? headResidual(fallback, known, length, options) : headResidual(known, fallback, length, options);
      flags.push("criticalFallback", "unresolvedBranch");
      branchLost ||= from.critical.multipleMinima || to.critical.multipleMinima || to.critical.unresolved;
      rows.push(profileRow(to, fallback, "critical", flags, iterations, residual));
      known = fallback;
      afterFallback = true;
    }
  }

  let boundaryComparison: ProfileBoundaryComparison | undefined;
  if (input.secondBoundary) {
    const last = rows[rows.length - 1];
    const second = boundaryStage(stations[stations.length - 1], input.secondBoundary, input.discharge, input.regime);
    // Check that a supplied stage lies within the surveyed wet section.
    stateAt(stations[stations.length - 1], second.stage, input.discharge);
    const difference = last.waterSurface - second.stage;
    boundaryComparison = {
      chainage: last.chainage,
      suppliedWaterSurface: second.stage,
      computedWaterSurface: last.waterSurface,
      difference,
      agrees: Math.abs(difference) <= STAGE_TOLERANCE,
      ambiguousNormalBoundary: second.ambiguous,
    };
  }
  if (deep) rows.reverse();
  return { rows, frictionMethod: options.frictionMethod, boundaryComparison };
}
