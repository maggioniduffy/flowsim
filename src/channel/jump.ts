import { criticalStage, normalStage } from "./depths";
import { SectionRangeError, validateSection, type ReachSection } from "./geometry";
import {
  profileMidpoint, solveProfile, validateProfileChainages, type ProfileBoundary, type ProfileBranch, type ProfileOptions,
  type ProfileResult, type ProfileRow,
} from "./profile";

const FORCE_TOLERANCE = 1e-5;
const CONTROL_STAGE_TOLERANCE = 1e-6;
const MAX_REFINEMENTS = 80;

export interface MixedProfileInput extends ProfileOptions {
  readonly discharge: number;
  readonly upstreamBoundary: ProfileBoundary;
  readonly downstreamBoundary: ProfileBoundary;
}

export interface CriticalControl {
  readonly chainage: number;
  readonly criticalWaterSurface: number;
  readonly upstreamNormalWaterSurface: number;
  readonly downstreamNormalWaterSurface: number;
}

export interface HydraulicJump {
  readonly chainage: number;
  readonly upstream: ProfileRow;
  readonly downstream: ProfileRow;
  readonly headLoss: number;
  readonly normalizedForceMismatch: number;
}

export type MixedProfileUnresolvedReason =
  | "noOverlap"
  | "noCrossing"
  | "multipleCrossings"
  | "nonUniqueCrossing"
  | "refinementFailed"
  | "inadmissibleJump"
  | "multipleCriticalControls"
  | "criticalControlUnresolved";

interface MixedProfileSweeps {
  readonly supercritical: ProfileResult;
  readonly subcritical: ProfileResult;
  /** Interior controls identified by the normal-depth straddle on a mild-to-steep slope break. */
  readonly criticalControls: readonly CriticalControl[];
}

export type MixedProfileResult = MixedProfileSweeps & (
  | { readonly status: "resolved"; readonly jump: HydraulicJump; readonly rows: readonly ProfileRow[] }
  | { readonly status: "controlled"; readonly rows: readonly ProfileRow[] }
  | { readonly status: "unresolved"; readonly reason: MixedProfileUnresolvedReason }
);

interface ForceSample {
  readonly index: number;
  readonly shallow: ProfileRow;
  readonly deep: ProfileRow;
  readonly difference: number;
}

interface Crossing {
  readonly from: ForceSample;
  readonly to: ForceSample;
  readonly zeros: readonly ForceSample[];
}

function comparable(row: ProfileRow, branch: ProfileBranch): boolean {
  return row.regime === branch && Number.isFinite(row.specificForce) &&
    !row.flags.includes("afterCriticalFallback") && !row.flags.includes("unresolvedCritical") &&
    !row.flags.includes("criticalAtSectionLimit") && !row.flags.includes("unresolvedBranch");
}

function sample(index: number, shallow: ProfileRow, deep: ProfileRow): ForceSample | undefined {
  if (!comparable(shallow, "supercritical") || !comparable(deep, "subcritical")) return undefined;
  return { index, shallow, deep, difference: shallow.specificForce - deep.specificForce };
}

function findCrossings(supercritical: ProfileResult, subcritical: ProfileResult) {
  const crossings: Crossing[] = [];
  const endpoints: ForceSample[] = [];
  const samples = supercritical.rows.map((shallow, index) => sample(index, shallow, subcritical.rows[index]));
  const endpointIndices = new Set<number>();
  for (const [index, current] of samples.entries()) {
    if (!current || forceMismatch(current) > FORCE_TOLERANCE || jumpHeadLoss(current) === undefined) continue;
    const before = samples[index - 1];
    const after = samples[index + 1];
    // An isolated downstream match needs positive force difference immediately upstream.
    // An isolated upstream match needs negative difference immediately downstream.
    if ((!before && after && after.difference < 0 && forceMismatch(after) > FORCE_TOLERANCE) ||
      (!after && before && before.difference > 0 && forceMismatch(before) > FORCE_TOLERANCE)) {
      endpoints.push(current);
      endpointIndices.add(index);
    }
  }

  let previous: ForceSample | undefined;
  let zeros: ForceSample[] = [];
  let overlap = false;
  for (const [index, current] of samples.entries()) {
    if (!current || endpointIndices.has(index)) {
      previous = undefined;
      zeros = [];
      continue;
    }
    overlap ||= samples[index - 1] !== undefined || samples[index + 1] !== undefined;
    if (current.difference === 0) {
      zeros.push(current);
      continue;
    }
    if (previous && Math.sign(previous.difference) !== Math.sign(current.difference)) {
      crossings.push({ from: previous, to: current, zeros });
    }
    previous = current;
    zeros = [];
  }
  return { crossings, endpoints, overlap };
}

function forceMismatch({ shallow, deep, difference }: ForceSample): number {
  return Math.abs(difference) / Math.max(shallow.specificForce, deep.specificForce);
}

function jumpHeadLoss({ shallow, deep }: ForceSample): number | undefined {
  const loss = shallow.energyElevation - deep.energyElevation;
  return loss > 0 && shallow.waterSurface < deep.waterSurface ? loss : undefined;
}

function refineCrossing(reach: readonly ReachSection[], crossing: Crossing, input: MixedProfileInput) {
  const { from, to } = crossing;
  let left = reach[from.index];
  let right = reach[to.index];
  const upstream = left;
  const downstream = right;
  // Hold the original marching brackets fixed while sampling the inserted section.
  const supercriticalBoundary = { kind: "stage", stage: from.shallow.waterSurface } as const;
  const subcriticalBoundary = { kind: "stage", stage: to.deep.waterSurface } as const;
  for (let i = 0; i < MAX_REFINEMENTS; i++) {
    const section = profileMidpoint(left, right);
    if (!section) return undefined;
    const shallow = solveProfile([upstream, section], {
      ...input, regime: "supercritical", boundary: supercriticalBoundary,
    }).rows[1];
    const deep = solveProfile([section, downstream], {
      ...input, regime: "subcritical", boundary: subcriticalBoundary,
    }).rows[0];
    const trial = sample(-1, shallow, deep);
    if (!trial) return undefined;
    if (forceMismatch(trial) <= FORCE_TOLERANCE) return trial;
    if (trial.difference > 0) left = section;
    else right = section;
  }
  return undefined;
}

function uniqueNormalWaterSurface(station: ReachSection, discharge: number, slope: number): number | undefined {
  try {
    const normal = normalStage(station.section, discharge, slope);
    return normal.ambiguousRoots ? undefined : normal.roots[0];
  } catch (error) {
    if (error instanceof SectionRangeError && error.code === "SECTION_TOO_LOW") return undefined;
    throw error;
  }
}

function checkCriticalControls(reach: readonly ReachSection[], discharge: number) {
  const controls: { index: number; control: CriticalControl }[] = [];
  const inverts = reach.map(({ section }) => validateSection(section).invert);
  for (let i = 1; i < reach.length - 1; i++) {
    const station = reach[i];
    const upstreamSlope = (inverts[i - 1] - inverts[i]) / (station.chainage - reach[i - 1].chainage);
    const downstreamSlope = (inverts[i] - inverts[i + 1]) / (reach[i + 1].chainage - station.chainage);
    if (!(upstreamSlope > 0 && downstreamSlope > upstreamSlope && Number.isFinite(downstreamSlope))) continue;
    const critical = criticalStage(station.section, discharge);
    if (critical.unresolved || critical.endpointMinimum || critical.multipleMinima) continue;
    const criticalWaterSurface = critical.globalMinimum.stage;
    const upstreamNormal = uniqueNormalWaterSurface(station, discharge, upstreamSlope);
    const downstreamNormal = uniqueNormalWaterSurface(station, discharge, downstreamSlope);
    if (upstreamNormal === undefined || downstreamNormal === undefined ||
      upstreamNormal - criticalWaterSurface <= CONTROL_STAGE_TOLERANCE ||
      criticalWaterSurface - downstreamNormal <= CONTROL_STAGE_TOLERANCE) continue;
    controls.push({
      index: i,
      control: {
        chainage: station.chainage,
        criticalWaterSurface,
        upstreamNormalWaterSurface: upstreamNormal,
        downstreamNormalWaterSurface: downstreamNormal,
      },
    });
  }
  return controls;
}

function solveControlledProfile(
  reach: readonly ReachSection[],
  input: MixedProfileInput,
  controls: ReturnType<typeof checkCriticalControls>,
): MixedProfileResult {
  const subcritical = solveProfile(reach.slice(0, controls[0].index + 1), {
    ...input, regime: "subcritical", boundary: { kind: "critical" }, secondBoundary: input.upstreamBoundary,
  });
  const supercritical = solveProfile(reach.slice(controls[controls.length - 1].index), {
    ...input, regime: "supercritical", boundary: { kind: "critical" }, secondBoundary: input.downstreamBoundary,
  });
  const sweeps = { supercritical, subcritical, criticalControls: controls.map(({ control }) => control) };
  if (controls.length > 1) return { ...sweeps, status: "unresolved", reason: "multipleCriticalControls" };
  const rows = [...subcritical.rows.slice(0, -1), ...supercritical.rows];
  if (rows.some((row) => row.flags.includes("unresolvedBranch"))) {
    return { ...sweeps, status: "unresolved", reason: "criticalControlUnresolved" };
  }
  return { ...sweeps, status: "controlled", rows };
}

/** Solve from an interior critical control, or combine the two boundary sweeps at a stationary jump. */
export function solveMixedProfile(reach: readonly ReachSection[], input: MixedProfileInput): MixedProfileResult {
  validateProfileChainages(reach);
  const controls = checkCriticalControls(reach, input.discharge);
  if (controls.length > 0) return solveControlledProfile(reach, input, controls);
  const supercritical = solveProfile(reach, { ...input, regime: "supercritical", boundary: input.upstreamBoundary });
  const subcritical = solveProfile(reach, { ...input, regime: "subcritical", boundary: input.downstreamBoundary });
  const sweeps = { supercritical, subcritical, criticalControls: [] };
  const unresolved = (reason: MixedProfileUnresolvedReason): MixedProfileResult => ({
    ...sweeps, status: "unresolved", reason,
  });
  const { crossings, endpoints, overlap } = findCrossings(supercritical, subcritical);
  if (!overlap) return unresolved("noOverlap");
  if (crossings.length + endpoints.length > 1) return unresolved("multipleCrossings");
  let match = endpoints[0];
  if (!match) {
    const crossing = crossings[0];
    if (!crossing || crossing.from.difference < 0) return unresolved("noCrossing");
    if (crossing.zeros.length > 1) return unresolved("nonUniqueCrossing");
    const refined = crossing.zeros[0] ?? refineCrossing(reach, crossing, input);
    if (!refined) return unresolved("refinementFailed");
    match = refined;
  }
  const { shallow: upstream, deep: downstream } = match;
  const headLoss = jumpHeadLoss(match);
  if (headLoss === undefined) return unresolved("inadmissibleJump");
  const { chainage } = upstream;
  return {
    ...sweeps,
    status: "resolved",
    jump: { chainage, upstream, downstream, headLoss, normalizedForceMismatch: forceMismatch(match) },
    rows: [
      ...supercritical.rows.filter((row) => row.chainage < chainage),
      upstream,
      downstream,
      ...subcritical.rows.filter((row) => row.chainage > chainage),
    ],
  };
}
