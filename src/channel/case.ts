import {
  interpolateReach, rectangularSection, SectionRangeError, trapezoidalSection, validateSection,
  type ReachSection, type Section, type SectionErrorCode,
} from "./geometry";
import type { ProfileBoundary, ProfileOptions } from "./profile";

interface PrismaticDimensions {
  readonly kind: "prismatic";
  readonly baseWidth: number;
  readonly wallHeight: number;
  readonly n: number;
}

export type PrismaticGeometry = PrismaticDimensions & (
  | { readonly shape: "rectangular" }
  | { readonly shape: "trapezoidal"; readonly leftSlope: number; readonly rightSlope: number }
);

export type SurveyedSection = Section & {
  readonly chainage?: number;
  /** Downstream length from the preceding section, when using relative distances. */
  readonly length?: number;
};

export interface SurveyedGeometry {
  readonly kind: "surveyed";
  readonly sections: readonly SurveyedSection[];
}

export type ChannelBed =
  | {
    readonly kind: "sectionElevations";
    /** Invert at each station. Omit for surveyed points already on the elevation datum. */
    readonly elevations?: readonly number[];
    /** Used with prismatic geometry. Surveyed geometry supplies its own station distances. */
    readonly downstreamLengths?: readonly number[];
  }
  | {
    readonly kind: "reaches";
    readonly upstreamInvert: number;
    /** Positive slope drops the bed downstream. Surveyed reaches coincide with section intervals. */
    readonly reaches: readonly { readonly length: number; readonly slope: number }[];
  };

type ChannelBoundaries =
  | { readonly regime: "subcritical"; readonly boundaries: { readonly downstream: ProfileBoundary; readonly upstream?: ProfileBoundary } }
  | { readonly regime: "supercritical"; readonly boundaries: { readonly upstream: ProfileBoundary; readonly downstream?: ProfileBoundary } }
  | { readonly regime: "mixed"; readonly boundaries: { readonly upstream: ProfileBoundary; readonly downstream: ProfileBoundary } };

export type ChannelCase = ChannelBoundaries & {
  readonly kind: "channel-profile";
  readonly version: 1;
  readonly name: string;
  readonly geometry: PrismaticGeometry | SurveyedGeometry;
  readonly bed: ChannelBed;
  readonly spacing: number;
  readonly discharges: readonly number[];
  readonly solver: ProfileOptions;
  readonly provenance: string;
};

export type ChannelCaseErrorCode = SectionErrorCode
  | "CASE_JSON" | "CASE_OBJECT" | "CASE_UNKNOWN_KEY" | "CASE_KIND" | "CASE_VERSION"
  | "CASE_STRING" | "CASE_FINITE" | "CASE_POSITIVE" | "CASE_NONNEGATIVE"
  | "CASE_ARRAY" | "CASE_LENGTH" | "CASE_CHOICE" | "CASE_REQUIRED" | "CASE_CHAINAGE";

export class ChannelCaseRangeError extends RangeError {
  constructor(readonly code: ChannelCaseErrorCode, readonly path: string, message: string) {
    super(`${path} ${message}`);
  }
}

function fail(path: string, code: ChannelCaseErrorCode, message: string): never {
  throw new ChannelCaseRangeError(code, path, message);
}

type Obj = Record<string, unknown>;
function obj(value: unknown, path: string, keys: readonly string[]): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(path || "$", "CASE_OBJECT", "must be an object");
  }
  const object = value as Obj;
  for (const key of Object.keys(object)) {
    if (!keys.includes(key)) fail(path ? `${path}.${key}` : key, "CASE_UNKNOWN_KEY", "is unknown");
  }
  return object;
}

function str(value: unknown, path: string, nonempty = false): string {
  if (typeof value !== "string" || (nonempty && !value.trim())) {
    fail(path, "CASE_STRING", nonempty ? "must be a non-empty string" : "must be a string");
  }
  return value;
}

function num(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "CASE_FINITE", "must be finite");
  return value;
}

function positive(value: unknown, path: string): number {
  const n = num(value, path);
  if (n <= 0) fail(path, "CASE_POSITIVE", "must be positive");
  return n;
}

function nonnegative(value: unknown, path: string): number {
  const n = num(value, path);
  if (n < 0) fail(path, "CASE_NONNEGATIVE", "must be nonnegative");
  return n;
}

function array<T>(value: unknown, path: string, minLength: number, item: (value: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) fail(path, "CASE_ARRAY", "must be an array");
  if (value.length < minLength) fail(path, "CASE_LENGTH", `must contain at least ${minLength} entries`);
  return Array.from(value, (entry, index) => item(entry, `${path}[${index}]`));
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function geometryError(error: unknown, path: string): never {
  if (error instanceof SectionRangeError) fail(path, error.code, error.message);
  throw error;
}

function parseSurvey(value: unknown, path: string): SurveyedSection {
  const section = obj(value, path, ["chainage", "length", "points", "leftBank", "rightBank", "roughness"]);
  const points = array(section.points, `${path}.points`, 2, (value, path) => {
    const point = obj(value, path, ["s", "z"]);
    return { s: num(point.s, `${path}.s`), z: num(point.z, `${path}.z`) };
  });
  const roughness = array(section.roughness, `${path}.roughness`, 1, (value, path) => {
    const interval = obj(value, path, ["start", "end", "n"]);
    return { start: num(interval.start, `${path}.start`), end: num(interval.end, `${path}.end`), n: positive(interval.n, `${path}.n`) };
  });
  return {
    ...(section.chainage === undefined ? {} : { chainage: num(section.chainage, `${path}.chainage`) }),
    ...(section.length === undefined ? {} : { length: nonnegative(section.length, `${path}.length`) }),
    points, roughness,
    leftBank: num(section.leftBank, `${path}.leftBank`),
    rightBank: num(section.rightBank, `${path}.rightBank`),
  };
}

function parseGeometry(value: unknown): ChannelCase["geometry"] {
  const { kind } = obj(value, "geometry",
    ["kind", "shape", "baseWidth", "wallHeight", "n", "leftSlope", "rightSlope", "sections"]);
  if (kind === "surveyed") {
    const survey = obj(value, "geometry", ["kind", "sections"]);
    return { kind, sections: array(survey.sections, "geometry.sections", 2, parseSurvey) };
  }
  if (kind !== "prismatic") fail("geometry.kind", "CASE_CHOICE", "must be prismatic or surveyed");
  const keys = ["kind", "shape", "baseWidth", "wallHeight", "n"];
  const geometry = value as Obj;
  const shape = geometry.shape;
  if (shape !== "rectangular" && shape !== "trapezoidal") {
    fail("geometry.shape", "CASE_CHOICE", "must be rectangular or trapezoidal");
  }
  obj(value, "geometry", shape === "rectangular" ? keys : [...keys, "leftSlope", "rightSlope"]);
  const dimensions = {
    kind, baseWidth: shape === "rectangular" ? positive(geometry.baseWidth, "geometry.baseWidth")
      : nonnegative(geometry.baseWidth, "geometry.baseWidth"),
    wallHeight: positive(geometry.wallHeight, "geometry.wallHeight"),
    n: positive(geometry.n, "geometry.n"),
  } as const;
  return shape === "rectangular" ? { ...dimensions, shape } : {
    ...dimensions, shape,
    leftSlope: nonnegative(geometry.leftSlope, "geometry.leftSlope"),
    rightSlope: nonnegative(geometry.rightSlope, "geometry.rightSlope"),
  };
}

function parseBed(value: unknown): ChannelBed {
  const bed = obj(value, "bed", ["kind", "elevations", "downstreamLengths", "upstreamInvert", "reaches"]);
  if (bed.kind === "sectionElevations") {
    obj(value, "bed", ["kind", "elevations", "downstreamLengths"]);
    return {
      kind: bed.kind,
      ...(bed.elevations === undefined ? {} : { elevations: array(bed.elevations, "bed.elevations", 2, num) }),
      ...(bed.downstreamLengths === undefined ? {} : {
        downstreamLengths: array(bed.downstreamLengths, "bed.downstreamLengths", 1, positive),
      }),
    };
  }
  if (bed.kind === "reaches") {
    obj(value, "bed", ["kind", "upstreamInvert", "reaches"]);
    return {
      kind: bed.kind, upstreamInvert: num(bed.upstreamInvert, "bed.upstreamInvert"),
      reaches: array(bed.reaches, "bed.reaches", 1, (value, path) => {
        const reach = obj(value, path, ["length", "slope"]);
        return { length: positive(reach.length, `${path}.length`), slope: num(reach.slope, `${path}.slope`) };
      }),
    };
  }
  fail("bed.kind", "CASE_CHOICE", "must be sectionElevations or reaches");
}

function parseBoundary(value: unknown, path: string): ProfileBoundary | undefined {
  if (value === undefined) return undefined;
  const { kind, stage, slope } = obj(value, path, ["kind", "stage", "slope"]);
  switch (kind) {
    case "stage":
      obj(value, path, ["kind", "stage"]);
      return { kind, stage: num(stage, `${path}.stage`) };
    case "normal":
      obj(value, path, ["kind", "slope"]);
      return { kind, slope: positive(slope, `${path}.slope`) };
    case "critical":
      obj(value, path, ["kind"]);
      return { kind };
    default:
      fail(`${path}.kind`, "CASE_CHOICE", "must be stage, normal or critical");
  }
}

function parseBoundaries(regime: unknown, value: unknown): ChannelBoundaries {
  const boundaries = obj(value, "boundaries", ["upstream", "downstream"]);
  const upstream = parseBoundary(boundaries.upstream, "boundaries.upstream");
  const downstream = parseBoundary(boundaries.downstream, "boundaries.downstream");
  if (regime !== "subcritical" && regime !== "supercritical" && regime !== "mixed") {
    fail("regime", "CASE_CHOICE", "must be subcritical, supercritical or mixed");
  }
  if (regime === "subcritical") {
    if (!downstream) fail("boundaries.downstream", "CASE_REQUIRED", "is required for subcritical flow");
    return { regime, boundaries: { downstream, ...(upstream && { upstream }) } };
  }
  if (!upstream) fail("boundaries.upstream", "CASE_REQUIRED", `is required for ${regime} flow`);
  if (regime === "supercritical") return { regime, boundaries: { upstream, ...(downstream && { downstream }) } };
  if (!downstream) fail("boundaries.downstream", "CASE_REQUIRED", "is required for mixed flow");
  return { regime, boundaries: { upstream, downstream } };
}

function parseSolver(value: unknown): ProfileOptions {
  if (value === undefined) return {};
  const options = obj(value, "solver", ["frictionMethod", "contractionCoefficient", "expansionCoefficient"]);
  const method = options.frictionMethod;
  if (method !== undefined && method !== "arithmetic" && method !== "geometric" && method !== "meanConveyance") {
    fail("solver.frictionMethod", "CASE_CHOICE", "must be arithmetic, geometric or meanConveyance");
  }
  return {
    ...(method === undefined ? {} : { frictionMethod: method }),
    ...(options.contractionCoefficient === undefined ? {} : {
      contractionCoefficient: nonnegative(options.contractionCoefficient, "solver.contractionCoefficient"),
    }),
    ...(options.expansionCoefficient === undefined ? {} : {
      expansionCoefficient: nonnegative(options.expansionCoefficient, "solver.expansionCoefficient"),
    }),
  };
}

function decode(json: unknown): unknown {
  if (typeof json !== "string") return json;
  try { return JSON.parse(json) as unknown; }
  catch { fail("$", "CASE_JSON", "must be valid JSON"); }
}

/** Validate JSON text or parsed JSON and return a deeply frozen independent copy. */
export function parseChannelCase(json: unknown): ChannelCase {
  const root = obj(decode(json), "", [
    "kind", "version", "name", "geometry", "bed", "spacing", "discharges", "boundaries", "regime", "solver", "provenance",
  ]);
  if (root.kind !== "channel-profile") fail("kind", "CASE_KIND", "must be channel-profile");
  if (root.version !== 1) fail("version", "CASE_VERSION", "must be 1");
  const channelCase: ChannelCase = {
    kind: root.kind, version: root.version, name: str(root.name, "name", true),
    geometry: parseGeometry(root.geometry), bed: parseBed(root.bed), spacing: positive(root.spacing, "spacing"),
    discharges: array(root.discharges, "discharges", 1, positive),
    solver: parseSolver(root.solver), provenance: str(root.provenance, "provenance"),
    ...parseBoundaries(root.regime, root.boundaries),
  };
  const { sections } = prepareReach(channelCase);
  validateBoundaryStage(channelCase.boundaries.upstream, sections[0], "boundaries.upstream.stage");
  validateBoundaryStage(channelCase.boundaries.downstream, sections[sections.length - 1], "boundaries.downstream.stage");
  return freeze(channelCase);
}

export function serializeChannelCase(channelCase: ChannelCase): string {
  return JSON.stringify(channelCase, null, 2);
}

export function makePrismaticSection(geometry: PrismaticGeometry, invert: number): Section {
  const options = { baseWidth: geometry.baseWidth, height: geometry.wallHeight, n: geometry.n, invert };
  if (geometry.shape === "rectangular") return rectangularSection(options);
  const { leftSlope, rightSlope } = geometry;
  return trapezoidalSection({ ...options, leftSlope, rightSlope });
}

function validateBoundaryStage(boundary: ProfileBoundary | undefined, section: Section, path: string): void {
  if (boundary?.kind !== "stage") return;
  const { invert, maxStage } = validateSection(section);
  if (boundary.stage <= invert) fail(path, "SECTION_DRY_DISCHARGE", "must be above the section invert");
  if (boundary.stage > maxStage) fail(path, "SECTION_TOO_LOW", "must be at or below the lower section rim");
}

function surveyedDistances(sections: readonly SurveyedSection[]): { start: number; lengths: number[] } {
  const start = sections[0].chainage ?? 0;
  const absolute = sections[0].chainage !== undefined;
  let previous = start;
  const lengths: number[] = [];
  sections.forEach(({ chainage, length }, index) => {
    const path = `geometry.sections[${index}]`;
    if (absolute) {
      if (length !== undefined) fail(`${path}.length`, "CASE_UNKNOWN_KEY", "cannot be used with chainage");
      if (chainage === undefined) fail(`${path}.chainage`, "CASE_REQUIRED", "is required for absolute station positions");
      if (index > 0) lengths.push(positive(chainage - previous, `${path}.chainage`));
      previous = chainage;
    } else {
      if (chainage !== undefined) fail(`${path}.chainage`, "CASE_UNKNOWN_KEY", "cannot be used with relative lengths");
      if (index === 0) {
        if (length !== undefined && length !== 0) fail(`${path}.length`, "CASE_CHAINAGE", "must be zero at the first section");
      } else {
        if (length === undefined) fail(`${path}.length`, "CASE_REQUIRED", "is required after the first section");
        lengths.push(positive(length, `${path}.length`));
      }
    }
  });
  return { start, lengths };
}

function bedInverts(bed: ChannelBed, lengths: readonly number[], start: number): readonly number[] | undefined {
  if (bed.kind === "sectionElevations") {
    if (bed.elevations && bed.elevations.length !== lengths.length + 1) {
      fail("bed.elevations", "CASE_LENGTH", "must contain one invert per station");
    }
    return bed.elevations;
  }
  if (bed.reaches.length !== lengths.length) fail("bed.reaches", "CASE_LENGTH", "must contain one reach per station interval");
  const inverts = [bed.upstreamInvert];
  let chainage = start;
  bed.reaches.forEach(({ length, slope }, i) => {
    const stationLength = lengths[i];
    const end = chainage + stationLength;
    // A length computed by subtracting station positions has their precision.
    const roundoff = Number.EPSILON * Math.max(length, stationLength, Math.abs(chainage), Math.abs(end));
    if (Math.abs(length - stationLength) > roundoff) {
      fail(`bed.reaches[${i}].length`, "REACH_LENGTHS", "must match the surveyed station interval");
    }
    inverts.push(num(inverts[i] - stationLength * slope, `bed.reaches[${i}].slope`));
    chainage = end;
  });
  return inverts;
}

function surveyedAt(section: SurveyedSection, invert: number | undefined, index: number): Section {
  const path = `geometry.sections[${index}]`;
  const { points, leftBank, rightBank, roughness } = section;
  const surveyed = { points, leftBank, rightBank, roughness };
  try {
    const limits = validateSection(surveyed);
    const adjusted = invert === undefined || invert === limits.invert ? surveyed : {
      ...surveyed, points: points.map(({ s, z }) => ({ s, z: invert + (z - limits.invert) })),
    };
    const wet = validateSection(adjusted);
    if (wet.maxStage <= wet.invert) fail(`${path}.points`, "SECTION_TOO_LOW", "must allow a wet section below the rim");
    return adjusted;
  } catch (error) {
    if (error instanceof SectionRangeError) {
      const field = error.code === "SECTION_BANK_ORDER" ? "leftBank"
        : error.code === "SECTION_ROUGHNESS_COVERAGE" ? "roughness" : "points";
      geometryError(error, `${path}.${field}`);
    }
    throw error;
  }
}

function prepareReach({ geometry, bed, spacing }: ChannelCase) {
  let start = 0;
  let lengths: readonly number[];
  let sections: Section[];
  if (geometry.kind === "prismatic") {
    if (bed.kind === "reaches") {
      lengths = bed.reaches.map(({ length }) => length);
    } else {
      if (!bed.downstreamLengths) fail("bed.downstreamLengths", "CASE_REQUIRED", "is required for prismatic section elevations");
      lengths = bed.downstreamLengths;
    }
    const inverts = bedInverts(bed, lengths, start);
    if (!inverts) fail("bed.elevations", "CASE_REQUIRED", "is required for prismatic section elevations");
    sections = inverts.map((invert) => {
      try { return makePrismaticSection(geometry, invert); }
      catch (error) { geometryError(error, "geometry"); }
    });
  } else {
    if (bed.kind === "sectionElevations" && bed.downstreamLengths !== undefined) {
      fail("bed.downstreamLengths", "CASE_UNKNOWN_KEY", "is supplied by the surveyed sections");
    }
    ({ start, lengths } = surveyedDistances(geometry.sections));
    const inverts = bedInverts(bed, lengths, start);
    sections = geometry.sections.map((section, i) => {
      const previous = geometry.sections[i - 1];
      if (previous && (section.points.length !== previous.points.length || section.roughness.length !== previous.roughness.length)) {
        fail(`geometry.sections[${i}]`, "REACH_TOPOLOGY", "must match the preceding section's point and roughness interval counts");
      }
      return surveyedAt(section, inverts?.[i], i);
    });
  }
  let chainage = start;
  let count = 1;
  for (const length of lengths) {
    const end = chainage + length;
    if (!Number.isFinite(end) || end <= chainage) fail("bed", "REACH_LENGTHS", "must produce finite increasing chainages");
    chainage = end;
    count += Math.max(1, Math.ceil(length / spacing));
    if (count > 0xffffffff) fail("spacing", "REACH_SPACING", "would exceed the maximum array length");
  }
  return { start, lengths, sections };
}

/** Build the interpolated reach in increasing downstream chainage. */
export function buildReach(channelCase: ChannelCase): ReachSection[] {
  const { start, lengths, sections } = prepareReach(channelCase);
  try {
    const reach = interpolateReach(sections, lengths, channelCase.spacing);
    if (!start) return reach;
    return reach.map((row, index) => {
      const chainage = start + row.chainage;
      if (!Number.isFinite(chainage) || (index > 0 && chainage <= start + reach[index - 1].chainage)) {
        fail("spacing", "REACH_SPACING", "must produce finite distinct chainages");
      }
      return { ...row, chainage };
    });
  } catch (error) {
    geometryError(error, error instanceof SectionRangeError && error.code === "REACH_SPACING" ? "spacing" : "geometry");
  }
}
