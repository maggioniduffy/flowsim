/** SI geometry with transverse stations increasing left to right when looking downstream. */
export interface SectionPoint {
  readonly s: number;
  readonly z: number;
}

export interface RoughnessInterval {
  readonly start: number;
  readonly end: number;
  readonly n: number;
}

export interface Section {
  readonly points: readonly SectionPoint[];
  readonly leftBank: number;
  readonly rightBank: number;
  /** Contiguous intervals covering the entire section. */
  readonly roughness: readonly RoughnessInterval[];
}

export type SectionErrorCode =
  | "SECTION_POINTS"
  | "SECTION_OVERHANG"
  | "SECTION_BANK_ORDER"
  | "SECTION_ROUGHNESS_N"
  | "SECTION_ROUGHNESS_COVERAGE"
  | "SECTION_DIMENSIONS"
  | "SECTION_STAGE"
  | "SECTION_TOO_LOW"
  | "SECTION_DISCHARGE"
  | "SECTION_DRY_DISCHARGE"
  | "REACH_LENGTHS"
  | "REACH_SPACING"
  | "REACH_TOPOLOGY";

export class SectionRangeError extends RangeError {
  constructor(readonly code: SectionErrorCode, message: string) {
    super(message);
  }
}

export interface RectangularSectionOptions {
  readonly baseWidth: number;
  readonly height: number;
  readonly invert: number;
  readonly n: number;
}

export interface TrapezoidalSectionOptions extends RectangularSectionOptions {
  readonly leftSlope: number;
  readonly rightSlope: number;
}

export type SectionProvenance =
  | { readonly kind: "surveyed"; readonly index: number }
  | { readonly kind: "interpolated"; readonly upstreamIndex: number; readonly downstreamIndex: number };

export interface ReachSection {
  readonly chainage: number;
  readonly section: Section;
  readonly provenance: SectionProvenance;
}

export interface SectionLimits {
  readonly invert: number;
  readonly maxStage: number;
}

/** Validate a section and return the elevation range used for stage calculations. */
export function validateSection(section: Section): SectionLimits {
  const { points, leftBank, rightBank, roughness } = section;
  if (points.length < 2) {
    throw new SectionRangeError("SECTION_POINTS", "A section needs at least two points");
  }

  let previousStation = -Infinity;
  let invert = Infinity;
  for (const { s, z } of points) {
    if (!Number.isFinite(s) || !Number.isFinite(z)) {
      throw new SectionRangeError("SECTION_POINTS", "Section stations and elevations must be finite");
    }
    if (s < previousStation) {
      throw new SectionRangeError("SECTION_OVERHANG", "Section stations must be nondecreasing");
    }
    previousStation = s;
    invert = Math.min(invert, z);
  }

  const left = points[0];
  const right = points[points.length - 1];
  if (!(left.s <= leftBank && leftBank < rightBank && rightBank <= right.s)) {
    throw new SectionRangeError("SECTION_BANK_ORDER", "Banks must be in left-to-right order within the section");
  }

  let nextStart = left.s;
  for (const { start, end, n } of roughness) {
    if (!Number.isFinite(n) || n <= 0) {
      throw new SectionRangeError("SECTION_ROUGHNESS_N", "Manning n must be finite and positive");
    }
    if (start !== nextStart || !(start < end && end <= right.s)) {
      throw new SectionRangeError("SECTION_ROUGHNESS_COVERAGE", "Roughness intervals must be ordered and contiguous");
    }
    nextStart = end;
  }
  if (nextStart !== right.s) {
    throw new SectionRangeError("SECTION_ROUGHNESS_COVERAGE", "Roughness intervals must cover the whole section");
  }
  return { invert, maxStage: Math.min(left.z, right.z) };
}

export function rectangularSection(options: RectangularSectionOptions): Section {
  return trapezoidalSection({ ...options, leftSlope: 0, rightSlope: 0 });
}

/** Side slopes are horizontal distance per unit rise. A zero side slope makes a wall. */
export function trapezoidalSection(options: TrapezoidalSectionOptions): Section {
  const { baseWidth, height, invert, leftSlope, rightSlope, n } = options;
  const bottomLeft = leftSlope * height;
  const bottomRight = bottomLeft + baseWidth;
  const width = bottomRight + rightSlope * height;
  const rim = invert + height;
  if (!Number.isFinite(width) || !Number.isFinite(rim) || !(rim > invert)
    || !(baseWidth >= 0 && height > 0 && leftSlope >= 0 && rightSlope >= 0 && width > 0)) {
    throw new SectionRangeError("SECTION_DIMENSIONS", "Section dimensions must be finite with positive height and top width");
  }

  const points: SectionPoint[] = [{ s: 0, z: rim }, { s: bottomLeft, z: invert }];
  if (baseWidth > 0) points.push({ s: bottomRight, z: invert });
  points.push({ s: width, z: rim });

  const section: Section = {
    points,
    leftBank: 0,
    rightBank: width,
    roughness: [{ start: 0, end: width, n }],
  };
  validateSection(section);
  return section;
}

function blendSection(upstream: Section, downstream: Section, fraction: number): Section {
  const blend = (a: number, b: number) => (1 - fraction) * a + fraction * b;
  return {
    points: upstream.points.map(({ s, z }, index) => ({
      s: blend(s, downstream.points[index].s),
      z: blend(z, downstream.points[index].z),
    })),
    leftBank: blend(upstream.leftBank, downstream.leftBank),
    rightBank: blend(upstream.rightBank, downstream.rightBank),
    roughness: upstream.roughness.map(({ start, end, n }, index) => ({
      start: blend(start, downstream.roughness[index].start),
      end: blend(end, downstream.roughness[index].end),
      n: blend(n, downstream.roughness[index].n),
    })),
  };
}

/**
 * Sample each surveyed interval at equal spacing, starting at chainage zero.
 * Adjacent sections must have corresponding points and roughness intervals.
 * This interpolation does not support changes in their counts.
 */
export function interpolateReach(
  sections: readonly Section[],
  downstreamLengths: readonly number[],
  spacing: number,
): ReachSection[] {
  if (!Number.isFinite(spacing) || spacing <= 0) {
    throw new SectionRangeError("REACH_SPACING", "Target spacing must be finite and positive");
  }
  if (sections.length === 0 || downstreamLengths.length !== sections.length - 1
    || downstreamLengths.some((length) => !Number.isFinite(length) || length <= 0)) {
    throw new SectionRangeError("REACH_LENGTHS", "Each pair of surveyed sections needs a positive finite downstream length");
  }

  sections.forEach(validateSection);
  const result: ReachSection[] = [
    { chainage: 0, section: sections[0], provenance: { kind: "surveyed", index: 0 } },
  ];
  let chainage = 0;
  for (const [upstreamIndex, length] of downstreamLengths.entries()) {
    const downstreamIndex = upstreamIndex + 1;
    const upstream = sections[upstreamIndex];
    const downstream = sections[downstreamIndex];
    if (upstream.points.length !== downstream.points.length || upstream.roughness.length !== downstream.roughness.length) {
      throw new SectionRangeError("REACH_TOPOLOGY", "Adjacent surveyed sections need equal point and roughness interval counts");
    }

    const endChainage = chainage + length;
    if (!Number.isFinite(endChainage) || endChainage <= chainage) {
      throw new SectionRangeError("REACH_LENGTHS", "Downstream length must produce a finite increasing chainage");
    }
    const count = Math.max(1, Math.ceil(length / spacing));
    if (count > 0xffffffff - result.length) {
      throw new SectionRangeError("REACH_SPACING", "Target spacing would exceed the maximum array length");
    }

    for (let step = 1; step < count; step++) {
      const fraction = step / count;
      const sampleChainage = chainage + length * fraction;
      if (sampleChainage <= result[result.length - 1].chainage || sampleChainage >= endChainage) {
        throw new SectionRangeError("REACH_SPACING", "Target spacing must produce distinct chainages");
      }
      const section = blendSection(upstream, downstream, fraction);
      validateSection(section);
      result.push({
        chainage: sampleChainage,
        section,
        provenance: { kind: "interpolated", upstreamIndex, downstreamIndex },
      });
    }
    chainage = endChainage;
    result.push({ chainage, section: downstream, provenance: { kind: "surveyed", index: downstreamIndex } });
  }
  return result;
}
