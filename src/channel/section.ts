import { SectionRangeError, validateSection, type Section } from "./geometry";

export const GRAVITY = 9.81;

export interface SectionMetrics {
  readonly area: number;
  readonly wettedPerimeter: number;
  readonly topWidth: number;
  readonly conveyance: number;
  readonly discharge: number;
  readonly velocity: number;
}

export interface ZoneHydraulics extends SectionMetrics {
  readonly hydraulicRadius: number;
}

export interface ChannelHydraulics {
  readonly area: number;
  readonly topWidth: number;
  readonly discharge: number;
  readonly velocity: number;
  readonly froude: number;
}

export interface SectionHydraulics extends SectionMetrics {
  readonly zones: readonly ZoneHydraulics[];
  readonly channel: ChannelHydraulics;
  readonly depth: number;
  readonly alpha: number;
  readonly beta: number;
  readonly frictionSlope: number;
  readonly specificEnergy: number;
  readonly energyElevation: number;
  readonly specificForce: number;
}

interface ZoneGeometry {
  area: number;
  wettedPerimeter: number;
  topWidth: number;
  channelArea: number;
  channelTopWidth: number;
}

function integrateGeometry(section: Section, stage: number): { zones: ZoneGeometry[]; pressureMoment: number } {
  const { points, roughness, leftBank, rightBank } = section;
  const zones = roughness.map(() => ({
    area: 0, wettedPerimeter: 0, topWidth: 0, channelArea: 0, channelTopWidth: 0,
  }));
  let pressureMoment = 0;
  let zoneIndex = 0;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const depthA = stage - a.z;
    const depthB = stage - b.z;
    if (depthA <= 0 && depthB <= 0) continue;

    while (zoneIndex < roughness.length - 1 && a.s >= roughness[zoneIndex].end) zoneIndex++;
    const width = b.s - a.s;
    if (width === 0) {
      // A vertical face on an interval boundary belongs to the lower ground side.
      const onLeft = b.z > a.z && zoneIndex > 0 && a.s === roughness[zoneIndex].start;
      const zone = zones[onLeft ? zoneIndex - 1 : zoneIndex];
      zone.wettedPerimeter += Math.min(Math.abs(b.z - a.z), Math.max(depthA, depthB));
      continue;
    }

    // Measure offsets from the deeper endpoint so a shallow wedge retains its width.
    const origin = depthB > depthA ? b.s : a.s;
    const wetStart = depthA < 0 ? -width * (depthB / (depthB - depthA)) : a.s - origin;
    const wetEnd = depthB < 0 ? width * (depthA / (depthA - depthB)) : b.s - origin;
    const wetWidth = wetEnd - wetStart;
    if (wetWidth <= 0) continue;
    const depthStart = Math.max(0, depthA);
    const depthEnd = Math.max(0, depthB);
    const depthAt = (offset: number) => {
      const fraction = (offset - wetStart) / wetWidth;
      return (1 - fraction) * depthStart + fraction * depthEnd;
    };
    pressureMoment += wetWidth * (depthStart ** 2 + depthStart * depthEnd + depthEnd ** 2) / 6;

    const groundLength = Math.hypot(width, b.z - a.z);
    for (let j = zoneIndex; j < roughness.length; j++) {
      const start = Math.max(wetStart, roughness[j].start - origin);
      const end = Math.min(wetEnd, roughness[j].end - origin);
      if (start >= wetEnd) break;
      if (start >= end) continue;

      const zone = zones[j];
      const zoneWidth = end - start;
      zone.area += zoneWidth * (depthAt(start) + depthAt(end)) / 2;
      zone.wettedPerimeter += groundLength * (zoneWidth / width);
      zone.topWidth += zoneWidth;

      const channelStart = Math.max(start, leftBank - origin);
      const channelEnd = Math.min(end, rightBank - origin);
      if (channelStart < channelEnd) {
        const channelWidth = channelEnd - channelStart;
        zone.channelArea += channelWidth * (depthAt(channelStart) + depthAt(channelEnd)) / 2;
        zone.channelTopWidth += channelWidth;
      }
    }
  }
  return { zones, pressureMoment };
}

/**
 * Evaluate the section in SI at a water-surface elevation and signed discharge.
 * The wetted width excludes shelves exactly at the water surface. Within each
 * roughness interval, the computed mean velocity also applies between the banks.
 */
export function sectionHydraulics(section: Section, stage: number, discharge: number): SectionHydraulics {
  const { invert, maxStage } = validateSection(section);
  if (!Number.isFinite(stage)) {
    throw new SectionRangeError("SECTION_STAGE", "Stage must be finite");
  }
  if (stage > maxStage) {
    throw new SectionRangeError("SECTION_TOO_LOW", "Stage is above the lower open section endpoint");
  }
  if (!Number.isFinite(discharge)) {
    throw new SectionRangeError("SECTION_DISCHARGE", "Discharge must be finite");
  }

  const { zones, pressureMoment } = integrateGeometry(section, stage);
  let area = 0;
  let wettedPerimeter = 0;
  let topWidth = 0;
  let conveyance = 0;
  let channelArea = 0;
  let channelTopWidth = 0;
  const conveyanceZones = zones.map((zone, index) => {
    const hydraulicRadius = zone.wettedPerimeter > 0 ? zone.area / zone.wettedPerimeter : 0;
    const zoneConveyance = zone.area * hydraulicRadius ** (2 / 3) / section.roughness[index].n;
    area += zone.area;
    wettedPerimeter += zone.wettedPerimeter;
    topWidth += zone.topWidth;
    conveyance += zoneConveyance;
    channelArea += zone.channelArea;
    channelTopWidth += zone.channelTopWidth;
    return { ...zone, hydraulicRadius, conveyance: zoneConveyance };
  });
  if (area === 0 && discharge !== 0) {
    throw new SectionRangeError("SECTION_DRY_DISCHARGE", "A dry section cannot carry nonzero discharge");
  }

  let alpha = conveyance > 0 ? 0 : 1;
  let beta = alpha;
  let channelDischarge = 0;
  const hydraulicsZones = conveyanceZones.map((zone): ZoneHydraulics => {
    const flowFraction = conveyance > 0 ? zone.conveyance / conveyance : 0;
    const zoneDischarge = discharge * flowFraction;
    const zoneVelocity = zone.area > 0 ? zoneDischarge / zone.area : 0;
    if (zone.area > 0 && conveyance > 0) {
      const areaFraction = zone.area / area;
      // Normalizing the velocities cancels the discharge and gives the limit at Q = 0.
      const relativeVelocity = flowFraction / areaFraction;
      alpha += areaFraction * relativeVelocity ** 3;
      beta += areaFraction * relativeVelocity ** 2;
      channelDischarge += zoneDischarge * (zone.channelArea / zone.area);
    }
    return {
      area: zone.area,
      wettedPerimeter: zone.wettedPerimeter,
      topWidth: zone.topWidth,
      hydraulicRadius: zone.hydraulicRadius,
      conveyance: zone.conveyance,
      discharge: zoneDischarge,
      velocity: zoneVelocity,
    };
  });

  const depth = stage - invert;
  const velocity = area > 0 ? discharge / area : 0;
  const specificEnergy = depth + alpha * velocity ** 2 / (2 * GRAVITY);
  const channelVelocity = channelArea > 0 ? channelDischarge / channelArea : 0;
  return {
    area,
    wettedPerimeter,
    topWidth,
    conveyance,
    discharge,
    velocity,
    zones: hydraulicsZones,
    channel: {
      area: channelArea,
      topWidth: channelTopWidth,
      discharge: channelDischarge,
      velocity: channelVelocity,
      froude: channelArea > 0 ? channelVelocity / Math.sqrt(GRAVITY * channelArea / channelTopWidth) : 0,
    },
    depth,
    alpha,
    beta,
    frictionSlope: discharge === 0 ? 0 : (discharge / conveyance) ** 2,
    specificEnergy,
    energyElevation: invert + specificEnergy,
    specificForce: pressureMoment + beta * discharge * velocity / GRAVITY,
  };
}
