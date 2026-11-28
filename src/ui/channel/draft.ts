import type { ChannelCase, FrictionMethod, ProfileBoundary } from "../../channel";

type BoundaryDraft = { implicit?: boolean; kind: ProfileBoundary["kind"] | ""; stage: string; slope: string };
type PointDraft = { s: string; z: string };
type RoughnessDraft = { start: string; end: string; n: string };
type ReachDraft = { length: string; slope: string };

export interface SectionDraft {
  position: string;
  leftBank: string;
  rightBank: string;
  points: PointDraft[];
  roughness: RoughnessDraft[];
}

export interface ChannelDraft {
  name: string;
  provenance: string;
  geometry: ChannelCase["geometry"]["kind"];
  shape: "rectangular" | "trapezoidal";
  baseWidth: string;
  wallHeight: string;
  n: string;
  leftSlope: string;
  rightSlope: string;
  positions: "absolute" | "relative";
  sections: SectionDraft[];
  bed: ChannelCase["bed"]["kind"];
  surveyDatum: boolean;
  upstreamInvert: string;
  reaches: ReachDraft[];
  stations: { length: string; elevation: string }[];
  firstElevation: string;
  spacing: string;
  discharges: { value: string }[];
  regime: ChannelCase["regime"];
  upstream: BoundaryDraft;
  downstream: BoundaryDraft;
  friction: FrictionMethod | "";
  contraction: string;
  expansion: string;
}

export function blankSection(pointCount = 2, intervalCount = 1): SectionDraft {
  return {
    position: "", leftBank: "", rightBank: "",
    points: Array.from({ length: pointCount }, () => ({ s: "", z: "" })),
    roughness: Array.from({ length: intervalCount }, () => ({ start: "", end: "", n: "" })),
  };
}

export function channelDraft(channelCase?: ChannelCase): ChannelDraft {
  const draft: ChannelDraft = {
    name: "", provenance: "", geometry: "prismatic", shape: "rectangular",
    baseWidth: "", wallHeight: "", n: "", leftSlope: "", rightSlope: "",
    positions: "absolute", sections: [blankSection(), blankSection()],
    bed: "reaches", surveyDatum: true, upstreamInvert: "", reaches: [{ length: "", slope: "" }],
    firstElevation: "", stations: [{ length: "", elevation: "" }], spacing: "",
    discharges: [{ value: "" }], regime: "subcritical", upstream: boundaryDraft(),
    downstream: { ...boundaryDraft(), kind: "stage", implicit: true },
    friction: "", contraction: "", expansion: "",
  };
  if (!channelCase) return draft;
  const { name, provenance, geometry, bed, spacing, discharges, boundaries, regime, solver } = channelCase;
  Object.assign(draft, {
    name, provenance, geometry: geometry.kind, bed: bed.kind, spacing: String(spacing),
    discharges: discharges.map((value) => ({ value: String(value) })), regime,
    upstream: boundaryDraft(boundaries.upstream), downstream: boundaryDraft(boundaries.downstream),
    friction: solver.frictionMethod ?? "", contraction: textNumber(solver.contractionCoefficient),
    expansion: textNumber(solver.expansionCoefficient),
  });
  if (geometry.kind === "prismatic") {
    const { shape, baseWidth, wallHeight, n } = geometry;
    Object.assign(draft, { shape, baseWidth: String(baseWidth), wallHeight: String(wallHeight), n: String(n) });
    if (shape === "trapezoidal") {
      draft.leftSlope = String(geometry.leftSlope);
      draft.rightSlope = String(geometry.rightSlope);
    }
  } else {
    draft.positions = geometry.sections[0].chainage === undefined ? "relative" : "absolute";
    draft.sections = geometry.sections.map(({ chainage, length, leftBank, rightBank, points, roughness }) => ({
      position: textNumber(chainage ?? length), leftBank: String(leftBank), rightBank: String(rightBank),
      points: points.map(({ s, z }) => ({ s: String(s), z: String(z) })),
      roughness: roughness.map(({ start, end, n }) => ({ start: String(start), end: String(end), n: String(n) })),
    }));
  }
  if (bed.kind === "reaches") {
    draft.upstreamInvert = String(bed.upstreamInvert);
    draft.reaches = bed.reaches.map(({ length, slope }) => ({ length: String(length), slope: String(slope) }));
  } else {
    draft.surveyDatum = bed.elevations === undefined;
    draft.firstElevation = textNumber(bed.elevations?.[0]);
    draft.stations = (bed.elevations?.slice(1) ?? []).map((elevation, index) => ({
      length: textNumber(bed.downstreamLengths?.[index]), elevation: String(elevation),
    }));
  }
  return draft;
}

function textNumber(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

function boundaryDraft(boundary?: ProfileBoundary): BoundaryDraft {
  return {
    kind: boundary?.kind ?? "", stage: boundary?.kind === "stage" ? String(boundary.stage) : "",
    slope: boundary?.kind === "normal" ? String(boundary.slope) : "",
  };
}

export function numberValue(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

function optionalNumber(text: string): number | undefined {
  return text.trim() === "" ? undefined : numberValue(text);
}

function boundaryValue(draft: BoundaryDraft) {
  if (draft.kind === "stage") return { kind: draft.kind, stage: numberValue(draft.stage) };
  if (draft.kind === "normal") return { kind: draft.kind, slope: numberValue(draft.slope) };
  return draft.kind ? { kind: draft.kind } : undefined;
}

function geometryValue(draft: ChannelDraft) {
  if (draft.geometry === "prismatic") {
    return {
      kind: draft.geometry, shape: draft.shape, baseWidth: numberValue(draft.baseWidth),
      wallHeight: numberValue(draft.wallHeight), n: numberValue(draft.n),
      ...(draft.shape === "trapezoidal" && {
        leftSlope: numberValue(draft.leftSlope), rightSlope: numberValue(draft.rightSlope),
      }),
    };
  }
  return {
    kind: draft.geometry,
    sections: draft.sections.map(({ position, leftBank, rightBank, points, roughness }) => ({
      ...(draft.positions === "absolute" ? { chainage: numberValue(position) } : { length: optionalNumber(position) }),
      leftBank: numberValue(leftBank), rightBank: numberValue(rightBank),
      points: points.map(({ s, z }) => ({ s: numberValue(s), z: numberValue(z) })),
      roughness: roughness.map(({ start, end, n }) => ({ start: numberValue(start), end: numberValue(end), n: numberValue(n) })),
    })),
  };
}

function bedValue(draft: ChannelDraft) {
  if (draft.bed === "reaches") {
    return {
      kind: draft.bed, upstreamInvert: numberValue(draft.upstreamInvert),
      reaches: draft.reaches.map(({ length, slope }) => ({ length: numberValue(length), slope: numberValue(slope) })),
    };
  }
  const surveyed = draft.geometry === "surveyed";
  return {
    kind: draft.bed,
    ...(!(surveyed && draft.surveyDatum) && {
      elevations: [numberValue(draft.firstElevation), ...draft.stations.slice(0, surveyed ? draft.sections.length - 1 : undefined).map(({ elevation }) => numberValue(elevation))],
    }),
    ...(!surveyed && { downstreamLengths: draft.stations.map(({ length }) => numberValue(length)) }),
  };
}

/** Keep incomplete numeric entries invalid until the shared parser reports their path. */
export function channelInput(draft: ChannelDraft): unknown {
  return {
    kind: "channel-profile", version: 1, name: draft.name, provenance: draft.provenance,
    geometry: geometryValue(draft), bed: bedValue(draft), spacing: numberValue(draft.spacing),
    discharges: draft.discharges.map(({ value }) => numberValue(value)), regime: draft.regime,
    boundaries: { upstream: boundaryValue(draft.upstream), downstream: boundaryValue(draft.downstream) },
    solver: {
      frictionMethod: draft.friction || undefined, contractionCoefficient: optionalNumber(draft.contraction),
      expansionCoefficient: optionalNumber(draft.expansion),
    },
  };
}
