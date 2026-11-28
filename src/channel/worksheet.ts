import { makePrismaticSection, type PrismaticGeometry } from "./case";
import { csvNumber, csvRecord } from "./csv";
import { sectionHydraulics } from "./section";

export interface DirectStepInput {
  readonly geometry: PrismaticGeometry;
  readonly discharge: number;
  /** Bed fall per unit downstream distance, signed. */
  readonly bedSlope: number;
  readonly startDepth: number;
  readonly endDepth: number;
  /** Number of equal depth intervals between the two endpoints. */
  readonly steps: number;
}

export interface DirectStepRow {
  readonly depth: number;
  readonly area: number;
  readonly hydraulicRadius: number;
  readonly velocity: number;
  readonly specificEnergy: number;
  readonly frictionSlope: number;
  readonly meanFrictionSlope: number | null;
  /** Positive downstream, negative upstream. The initial row starts at zero. */
  readonly deltaX: number;
  readonly cumulativeX: number;
}

/** Compute the prismatic direct-step table using arithmetic mean friction slope. */
export function directStepWorksheet(input: DirectStepInput): DirectStepRow[] {
  const { geometry, discharge, bedSlope, startDepth, endDepth, steps } = input;
  if (!Number.isFinite(discharge) || discharge <= 0) throw new RangeError("discharge must be finite and positive");
  if (!Number.isFinite(bedSlope)) throw new RangeError("bedSlope must be finite");
  if (!Number.isInteger(steps) || steps < 1 || steps >= 0xffffffff) throw new RangeError("steps must be a positive array interval count");
  for (const [name, depth] of Object.entries({ startDepth, endDepth })) {
    if (!Number.isFinite(depth) || depth <= 0 || depth > geometry.wallHeight) {
      throw new RangeError(`${name} must be positive and at or below wallHeight`);
    }
  }
  if (startDepth === endDepth) throw new RangeError("endDepth must differ from startDepth");

  const section = makePrismaticSection(geometry, 0);
  const start = sectionHydraulics(section, startDepth, discharge);
  const end = sectionHydraulics(section, endDepth, discharge);
  if ((start.channel.froude - 1) * (end.channel.froude - 1) < 0) {
    throw new RangeError("The worksheet would cross critical depth");
  }
  const startDenominator = bedSlope - start.frictionSlope;
  const endDenominator = bedSlope - end.frictionSlope;
  if (startDenominator === 0 || endDenominator === 0 || Math.sign(startDenominator) !== Math.sign(endDenominator)) {
    throw new RangeError("The worksheet would reach or cross normal depth");
  }

  const rows: DirectStepRow[] = [];
  for (let i = 0; i <= steps; i++) {
    const depth = i === steps ? endDepth : startDepth + (endDepth - startDepth) * (i / steps);
    const hydraulics = i === 0 ? start : i === steps ? end : sectionHydraulics(section, depth, discharge);
    const { area, velocity, specificEnergy, frictionSlope } = hydraulics;
    const hydraulicRadius = hydraulics.zones[0].hydraulicRadius;
    const previous = rows[i - 1];
    if (depth === previous?.depth) throw new RangeError("steps must produce distinct depths");
    const meanFrictionSlope = previous ? (previous.frictionSlope + frictionSlope) / 2 : null;
    const deltaX = previous && meanFrictionSlope !== null
      ? (specificEnergy - previous.specificEnergy) / (bedSlope - meanFrictionSlope) : 0;
    const cumulativeX = (previous?.cumulativeX ?? 0) + deltaX;
    if (![area, hydraulicRadius, velocity, specificEnergy, frictionSlope, deltaX, cumulativeX].every(Number.isFinite)) {
      throw new RangeError("The worksheet results must be finite");
    }
    rows.push({ depth, area, hydraulicRadius, velocity, specificEnergy, frictionSlope, meanFrictionSlope, deltaX, cumulativeX });
  }
  return rows;
}

export function directStepWorksheetCsv(rows: readonly DirectStepRow[]): string {
  const headers = ["y [m]", "A [m2]", "R [m]", "V [m/s]", "E [m]", "Sf [m/m]", "Mean Sf [m/m]", "Delta x [m]", "Cumulative x [m]"];
  const records = rows.map((row) => csvRecord([
    ...[row.depth, row.area, row.hydraulicRadius, row.velocity, row.specificEnergy].map((value) => csvNumber(value)),
    csvNumber(row.frictionSlope, true), row.meanFrictionSlope === null ? "" : csvNumber(row.meanFrictionSlope, true),
    csvNumber(row.deltaX), csvNumber(row.cumulativeX),
  ]));
  return [csvRecord(headers), ...records, ""].join("\r\n");
}
