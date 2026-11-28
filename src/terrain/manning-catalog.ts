import type { ManningValue } from "./manning";

interface Table9Comparison {
  readonly table: 9;
  readonly baRatinN: number;
  readonly piecewiseManningN: number;
  readonly source: string;
}

export interface UncManningEntry extends Readonly<ManningValue> {
  readonly reach: string;
  readonly table: number;
  readonly configuration: number;
  readonly control: number;
  readonly uncertainty: number;
  readonly comparison?: Table9Comparison;
  readonly table9Conflict?: "unresolved";
}

type ReportedControl = readonly [
  n: number,
  uncertainty: number,
  comparison?: readonly [baRatinN: number, piecewiseManningN: number],
];

const citation = "Grosso Ribero, Olivieri, Viotti (2026), informe UNC, no publicado";

function source(table: number, control: number): string {
  return `${citation}, Tabla ${table}, control ${control}, sin verificar fuera de los tramos del informe`;
}

function configuration(
  reach: string, table: number, configurationNumber: number,
  controls: readonly ReportedControl[],
): [string, UncManningEntry][] {
  return controls.map(([n, uncertainty, comparison], index) => {
    const control = index + 1;
    const key = `t${table}-c${control}`;
    const entry: UncManningEntry = {
      reach, table, configuration: configurationNumber, control, n, uncertainty,
      source: source(table, control),
    };
    if (!comparison) return [key, entry];

    const [baRatinN, piecewiseManningN] = comparison;
    return [key, {
      ...entry,
      comparison: { table: 9, baRatinN, piecewiseManningN, source: source(9, control) },
      table9Conflict: baRatinN !== n ? "unresolved" : undefined,
    }];
  });
}

const suquia = "Río Suquía at Centro Cívico";
const cosquin = "Río Cosquín";
const sanAntonio = "Río San Antonio";

/** Reported section-averaged rating-curve controls, keyed by source table and control.
 * Table 9 does not name its configuration; it is attached to the configuration whose
 * BaRatinAGE values match (Tables 3, 5 and 6). That pairing is an inference (sin verificar). */
export const uncManningCatalog: Readonly<Record<string, UncManningEntry>> = Object.fromEntries([
  ...configuration(suquia, 2, 1, [
    [0.025, 0.010],
    [0.035, 0.01],
    [0.035, 0.01],
  ]),
  ...configuration(suquia, 3, 2, [
    [0.025, 0.010, [0.025, 0.03]],
    [0.04, 0.01, [0.04, 0.015]],
    [0.04, 0.01, [0.04, 0.017]],
  ]),
  ...configuration(cosquin, 4, 1, [
    [0.03, 0.01],
    [0.04, 0.01],
    [0.04, 0.01],
  ]),
  ...configuration(cosquin, 5, 2, [
    [0.05, 0.03, [0.05, 0.2]],
    [0.04, 0.02, [0.04, 0.06]],
    [0.03, 0.01, [0.03, 0.046]],
  ]),
  ...configuration(sanAntonio, 6, 1, [
    [0.05, 0.01, [0.005, 0.03]],
    [0.03, 0.01, [0.03, 0.033]],
    [0.1, 0.05, [0.1, 0.037]],
    [0.1, 0.05, [0.1, 0.045]],
  ]),
  ...configuration(sanAntonio, 7, 2, [
    [0.05, 0.01],
    [0.05, 0.01],
  ]),
  ...configuration(sanAntonio, 8, 3, [
    [0.04, 0.05],
    [0.07, 0.05],
  ]),
]);

/** Map each raster class code to its selected control from Tables 2–8. */
export function uncManningClassTable(
  selection: Readonly<Record<string, string>>,
): Record<string, ManningValue> {
  return Object.fromEntries(Object.entries(selection).map(([classCode, key]) => {
    if (!Object.hasOwn(uncManningCatalog, key)) {
      throw new Error(`Unknown UNC Manning catalogue key: ${key}`);
    }
    const { n, source } = uncManningCatalog[key];
    return [classCode, { n, source }];
  }));
}
